import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';
import exec from 'k6/execution';

const AUTHORIZED_HOST = 'arwf.org';
const urls = open('./urls.txt')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));

if (__ENV.K6_CONFIRM_AUTHORIZED !== 'YES') {
  throw new Error('Confirme que tem autorização para testar este site: K6_CONFIRM_AUTHORIZED=YES');
}
if (urls.length === 0) {
  throw new Error('urls.txt não contém URLs para testar.');
}
for (const url of urls) {
  // Allowlist estrita: apenas HTTPS e o domínio fornecido, sem subdomínios nem hosts externos.
  if (!/^https:\/\/arwf\.org(?::443)?(?:\/|$)/i.test(url)) {
    throw new Error(`URL não permitida em urls.txt (esperado https://${AUTHORIZED_HOST}): ${url}`);
  }
}

const maxErrorRate = Number(__ENV.K6_MAX_ERROR_RATE || '0.01');
const maxP95Ms = Number(__ENV.K6_MAX_P95_MS || '2000');
if (!Number.isFinite(maxErrorRate) || maxErrorRate < 0 || maxErrorRate > 1) {
  throw new Error('K6_MAX_ERROR_RATE tem de estar entre 0 e 1.');
}
if (!Number.isFinite(maxP95Ms) || maxP95Ms <= 0) {
  throw new Error('K6_MAX_P95_MS tem de ser um número maior que zero.');
}

const responseTime = new Trend('site_response_time', true);
const errorRate = new Rate('site_error_rate');
const requests = new Counter('site_requests');

const stressStages = [
  { name: 'stress_05_rps', rate: 5, startTime: '30m30s' },
  { name: 'stress_10_rps', rate: 10, startTime: '33m' },
  { name: 'stress_25_rps', rate: 25, startTime: '35m30s' },
  { name: 'stress_50_rps', rate: 50, startTime: '38m' },
  { name: 'stress_75_rps', rate: 75, startTime: '40m30s' },
  { name: 'stress_100_rps', rate: 100, startTime: '43m' },
];

const scenarios = {
  base_1000_per_3m: {
    executor: 'constant-arrival-rate',
    exec: 'runBase',
    rate: 1000,
    timeUnit: '3m',
    duration: '30m',
    preAllocatedVUs: 100,
    maxVUs: 500,
    gracefulStop: '30s',
  },
};
for (const stage of stressStages) {
  scenarios[stage.name] = {
    executor: 'constant-arrival-rate',
    exec: 'runStress',
    rate: stage.rate,
    timeUnit: '1s',
    duration: '2m',
    startTime: stage.startTime,
    preAllocatedVUs: Math.max(20, stage.rate * 2),
    maxVUs: Math.max(100, stage.rate * 10),
    gracefulStop: '30s',
  };
}

export const options = {
  scenarios,
  // Valores informativos: a execução prossegue para identificar o primeiro patamar degradado.
  thresholds: {},
};

function requestOne(phase) {
  const url = urls[Math.floor(Math.random() * urls.length)];
  const response = http.get(url, {
    tags: { phase },
    timeout: '30s',
  });
  const failed = !response || response.status < 200 || response.status >= 400;
  requests.add(1, { phase });
  errorRate.add(failed, { phase });
  if (response) {
    responseTime.add(response.timings.duration, { phase });
  }
}

export function runBase() {
  requestOne('base_1000_per_3m');
}

export function runStress() {
  // Cada cenário tem uma taxa fixa, para o relatório identificar o primeiro nível degradado.
  requestOne(exec.scenario.name);
}

function metricValues(data, metricName, phase) {
  const metrics = data.metrics || {};
  const exact = metrics[`${metricName}{phase:${phase}}`];
  if (exact) return exact.values || {};
  const key = Object.keys(metrics).find((name) =>
    name.startsWith(`${metricName}{`) &&
    (name.includes(`phase:${phase}`) || name.includes(`scenario:${phase}`)),
  );
  return key ? (metrics[key].values || {}) : {};
}

function fmt(value, decimals = 2) {
  return Number.isFinite(value) ? value.toFixed(decimals) : 'n/d';
}

function pct(value) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : 'n/d';
}

export function handleSummary(data) {
  const phases = [
    { name: 'base_1000_per_3m', label: 'Carga base: 1.000 pedidos / 3 min' },
    ...stressStages.map((stage) => ({ name: stage.name, label: `${stage.rate} pedidos/s` })),
  ];
  const rows = phases.map((phase) => {
    const latency = metricValues(data, 'site_response_time', phase.name);
    const errors = metricValues(data, 'site_error_rate', phase.name);
    const count = metricValues(data, 'site_requests', phase.name);
    const dropped = metricValues(data, 'dropped_iterations', phase.name);
    const droppedCount = dropped.count || 0;
    const p95 = latency['p(95)'];
    const error = errors.rate;
    const requestsMade = count.count;
    const failed = Number.isFinite(error) && (error >= maxErrorRate || (Number.isFinite(p95) && p95 > maxP95Ms));
    return {
      ...phase,
      avg: latency.avg,
      p95,
      error,
      requests: requestsMade,
      dropped: droppedCount,
      failed,
      generatorLimited: droppedCount > 0,
      observed: Number.isFinite(requestsMade) && requestsMade > 0,
    };
  });
  const firstFail = rows.find((row) => row.name.startsWith('stress_') && row.observed && row.failed && !row.generatorLimited);
  const firstGeneratorLimit = rows.find((row) => row.name.startsWith('stress_') && row.generatorLimited);
  const lastHealthy = [...rows].reverse().find((row) => row.name.startsWith('stress_') && row.observed && !row.failed && !row.generatorLimited);
  const overallLatency = data.metrics?.site_response_time?.values || {};
  const overallErrors = data.metrics?.site_error_rate?.values || {};
  const lines = [
    '# Relatório de teste de carga',
    '',
    `- **Data UTC:** ${new Date().toISOString()}`,
    '- **Alvo:** `https://arwf.org` (URLs lidas exclusivamente de `urls.txt`)',
    '- **Duração programada:** 30 min de carga base + seis patamares de stress de 2 min, separados/encerrados com até 30 s de graceful stop (45 min 30 s no total).',
    `- **Critério de falha operacional:** taxa de erros ≥ ${pct(maxErrorRate)} ou p95 > ${fmt(maxP95Ms)} ms em qualquer patamar de stress.`,
    '',
    '## Resultados por fase',
    '',
    '| Fase | Pedidos concluídos | Iterações descartadas | Média (ms) | p95 (ms) | Taxa de erros | Avaliação |',
    '|---|---:|---:|---:|---:|---:|---|',
    ...rows.map((row) => `| ${row.label} | ${row.observed ? Math.round(row.requests) : 'n/d'} | ${row.dropped} | ${fmt(row.avg)} | ${fmt(row.p95)} | ${pct(row.error)} | ${!row.observed ? 'sem dados' : row.generatorLimited ? 'inconclusivo: gerador limitado' : row.failed ? 'degradado' : 'dentro do critério'} |`),
    '',
    '## Limite observado',
    '',
    firstGeneratorLimit && (!firstFail || rows.findIndex((row) => row.name === firstGeneratorLimit.name) <= rows.findIndex((row) => row.name === firstFail.name))
      ? `A partir de **${firstGeneratorLimit.label}**, o gerador descartou ${firstGeneratorLimit.dropped} iterações. Não é possível atribuir o limite do site com confiança nesse patamar ou nos seguintes; aumente a capacidade do gerador e repita.`
      : firstFail
        ? `O primeiro patamar observado que ultrapassou o critério foi **${firstFail.label}** (p95 ${fmt(firstFail.p95)} ms; erros ${pct(firstFail.error)}). O último patamar anterior observado dentro do critério foi **${lastHealthy?.label || 'nenhum'}**. Isto localiza o limite entre os patamares testados; não é uma estimativa mais precisa do máximo sustentável.`
        : rows.some((row) => row.name.startsWith('stress_') && row.observed)
          ? 'Nenhum patamar de stress observado ultrapassou o critério. O limite máximo não foi encontrado: só se pode afirmar que o site sustentou até 100 pedidos/s durante este teste.'
          : 'Não foi possível determinar o limite: não há resultados das fases de stress. Confirme a execução completa e as métricas.',
    '',
    '## Resumo global',
    '',
    `- Média global: **${fmt(overallLatency.avg)} ms**` ,
    `- p95 global: **${fmt(overallLatency['p(95)'])} ms**`,
    `- Taxa global de erros: **${pct(overallErrors.rate)}**`,
    '',
    '## Recomendações para a base de dados',
    '',
    '- Este teste HTTP, por si só, **não identifica se a aplicação usa Supabase, MySQL ou outra base de dados**, nem prova que a base de dados seja o gargalo. Correlacione p95/erros com CPU, conexões, pool, latência e queries lentas no banco e nos logs da aplicação.',
    '- **Supabase/Postgres:** verifique utilização do pooler, limites de conexões e CPU/IO; use índices para queries lentas e paginação; evite abrir uma conexão por pedido. Considere aumentar recursos só depois de confirmar saturação.',
    '- **MySQL:** observe conexões ativas, CPU/IO, locks e slow query log; ajuste o pool de conexões, índices e paginação; avalie cache para leituras repetidas.',
    '- **Outra base de dados:** aplique as mesmas verificações de saturação, pool, consultas lentas, índices e cache, usando as métricas específicas do fornecedor.',
    '- Repita primeiro em staging ou numa janela autorizada, com monitorização da aplicação e da base de dados. O patamar de falha depende também do gerador de carga e do ambiente.',
    '',
    '## Dados completos',
    '',
    'O ficheiro `k6-summary.json` nesta pasta contém o resumo estruturado emitido pelo k6.',
    '',
  ];
  return {
    'results/relatorio-carga.md': lines.join('\n'),
    'results/k6-summary.json': JSON.stringify(data, null, 2),
  };
}
