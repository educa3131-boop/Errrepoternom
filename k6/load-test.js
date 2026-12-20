import http from 'k6/http';
import exec from 'k6/execution';
import { Counter, Rate, Trend } from 'k6/metrics';

const targetURL = __ENV.TARGET_URL || '';
const durationMinutes = Number(__ENV.DURATION_MINUTES || 0);
const requests = Number(__ENV.REQUESTS || 0);
const perMinutes = Number(__ENV.PER_MINUTES || 0);
const stressEnabled = __ENV.ENABLE_STRESS === 'true';
const target = new URL(targetURL);
const forbiddenDomains = [
  'youtube.com', 'youtube-nocookie.com', 'youtu.be', 'spotify.com', 'spotify.link', 'tiktok.com',
  'instagram.com', 'facebook.com', 'fb.com', 'fb.watch', 'messenger.com', 'threads.net', 'x.com', 'twitter.com', 't.co',
  'linkedin.com', 'pinterest.com', 'snapchat.com', 'twitch.tv', 'discord.com', 'discord.gg', 'reddit.com',
  'whatsapp.com', 'wa.me', 'telegram.org', 't.me', 'quora.com', 'substack.com', 'medium.com',
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'googletagmanager.com', 'taboola.com', 'outbrain.com',
  'adnxs.com', 'adsrvr.org', 'criteo.com', 'amazon-adsystem.com', 'pubmatic.com', 'openx.net',
  'bit.ly', 'tinyurl.com', 't.ly', 'cutt.ly', 'shorturl.at', 'rebrandly.com', 'rb.gy', 'is.gd', 'ow.ly', 'buff.ly', 'short.io',
];
if (target.protocol !== 'https:' || target.username || target.password || target.port || target.search || target.hash ||
    !target.hostname.includes('.') || /^\d+(?:\.\d+){3}$/.test(target.hostname) ||
    target.hostname === 'localhost' || target.hostname.endsWith('.localhost') || target.hostname.endsWith('.local') ||
    target.hostname.endsWith('.internal') || target.hostname.endsWith('.test') || target.hostname.endsWith('.example') ||
    forbiddenDomains.some((domain) => target.hostname === domain || target.hostname.endsWith(`.${domain}`))) {
  throw new Error('O destino tem de ser HTTPS, domínio público permitido e sem parâmetros ou portas personalizadas.');
}
if (!__ENV.LOADTEST_TOKEN || __ENV.LOADTEST_TOKEN.length < 16) {
  throw new Error('A verificação de propriedade não está configurada.');
}

http.setResponseCallback(http.expectedStatuses(...Array.from({ length: 100 }, (_value, index) => 200 + index)));

const phaseErrors = new Rate('site_error_rate');
const phaseLatency = new Trend('site_response_time', true);
const phaseRequests = new Counter('site_requests');

const scenarios = {
  carga_base: {
    executor: 'constant-arrival-rate',
    exec: 'runBase',
    rate: requests,
    timeUnit: `${perMinutes}m`,
    duration: `${durationMinutes}m`,
    startTime: '0s',
    preAllocatedVUs: 50,
    maxVUs: 500,
    gracefulStop: '30s',
  },
};

const stressLevels = [5, 10, 15, 20];
if (stressEnabled) {
  stressLevels.forEach((rate, index) => {
    const name = `stress_${String(rate).padStart(2, '0')}_rps`;
    scenarios[name] = {
      executor: 'constant-arrival-rate',
      exec: 'runStress',
      rate,
      timeUnit: '1s',
      duration: '1m',
      startTime: `${durationMinutes * 60 + 30 + index * 90}s`,
      preAllocatedVUs: Math.max(20, rate * 2),
      maxVUs: Math.max(100, rate * 10),
      gracefulStop: '30s',
    };
  });
}

export const options = {
  scenarios,
  // Evita gravar o caminho completo do URL nos artefactos e métricas exportadas.
  systemTags: ['status', 'method', 'scenario', 'expected_response'],
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1500'],
  },
};

export function setup() {
  // A verificação acontece antes da carga; nenhum pedido de teste é enviado sem token correto.
  const verificationURL = new URL('/loadtest-verify.txt', target.origin).href;
  const response = http.get(verificationURL, {
    headers: { 'User-Agent': 'LoadTestRunner/1.0 (teste do proprietário)' },
    tags: { phase: 'ownership_check' },
    redirects: 0,
    timeout: '8s',
  });
  if (response.status !== 200 || response.body.trim() !== __ENV.LOADTEST_TOKEN) {
    throw new Error('Verificação de propriedade falhou; carga cancelada.');
  }
  return { propriedade_confirmada: true };
}

function requestOne(phase) {
  const response = http.get(target.href, {
    headers: { 'User-Agent': 'LoadTestRunner/1.0 (teste do proprietário)' },
    tags: { phase },
    redirects: 0,
    responseType: 'none',
    timeout: '30s',
  });
  const failed = response.status < 200 || response.status >= 300;
  phaseErrors.add(failed, { phase });
  phaseLatency.add(response.timings.duration, { phase });
  phaseRequests.add(1, { phase });
}

export function runBase() {
  requestOne('carga_base');
}

export function runStress() {
  requestOne(exec.scenario.name);
}
