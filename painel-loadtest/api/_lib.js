'use strict';

const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const https = require('node:https');
const net = require('node:net');

const API = 'https://api.github.com';
const WORKFLOW_DEFAULT = 'load-test.yml';
const DENIED_DOMAINS = [
  // Plataformas de terceiros e redes de anúncios
  'youtube.com', 'youtube-nocookie.com', 'youtu.be', 'spotify.com', 'spotify.link',
  'tiktok.com', 'instagram.com', 'facebook.com', 'fb.com', 'fb.watch', 'messenger.com',
  'threads.net', 'x.com', 'twitter.com', 't.co', 'linkedin.com', 'lnkd.in', 'pinterest.com',
  'snapchat.com', 'twitch.tv', 'discord.com', 'discord.gg', 'reddit.com', 'netflix.com', 'medium.com',
  'whatsapp.com', 'wa.me', 'telegram.org', 't.me', 'quora.com', 'substack.com', 'behance.net', 'dribbble.com',
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'googletagmanager.com',
  'google-analytics.com', 'adservice.google.com', 'taboola.com', 'outbrain.com', 'facebook.net',
  'adnxs.com', 'adsrvr.org', 'criteo.com', 'amazon-adsystem.com', 'media.net', 'pubmatic.com',
  'openx.net', 'rubiconproject.com', 'appnexus.com', 'smartadserver.com', 'advertising.com',
  // Encurtadores
  'bit.ly', 'tinyurl.com', 't.ly', 'cutt.ly', 'shorturl.at', 'rebrandly.com', 'rb.gy',
  'is.gd', 'ow.ly', 'buff.ly', 'tiny.cc', 'short.io', 'goo.gl', 'amzn.to', 'tiny.one',
  'bit.do', 'surl.li', 'short.gy', 's.id', 'shorturl.com',
];

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function domainIsDenied(host) {
  const hostname = host.toLowerCase().replace(/\.$/, '');
  return DENIED_DOMAINS.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
}

function validateTargetURL(input) {
  if (typeof input !== 'string' || input.length > 2048 || input.trim() !== input) {
    throw new Error('Indique um URL HTTPS válido.');
  }
  let url;
  try { url = new URL(input); } catch { throw new Error('O URL do site não é válido.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) {
    throw new Error('Só são aceites URLs HTTPS públicos, sem credenciais, parâmetros, fragmentos ou portas personalizadas.');
  }
  const host = url.hostname.toLowerCase();
  if (net.isIP(host) || !host.includes('.') || host.endsWith('.') ||
      host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host.endsWith('.test') || host.endsWith('.example')) {
    throw new Error('O destino tem de ser um domínio público, não um IP ou endereço local.');
  }
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)) {
    throw new Error('O destino tem de ser um nome de domínio público válido.');
  }
  if (domainIsDenied(host)) {
    throw new Error('Esta plataforma, rede de anúncios ou encurtador não pode ser testado.');
  }
  return url;
}

function ipv4Number(address) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return parts.reduce((value, part) => (value << 8n) | BigInt(part), 0n);
}

function ipv6Number(address) {
  let value = address.toLowerCase();
  if (value.includes('%')) return null;
  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');
    const v4 = ipv4Number(value.slice(lastColon + 1));
    if (v4 === null) return null;
    value = `${value.slice(0, lastColon)}:${((v4 >> 16n) & 0xffffn).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  }
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.reduce((result, group) => (result << 16n) | BigInt(`0x${group}`), 0n);
}

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const value = ipv4Number(address);
    const blocked = [
      ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
      ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
      ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
      ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
    ];
    return blocked.every(([network, bits]) => value >> BigInt(32 - bits) !== ipv4Number(network) >> BigInt(32 - bits));
  }
  if (family === 6) {
    const value = ipv6Number(address);
    if (value === null) return false;
    const inRange = (start, end) => value >= BigInt(start) && value < BigInt(end);
    // Só aceita global unicast 2000::/3; bloqueia endereços especiais/documentação/túneis.
    if (!inRange('0x20000000000000000000000000000000', '0x40000000000000000000000000000000')) return false;
    if (inRange('0x20010000000000000000000000000000', '0x20010200000000000000000000000000')) return false;
    if (inRange('0x20010db8000000000000000000000000', '0x20010dc0000000000000000000000000')) return false;
    if (inRange('0x20020000000000000000000000000000', '0x20030000000000000000000000000000')) return false;
    if (inRange('0x3fff0000000000000000000000000000', '0x3fff1000000000000000000000000000')) return false;
    return true;
  }
  return false;
}

async function resolvePublicHost(host) {
  let addresses;
  try { addresses = await dns.lookup(host, { all: true, verbatim: true }); }
  catch { throw new Error('Não foi possível confirmar que o domínio resolve para um endereço público.'); }
  if (!addresses.length || addresses.some((entry) => !isPublicAddress(entry.address))) {
    throw new Error('O domínio resolve para um endereço não público; pedido recusado.');
  }
  return addresses;
}

function getVerificationFile(url, addresses) {
  const address = addresses[0];
  return new Promise((resolve, reject) => {
    const request = https.request({
      protocol: 'https:',
      hostname: url.hostname,
      servername: url.hostname,
      port: 443,
      path: '/loadtest-verify.txt',
      method: 'GET',
      timeout: 8000,
      headers: { 'User-Agent': 'LoadTestRunner-OwnershipCheck/1.0', Accept: 'text/plain' },
      lookup: (_hostname, options, callback) => {
        if (options && options.all) callback(null, [address]);
        else callback(null, address.address, address.family);
      },
    }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error('O site não disponibilizou o ficheiro de verificação esperado.'));
        return;
      }
      let body = Buffer.alloc(0);
      response.on('data', (chunk) => {
        body = Buffer.concat([body, chunk]);
        if (body.length > 4096) request.destroy(new Error('Ficheiro de verificação demasiado grande.'));
      });
      response.on('end', () => resolve(body.toString('utf8')));
    });
    request.on('timeout', () => request.destroy(new Error('Tempo esgotado ao verificar a propriedade do site.')));
    request.on('error', reject);
    request.end();
  });
}

async function verifyOwnership(input, token) {
  if (typeof token !== 'string' || token.length < 16 || token.length > 512) {
    throw new Error('A configuração do token de verificação está incompleta.');
  }
  const url = validateTargetURL(input);
  const addresses = await resolvePublicHost(url.hostname);
  const address = addresses.find((entry) => entry.family === 4) || addresses[0];
  const content = await getVerificationFile(url, [address]);
  if (!safeEqual(content.trim(), token)) {
    throw new Error('O conteúdo do ficheiro não corresponde ao token configurado.');
  }
  return address;
}

function requiredEnv() {
  const names = ['PANEL_PASSWORD', 'LOADTEST_TOKEN', 'GITHUB_REPO', 'GITHUB_TOKEN'];
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length) throw new Error('Configuração do painel incompleta.');
  if (process.env.PANEL_PASSWORD.length < 16 || process.env.PANEL_PASSWORD.length > 512 ||
      process.env.LOADTEST_TOKEN.length < 16 || process.env.LOADTEST_TOKEN.length > 512 ||
      process.env.GITHUB_TOKEN.length < 20 || process.env.GITHUB_TOKEN.length > 512) {
    throw new Error('Configuração de segredo demasiado curta ou inválida.');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(process.env.GITHUB_REPO)) {
    throw new Error('Configuração do repositório GitHub inválida.');
  }
  const ref = process.env.GITHUB_REF_NAME || 'main';
  if (!/^[A-Za-z0-9._/-]{1,120}$/.test(ref) || ref.includes('..') || ref.startsWith('/') || ref.endsWith('/') || ref.includes('//')) {
    throw new Error('Configuração da referência GitHub inválida.');
  }
  return {
    repo: process.env.GITHUB_REPO,
    token: process.env.GITHUB_TOKEN,
    workflow: process.env.WORKFLOW_FILE || WORKFLOW_DEFAULT,
    ref,
  };
}

async function github(path, options = {}) {
  const config = requiredEnv();
  const response = await fetch(`${API}/repos/${config.repo}/${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'PainelLoadTest/1.0',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`GitHub API indisponível (HTTP ${response.status}).`);
  if (response.status === 204) return null;
  return response.json();
}

function cleanText(input, maxLength = 200000) {
  let text = String(input || '').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
  for (const secret of [process.env.GITHUB_TOKEN, process.env.PANEL_PASSWORD, process.env.LOADTEST_TOKEN]) {
    if (secret && secret.length >= 4) text = text.split(secret).join('[SEGREDO REMOVIDO]');
  }
  text = text
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[TOKEN REMOVIDO]')
    .replace(/(authorization\s*:\s*bearer\s+)[^\s]+/gi, '$1[SEGREDO REMOVIDO]')
    .replace(/((?:token|password|secret|client_secret)\s*[=:]\s*)[^\s&]+/gi, '$1[SEGREDO REMOVIDO]')
    .replace(/https?:\/\/[^\s?#]+\?[^\s#]*/gi, (url) => url.replace(/([?&][^=&#]+)=([^&#]*)/g, '$1=[VALOR REMOVIDO]'));
  if (text.length > maxLength) text = `${text.slice(0, maxLength)}\n[LOG TRUNCADO]`;
  return text;
}

function workflowPath(config) {
  if (!/^[A-Za-z0-9_.-]+\.ya?ml$/.test(config.workflow)) throw new Error('Configuração do workflow inválida.');
  return `actions/workflows/${encodeURIComponent(config.workflow)}`;
}

function validateDispatchInputs(body) {
  const target = validateTargetURL(body.target_url);
  const duration = Number(body.duration_minutes);
  const requests = Number(body.requests);
  const perMinutes = Number(body.per_minutes);
  if (!Number.isSafeInteger(duration) || duration < 1 || duration > 300) throw new Error('A duração deve estar entre 1 e 300 minutos.');
  if (!Number.isSafeInteger(requests) || requests < 1 || requests > 360000) throw new Error('O número de pedidos tem de estar entre 1 e 360.000.');
  if (!Number.isSafeInteger(perMinutes) || perMinutes < 1 || perMinutes > 300) throw new Error('O intervalo deve estar entre 1 e 300 minutos.');
  const rps = requests / (perMinutes * 60);
  if (rps > 20) throw new Error('O ritmo máximo permitido é 20 pedidos por segundo.');
  return { target: target.href, duration, requests, perMinutes, rps, enableStress: body.enable_stress === true };
}

function decodeZip(buffer) {
  const zlib = require('node:zlib');
  const files = [];
  let totalUncompressed = 0;
  for (let offset = 0; offset + 46 <= buffer.length;) {
    if (buffer.readUInt32LE(offset) === 0x02014b50) {
      const method = buffer.readUInt16LE(offset + 10);
      const compressedSize = buffer.readUInt32LE(offset + 20);
      const uncompressedSize = buffer.readUInt32LE(offset + 24);
      const nameLength = buffer.readUInt16LE(offset + 28);
      const extraLength = buffer.readUInt16LE(offset + 30);
      const commentLength = buffer.readUInt16LE(offset + 32);
      const localOffset = buffer.readUInt32LE(offset + 42);
      const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
      if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Arquivo de logs ZIP inválido.');
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > 15000000 || dataStart + compressedSize > buffer.length) throw new Error('Arquivo de logs excede o limite permitido.');
      const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) files.push({ name, text: compressed.toString('utf8') });
      else if (method === 8) {
        const expanded = zlib.inflateRawSync(compressed, { maxOutputLength: 15000000 });
        files.push({ name, text: expanded.toString('utf8') });
      }
      offset += 46 + nameLength + extraLength + commentLength;
      continue;
    }
    offset += 1;
  }
  return files;
}

async function readLimitedBody(response, maximum) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maximum) return null;
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximum) {
      await reader.cancel();
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

async function jobLog(jobId) {
  const config = requiredEnv();
  const response = await fetch(`${API}/repos/${config.repo}/actions/jobs/${jobId}/logs`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'PainelLoadTest/1.0',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return '';
  const bytes = await readLimitedBody(response, 15000000);
  if (!bytes) return '[LOG DO JOB OMITIDO: excede o limite de tamanho]\n';
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) {
    return decodeZip(bytes).map((file) => `--- ${file.name} ---\n${file.text}`).join('\n');
  }
  return bytes.toString('utf8');
}

function privateModuleRoute(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.PANEL_PASSWORD || !safeEqual(req.headers['x-panel-password'], process.env.PANEL_PASSWORD)) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Palavra-passe do painel incorreta.' }));
    return;
  }
  res.statusCode = 404;
  res.end();
}

Object.assign(privateModuleRoute, {
  cleanText,
  decodeZip,
  domainIsDenied,
  github,
  jobLog,
  requiredEnv,
  safeEqual,
  validateDispatchInputs,
  validateTargetURL,
  verifyOwnership,
  workflowPath,
});
module.exports = privateModuleRoute;
