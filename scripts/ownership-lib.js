'use strict';

const dns = require('node:dns').promises;
const https = require('node:https');
const net = require('node:net');
const crypto = require('node:crypto');

const DENIED_DOMAINS = [
  'youtube.com','youtube-nocookie.com','youtu.be','spotify.com','spotify.link','tiktok.com','instagram.com',
  'facebook.com','fb.com','fb.watch','messenger.com','threads.net','x.com','twitter.com','t.co','linkedin.com',
  'lnkd.in','pinterest.com','snapchat.com','twitch.tv','discord.com','discord.gg','reddit.com','netflix.com','medium.com',
  'whatsapp.com','wa.me','telegram.org','t.me','quora.com','substack.com','behance.net','dribbble.com',
  'doubleclick.net','googlesyndication.com','googleadservices.com','googletagmanager.com','google-analytics.com',
  'adservice.google.com','taboola.com','outbrain.com','facebook.net','adnxs.com','adsrvr.org','criteo.com',
  'amazon-adsystem.com','media.net','pubmatic.com','openx.net','rubiconproject.com','appnexus.com','smartadserver.com','advertising.com',
  'bit.ly','tinyurl.com','t.ly','cutt.ly','shorturl.at','rebrandly.com','rb.gy','is.gd','ow.ly','buff.ly','tiny.cc',
  'short.io','goo.gl','amzn.to','tiny.one','bit.do','surl.li','short.gy','s.id','shorturl.com',
];

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function domainIsDenied(host) {
  const name = host.toLowerCase().replace(/\.$/, '');
  return DENIED_DOMAINS.some((domain) => name === domain || name.endsWith(`.${domain}`));
}
function validateTargetURL(input) {
  if (typeof input !== 'string' || input.length > 2048 || input.trim() !== input) throw new Error('Indique um URL HTTPS válido.');
  let url;
  try { url = new URL(input); } catch { throw new Error('O URL do site não é válido.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) {
    throw new Error('Só são aceites URLs HTTPS, sem credenciais, parâmetros, fragmentos ou portas personalizadas.');
  }
  const host = url.hostname.toLowerCase();
  if (net.isIP(host) || !host.includes('.') || host.endsWith('.') || host === 'localhost' ||
      host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') ||
      host.endsWith('.test') || host.endsWith('.example')) throw new Error('O destino tem de ser um domínio público, não um IP ou endereço local.');
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)) throw new Error('O domínio público não é válido.');
  if (domainIsDenied(host)) throw new Error('Esta plataforma, rede de anúncios ou encurtador não pode ser testado.');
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
    const p = value.lastIndexOf(':');
    const v4 = ipv4Number(value.slice(p + 1));
    if (v4 === null) return null;
    value = `${value.slice(0, p)}:${((v4 >> 16n) & 65535n).toString(16)}:${(v4 & 65535n).toString(16)}`;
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
    const blocks = [
      ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
      ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],
      ['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4],
    ];
    return blocks.every(([network, bits]) => (value >> BigInt(32 - bits)) !== (ipv4Number(network) >> BigInt(32 - bits)));
  }
  if (family === 6) {
    const value = ipv6Number(address);
    if (value === null) return false;
    const inRange = (start, end) => value >= BigInt(start) && value < BigInt(end);
    if (!inRange('0x20000000000000000000000000000000','0x40000000000000000000000000000000')) return false;
    if (inRange('0x20010000000000000000000000000000','0x20010200000000000000000000000000')) return false;
    if (inRange('0x20010db8000000000000000000000000','0x20010dc0000000000000000000000000')) return false;
    if (inRange('0x20020000000000000000000000000000','0x20030000000000000000000000000000')) return false;
    if (inRange('0x3fff0000000000000000000000000000','0x3fff1000000000000000000000000000')) return false;
    return true;
  }
  return false;
}
async function resolvePublicHost(host) {
  let addresses;
  try { addresses = await dns.lookup(host, { all: true, verbatim: true }); }
  catch { throw new Error('Não foi possível confirmar um endereço público para o domínio.'); }
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('O domínio resolve para um endereço não público; pedido recusado.');
  return addresses;
}
function getFile(url, address) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: url.hostname, servername: url.hostname, port: 443, path: '/loadtest-verify.txt', method: 'GET', timeout: 8000,
      headers: { 'User-Agent': 'LoadTestRunner-OwnershipCheck/1.0', Accept: 'text/plain' },
      lookup: (_host, options, callback) => options?.all ? callback(null, [address]) : callback(null, address.address, address.family),
    }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error('O site não disponibilizou o ficheiro de verificação esperado.')); return; }
      let body = Buffer.alloc(0);
      res.on('data', (chunk) => {
        body = Buffer.concat([body, chunk]);
        if (body.length > 4096) req.destroy(new Error('Ficheiro de verificação demasiado grande.'));
      });
      res.on('end', () => resolve(body.toString('utf8')));
    });
    req.on('timeout', () => req.destroy(new Error('Tempo esgotado na verificação de propriedade.')));
    req.on('error', reject);
    req.end();
  });
}
async function verifyOwnership(input, token) {
  if (typeof token !== 'string' || token.length < 16 || token.length > 512) throw new Error('O token de verificação não está configurado.');
  const url = validateTargetURL(input);
  const addresses = await resolvePublicHost(url.hostname);
  const address = addresses.find((entry) => entry.family === 4) || addresses[0];
  const content = await getFile(url, address);
  if (!safeEqual(content.trim(), token)) throw new Error('O conteúdo do ficheiro não corresponde ao token configurado.');
  return address;
}

module.exports = { domainIsDenied, isPublicAddress, resolvePublicHost, validateTargetURL, verifyOwnership };
