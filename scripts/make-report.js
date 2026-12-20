'use strict';

const fs = require('node:fs');
const path = require('node:path');

const artifacts = 'artifacts';
const rawPath = path.join(artifacts, 'k6-summary.json');
const reportPath = path.join(artifacts, 'report.md');
const summaryPath = path.join(artifacts, 'summary.json');
fs.mkdirSync(artifacts, { recursive: true });

function readSummary() {
  try { return JSON.parse(fs.readFileSync(rawPath, 'utf8')); }
  catch { return null; }
}
function finite(value) { return value === null || value === undefined || value === '' ? null : (Number.isFinite(Number(value)) ? Number(value) : null); }
function metricValues(data, name, phase) {
  const metrics = data?.metrics || {};
  const exact = metrics[`${name}{phase:${phase}}`];
  if (exact) return exact.values || {};
  const key = Object.keys(metrics).find((candidate) => candidate.startsWith(`${name}{`) &&
    (candidate.includes(`phase:${phase}`) || candidate.includes(`scenario:${phase}`)));
  return key ? metrics[key].values || {} : {};
}
function allMetricValues(data, name) {
  const metrics = data?.metrics || {};
  return metrics[name]?.values || {};
}
function format(value, digits = 2) { return value === null ? 'n/d' : value.toFixed(digits); }
function percentage(value) { return value === null ? 'n/d' : `${(value * 100).toFixed(2)}%`; }
function count(values) { return finite(values.count) ?? finite(values.value) ?? 0; }

const raw = readSummary();
const durationMinutes = Number(process.env.DURATION_MINUTES || 0);
const requestsInput = Number(process.env.REQUESTS || 0);
const perMinutes = Number(process.env.PER_MINUTES || 0);
const stressEnabled = process.env.ENABLE_STRESS === 'true';
const stressDefinitions = [
  { phase: 'stress_05_rps', rate: 5 },
  { phase: 'stress_10_rps', rate: 10 },
  { phase: 'stress_15_rps', rate: 15 },
  { phase: 'stress_20_rps', rate: 20 },
];
const overallLatency = allMetricValues(raw, 'site_response_time');
const overallErrors = allMetricValues(raw, 'site_error_rate');
const overallRequests = allMetricValues(raw, 'site_requests');
const baseLatency = metricValues(raw, 'site_response_time', 'carga_base');
const baseErrors = metricValues(raw, 'site_error_rate', 'carga_base');
const baseRequests = metricValues(raw, 'site_requests', 'carga_base');
const aggregateRequestCount = count(overallRequests);
const totalRequests = aggregateRequestCount || (count(baseRequests) + stressDefinitions.reduce((sum, stage) => sum + count(metricValues(raw, 'site_requests', stage.phase)), 0));
const avg = finite(overallLatency.avg);
const p95 = finite(overallLatency['p(95)']);
const p99 = finite(overallLatency['p(99)']);
const errorRate = finite(overallErrors.rate);
const baseP95 = finite(baseLatency['p(95)']);
const baseErrorRate = finite(baseErrors.rate);
const errors = errorRate === null ? null : Math.round(errorRate * totalRequests);
const runSeconds = finite(raw?.state?.testRunDurationMs) !== null
  ? Number(raw.state.testRunDurationMs) / 1000
  : (durationMinutes + (stressEnabled ? 6.5 : 0)) * 60;
const actualRps = runSeconds > 0 && totalRequests > 0 ? totalRequests / runSeconds : null;

const stressRows = stressEnabled ? stressDefinitions.map(({ phase, rate }) => {
  const latency = metricValues(raw, 'site_response_time', phase);
  const errorsForPhase = metricValues(raw, 'site_error_rate', phase);
  const phaseRequestValues = metricValues(raw, 'site_requests', phase);
  const dropped = metricValues(raw, 'dropped_iterations', phase).count || 0;
  const phaseP95 = finite(latency['p(95)']);
  const phaseErrorRate = finite(errorsForPhase.rate);
  const sent = count(phaseRequestValues);
  return {
    phase, rate, sent, avg: finite(latency.avg), p95: phaseP95, error_rate: phaseErrorRate,
    errors: phaseErrorRate === null ? null : Math.round(phaseErrorRate * sent),
    dropped,
    failed: (phaseErrorRate !== null && phaseErrorRate >= 0.01) || (phaseP95 !== null && phaseP95 >= 1500),
  };
}) : [];
const observedStressRows = stressRows.filter((row) => row.sent > 0);
const generatorLimited = stressRows.find((row) => row.dropped > 0);
const firstFailed = observedStressRows.find((row) => row.failed && row.dropped === 0);
const firstFailIndex = firstFailed ? stressRows.indexOf(firstFailed) : Infinity;
const generatorIndex = generatorLimited ? stressRows.indexOf(generatorLimited) : Infinity;
const baseFailed = (baseErrorRate !== null && baseErrorRate >= 0.01) || (baseP95 !== null && baseP95 >= 1500);
const baseRps = perMinutes > 0 ? requestsInput / perMinutes / 60 : null;
const resultsAvailable = Boolean(raw && totalRequests > 0);
let failurePoint;
if (!resultsAvailable) failurePoint = 'Não há resultados de carga para determinar o ponto de falha.';
else if (baseFailed) failurePoint = `A carga base já ultrapassou o critério a aproximadamente ${format(baseRps, 3)} pedidos/s (p95 ${format(baseP95)} ms; erros ${percentage(baseErrorRate)}); o site começa a degradar até este nível. Consulte os patamares de stress para delimitar melhor, se disponíveis.`;
else if (!stressEnabled) failurePoint = 'Stress opcional não ativado; a carga base cumpriu os critérios, mas o ponto de falha não foi determinado.';
else if (generatorLimited && generatorIndex <= firstFailIndex) failurePoint = `Inconclusivo a partir de ${generatorLimited.rate} pedidos/s: o gerador descartou ${generatorLimited.dropped} iterações.`;
else if (firstFailed) failurePoint = `Primeiro patamar degradado: ${firstFailed.rate} pedidos/s (p95 ${format(firstFailed.p95)} ms; erros ${percentage(firstFailed.error_rate)}). O limite fica entre este e o patamar anterior medido.`;
else if (generatorLimited) failurePoint = `O site não ultrapassou os critérios nos patamares válidos até ${stressRows[generatorIndex - 1]?.rate || 'nenhum'} pedidos/s; acima disso o gerador descartou iterações, pelo que o limite é inconclusivo.`;
else if (observedStressRows.length) failurePoint = `Não foi observada falha até ${observedStressRows[observedStressRows.length - 1].rate} pedidos/s durante os patamares medidos; o limite máximo não foi encontrado.`;
else failurePoint = 'Não há resultados observáveis dos patamares de stress; o ponto de falha é inconclusivo.';

const thresholdsPassed = resultsAvailable && errorRate !== null && p95 !== null ? (errorRate < 0.01 && p95 < 1500) : null;
let targetOrigin = 'não validado';
try {
  const parsedTarget = new URL(process.env.TARGET_URL || '');
  if (parsedTarget.protocol === 'https:') targetOrigin = parsedTarget.origin;
} catch {}
const summary = {
  estado: resultsAvailable ? 'concluido' : 'sem_resultados',
  url: resultsAvailable ? targetOrigin : 'não executado (sem resultados)',
  duracao_minutos: durationMinutes,
  pedidos_configurados: requestsInput,
  intervalo_minutos: perMinutes,
  stress_ativado: stressEnabled,
  thresholds_ok: resultsAvailable ? thresholdsPassed : null,
  pedidos: resultsAvailable ? totalRequests : null,
  pedidos_por_segundo: actualRps,
  tempo_medio_ms: avg,
  p95_ms: p95,
  p99_ms: p99,
  erros: errors,
  taxa_erros: errorRate,
  ponto_falha: failurePoint,
  fases_stress: stressRows,
};

const safeURL = summary.url || 'não iniciado';
const statusText = !resultsAvailable ? 'Teste sem medições disponíveis (validação/propriedade recusada, falha de instalação ou k6 não iniciou).' : thresholdsPassed === null ? 'Inconclusivo: faltam métricas para comparar os thresholds.' : thresholdsPassed ? 'Thresholds cumpridos: erros < 1% e p95 < 1.500 ms.' : 'Thresholds ultrapassados: erros ≥ 1% ou p95 ≥ 1.500 ms.';
const lines = [
  '# Relatório do teste de carga',
  '',
  `- **Estado:** ${statusText}`,
  `- **Alvo:** ${safeURL}`,
  `- **Carga base:** ${requestsInput} pedidos a cada ${perMinutes} min durante ${durationMinutes} min (${perMinutes ? (requestsInput / perMinutes / 60).toFixed(2) : 'n/d'} pedidos/s configurados).`,
  `- **Stress gradual:** ${stressEnabled ? 'ativado; 5, 10, 15 e 20 pedidos/s, 1 min por patamar' : 'desativado'}.`,
  '',
  '## Resultados',
  '',
  '| Métrica | Resultado |',
  '|---|---:|',
  `| Tempo médio de resposta | ${resultsAvailable ? `${format(avg)} ms` : 'n/d'} |`,
  `| p95 de resposta | ${resultsAvailable ? `${format(p95)} ms` : 'n/d'} |`,
  `| p99 de resposta | ${resultsAvailable ? `${format(p99)} ms` : 'n/d'} |`,
  `| Taxa de erros | ${resultsAvailable ? percentage(errorRate) : 'n/d'} (${resultsAvailable ? errors : 'n/d'} erros) |`,
  `| Total de pedidos de carga | ${resultsAvailable ? Math.round(totalRequests) : 'n/d'} |`,
  `| Ritmo médio realmente atingido | ${resultsAvailable ? `${format(actualRps, 3)} pedidos/s` : 'n/d'} |`,
  '',
  '## Patamares de stress',
  '',
  stressEnabled
    ? '| Taxa alvo | Pedidos | Média (ms) | p95 (ms) | Erros | Iterações descartadas | Avaliação |\n|---:|---:|---:|---:|---:|---:|---|\n' + stressRows.map((row) => `| ${row.rate}/s | ${Math.round(row.sent)} | ${format(row.avg)} | ${format(row.p95)} | ${percentage(row.error_rate)} (${row.errors ?? 'n/d'}) | ${row.dropped} | ${row.sent === 0 ? 'sem dados' : row.dropped ? 'gerador limitado' : row.failed ? 'degradado' : 'dentro do critério'} |`).join('\n')
    : 'Stress não ativado nesta execução.',
  '',
  '## Ponto onde o site começa a falhar',
  '',
  failurePoint,
  '',
  'Critério de degradação: taxa de erros ≥ 1% ou p95 ≥ 1.500 ms. Os patamares identificam um intervalo aproximado, não um limite contínuo. Iterações descartadas pelo gerador tornam o patamar inconclusivo.',
  '',
  '## Recomendações para a base de dados',
  '',
  '- As medições HTTP não identificam a tecnologia nem provam que a base de dados seja o gargalo. Correlacione latência/erros com CPU, I/O, conexões, pool e queries lentas no banco e na aplicação.',
  '- **Supabase/Postgres:** reveja o pooler, os limites de conexões/CPU/IO, queries lentas, índices e paginação; evite abrir uma conexão por pedido.',
  '- **MySQL:** observe conexões ativas, CPU/IO, locks e slow query log; ajuste o pool, índices e paginação. Considere cache quando adequado.',
  '- **Outra base de dados:** use as métricas equivalentes do fornecedor; aumente capacidade apenas após confirmar saturação e localizar a query ou recurso limitante.',
  '- Execute em janela autorizada e monitorize simultaneamente aplicação, infraestrutura e base de dados. A capacidade observada também depende do runner de CI.',
  '',
  '## Segurança e interpretação',
  '',
  '- O teste envia apenas GET para o URL verificado, não segue redirecionamentos e usa o User-Agent identificável `LoadTestRunner/1.0 (teste do proprietário)`. O token de propriedade não é incluído no relatório.',
  '- Thresholds globais do k6: erros < 1% e p95 < 1.500 ms. Se um threshold falhar, o workflow continuará a guardar este relatório e ficará marcado como falhado.',
  '',
];
const report = lines.join('\n');
fs.writeFileSync(reportPath, report, 'utf8');
fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

const githubSummary = process.env.GITHUB_STEP_SUMMARY;
if (githubSummary) fs.appendFileSync(githubSummary, `${report}\n`, 'utf8');
const display = (value, unit = '') => value === null || value === undefined ? 'n/d' : `${format(Number(value))}${unit}`;
const stamp = () => new Date().toISOString();
process.stdout.write(`[RESUMO] Tempo médio: ${display(summary.tempo_medio_ms, ' ms')} [hora UTC: ${stamp()}]\n`);
process.stdout.write(`[RESUMO] p95: ${display(summary.p95_ms, ' ms')} [hora UTC: ${stamp()}]\n`);
process.stdout.write(`[RESUMO] Erros: ${resultsAvailable ? percentage(summary.taxa_erros) : 'n/d'} [hora UTC: ${stamp()}]\n`);
process.stdout.write(`[RESUMO] Pedidos: ${resultsAvailable ? Math.round(summary.pedidos) : 'n/d'} [hora UTC: ${stamp()}]\n`);
process.stdout.write(`[RESUMO] Pedidos/s: ${display(summary.pedidos_por_segundo)} [hora UTC: ${stamp()}]\n`);
process.stdout.write(`[RELATÓRIO] gerado: ${reportPath} [hora UTC: ${stamp()}]\n`);
