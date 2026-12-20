#!/usr/bin/env bash
set -euo pipefail

printf '[PROPRIEDADE] a verificar o domínio e /loadtest-verify.txt [hora UTC: %s]\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
pin_record="$(node <<'NODE'
const { validateTargetURL, verifyOwnership } = require('./scripts/ownership-lib.js');
(async () => {
  try {
    const url = validateTargetURL(process.env.TARGET_URL || '');
    const address = await verifyOwnership(url.href, process.env.LOADTEST_TOKEN || '');
    process.stdout.write(`${url.hostname}\t${address.address}\n`);
  } catch (error) {
    process.stderr.write(`[PROPRIEDADE] recusado: ${error.message} [hora UTC: ${new Date().toISOString()}]\n`);
    process.exitCode = 1;
  }
})();
NODE
)"
IFS=$'\t' read -r host address <<< "$pin_record"
if [[ -z "${host:-}" || -z "${address:-}" ]]; then
  printf '[PROPRIEDADE] recusado: não foi possível fixar o endereço público verificado. [hora UTC: %s]\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
  exit 1
fi
# Fixa no runner o mesmo IP público que serviu o token, evitando redirecionamento por DNS rebinding.
printf '%s %s\n' "$address" "$host" | sudo tee -a /etc/hosts >/dev/null
printf '[PROPRIEDADE] site confirmado [hora UTC: %s]\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
