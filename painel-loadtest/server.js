'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { URL } = require('node:url');

const ROOT = __dirname;
const MAX_BODY_BYTES = 16 * 1024;
const apiHandlers = {
  '/api/run': require('./api/run'),
  '/api/runs': require('./api/runs'),
  '/api/logs': require('./api/logs'),
};

function decorateResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (value) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(value));
    return res;
  };
  return res;
}

function jsonError(res, status, message) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ error: message }));
}

function parseQuery(searchParams) {
  const query = Object.create(null);
  for (const [key, value] of searchParams) {
    if (Object.hasOwn(query, key)) {
      if (!Array.isArray(query[key])) query[key] = [query[key]];
      query[key].push(value);
    } else {
      query[key] = value;
    }
  }
  return query;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return reject(Object.assign(new Error('O pedido excede o limite permitido.'), { statusCode: 413 }));
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); }
      catch { resolve(text); }
    });
    req.on('error', reject);
  });
}

async function dispatchApi(req, res, pathname) {
  const handler = apiHandlers[pathname];
  req.query = parseQuery(new URL(req.url, 'http://render.local').searchParams);
  if (req.method === 'POST') {
    try { req.body = await readJsonBody(req); }
    catch (error) { return jsonError(res, error.statusCode || 400, error.statusCode === 413 ? error.message : 'Não foi possível ler o pedido.'); }
  }
  decorateResponse(res);
  try { await handler(req, res); }
  catch { if (!res.headersSent) jsonError(res, 500, 'Erro interno do painel.'); }
}

function createServer() {
  return http.createServer((req, res) => {
    let parsed;
    try { parsed = new URL(req.url, 'http://render.local'); }
    catch { return jsonError(res, 400, 'URL de pedido inválido.'); }

    if (parsed.pathname === '/healthz') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end('ok');
    }
    if (Object.hasOwn(apiHandlers, parsed.pathname)) return dispatchApi(req, res, parsed.pathname);
    if (parsed.pathname === '/' || parsed.pathname === '/index.html') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return jsonError(res, 405, 'Método não permitido.');
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(path.join(ROOT, 'index.html')).pipe(res);
    }
    return jsonError(res, 404, 'Não encontrado.');
  });
}

if (require.main === module) {
  const server = createServer();
  const port = Number(process.env.PORT || 10000);
  server.listen(port, '0.0.0.0', () => {
    process.stdout.write(`Painel LoadTest ativo na porta ${port}.\n`);
  });
}

module.exports = { createServer };
