'use strict';

const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');

const duration = Number(process.env.DURATION_MINUTES);
const stress = process.env.ENABLE_STRESS === 'true';
const plannedMinutes = duration + (stress ? 7 : 0);
const metricsPath = 'artifacts/live-metrics.json';
const summaryPath = 'artifacts/k6-summary.json';
fs.mkdirSync('artifacts', { recursive: true });
try { fs.unlinkSync(metricsPath); } catch {}

process.stdout.write(`[TESTE] a iniciar: ${process.env.REQUESTS} pedidos a cada ${process.env.PER_MINUTES} min durante ${duration} min${stress ? ' (stress opcional até 20 pedidos/s)' : ''}. [hora UTC: ${new Date().toISOString()}]\n`);
process.stdout.write(`[TESTE] User-Agent: LoadTestRunner/1.0 (teste do proprietário) [hora UTC: ${new Date().toISOString()}]\n`);

const counters = { requests: 0, errors: 0, latencyTotal: 0, latencySamples: 0 };
const decoder = new StringDecoder('utf8');
let offset = 0;
let pending = '';
let lastMinute = 0;
let fileDescriptor = null;

function consumeMetrics() {
  try {
    if (fileDescriptor === null) fileDescriptor = fs.openSync(metricsPath, 'r');
    let size = fs.fstatSync(fileDescriptor).size;
    while (size > offset) {
      const buffer = Buffer.allocUnsafe(Math.min(size - offset, 8 * 1024 * 1024));
      const bytesRead = fs.readSync(fileDescriptor, buffer, 0, buffer.length, offset);
      if (!bytesRead) break;
      offset += bytesRead;
      pending += decoder.write(buffer.subarray(0, bytesRead));
      const lines = pending.split('\n');
      pending = lines.pop() || '';
      for (const line of lines) {
        if (!line) continue;
        let point;
        try { point = JSON.parse(line); } catch { continue; }
        if (point.type !== 'Point' || !point.data || point.data.tags?.phase === 'ownership_check') continue;
        const value = point.data.value;
        if (point.metric === 'http_reqs') counters.requests += Number(value) || 0;
        if (point.metric === 'http_req_failed' && (value === true || value === 1)) counters.errors += 1;
        if (point.metric === 'http_req_duration' && Number.isFinite(Number(value))) {
          counters.latencyTotal += Number(value);
          counters.latencySamples += 1;
        }
      }
      size = fs.fstatSync(fileDescriptor).size;
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'EBADF') process.stderr.write(`[PROGRESSO] não foi possível ler as métricas intermédias: ${error.message} [hora UTC: ${new Date().toISOString()}]\n`);
  }
}

const startedAt = Date.now();
function writeProgress(minute) {
  consumeMetrics();
  const average = counters.latencySamples ? (counters.latencyTotal / counters.latencySamples).toFixed(2) : 'n/d';
  process.stdout.write(`[PROGRESSO] minuto ${minute}/${plannedMinutes}, pedidos enviados: ${Math.round(counters.requests)}, erros: ${counters.errors}, tempo médio de resposta: ${average} ms [hora UTC: ${new Date().toISOString()}]\n`);
  lastMinute = minute;
}

const args = [
  'run',
  `--out=json=${metricsPath}`,
  `--summary-export=${summaryPath}`,
  'k6/load-test.js',
];
const child = spawn('k6', args, { stdio: 'inherit', env: process.env });
const interval = setInterval(() => {
  const elapsed = Math.floor((Date.now() - startedAt) / 60000);
  const minute = Math.min(plannedMinutes, elapsed);
  if (minute > lastMinute) writeProgress(minute);
}, 60000);

child.on('error', (error) => {
  clearInterval(interval);
  process.stderr.write(`[TESTE] não foi possível iniciar k6: ${error.message} [hora UTC: ${new Date().toISOString()}]\n`);
  process.exitCode = 1;
});
child.on('close', (code, signal) => {
  clearInterval(interval);
  consumeMetrics();
  const elapsedMinute = Math.max(1, Math.min(plannedMinutes, Math.ceil((Date.now() - startedAt) / 60000)));
  if (elapsedMinute > lastMinute || lastMinute === 0) writeProgress(elapsedMinute);
  if (fileDescriptor !== null) {
    try { fs.closeSync(fileDescriptor); } catch {}
  }
  // As métricas em fluxo são temporárias; os resumos leves ficam nos artefactos.
  try { fs.unlinkSync(metricsPath); } catch {}
  if (code !== 0) process.exitCode = code || 1;
  if (signal) process.stderr.write(`[TESTE] processo k6 terminado pelo sinal ${signal}. [hora UTC: ${new Date().toISOString()}]\n`);
});
