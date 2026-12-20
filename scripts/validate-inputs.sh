#!/usr/bin/env bash
set -euo pipefail

node <<'NODE'
const { validateTargetURL } = require('./scripts/ownership-lib.js');
const target = process.env.TARGET_URL || '';
const duration = Number(process.env.DURATION_MINUTES);
const requests = Number(process.env.REQUESTS);
const interval = Number(process.env.PER_MINUTES);

try {
  validateTargetURL(target);
  if (!Number.isSafeInteger(duration) || duration < 1 || duration > 300) throw new Error('A duração deve estar entre 1 e 300 minutos.');
  if (!Number.isSafeInteger(requests) || requests < 1 || requests > 360000) throw new Error('Os pedidos devem estar entre 1 e 360.000.');
  if (!Number.isSafeInteger(interval) || interval < 1 || interval > 300) throw new Error('O intervalo deve estar entre 1 e 300 minutos.');
  const rps = requests / interval / 60;
  if (rps > 20) throw new Error('O ritmo máximo permitido é 20 pedidos por segundo.');
  const stress = process.env.ENABLE_STRESS === 'true';
  process.stdout.write(`[VALIDAÇÃO] campos e limites aprovados; duração ${duration} min, ${requests} pedidos a cada ${interval} min (${rps.toFixed(2)} pedidos/s)${stress ? ', stress até 20 pedidos/s ativado' : ''}. [hora UTC: ${new Date().toISOString()}]\n`);
} catch (error) {
  process.stderr.write(`[VALIDAÇÃO] recusado: ${error.message} [hora UTC: ${new Date().toISOString()}]\n`);
  process.exit(1);
}
NODE
