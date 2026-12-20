'use strict';

const { cleanText, github, jobLog, requiredEnv, safeEqual, workflowPath } = require('./_lib');

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(body);
}

function localStatus(run) {
  if (run.status === 'queued' || run.status === 'waiting' || run.status === 'requested') return 'Na fila';
  if (run.status !== 'completed') return 'A correr';
  return run.conclusion === 'success' ? 'Concluído' : 'Falhou';
}

function getSummary(text) {
  const read = (label) => {
    const match = text.match(new RegExp(`\\[RESUMO\\] ${label}: ([^\\n]+)`, 'i'));
    return match ? match[1].replace(/ \[hora UTC: [^\]]+\]$/, '').trim() : null;
  };
  return {
    media_ms: read('Tempo médio'),
    p95_ms: read('p95'),
    erros: read('Erros'),
    pedidos: read('Pedidos'),
    pedidos_por_segundo: read('Pedidos/s'),
  };
}

module.exports = async function logs(req, res) {
  if (!process.env.PANEL_PASSWORD || !safeEqual(req.headers['x-panel-password'], process.env.PANEL_PASSWORD)) {
    return send(res, 401, { error: 'Palavra-passe do painel incorreta.' });
  }
  if (req.method !== 'GET') return send(res, 405, { error: 'Método não permitido.' });
  const rawId = Array.isArray(req.query.run_id) ? req.query.run_id[0] : req.query.run_id;
  if (typeof rawId !== 'string' || !/^\d{1,20}$/.test(rawId)) return send(res, 400, { error: 'Identificador de execução inválido.' });

  try {
    const config = requiredEnv();
    const workflow = workflowPath(config);
    const run = await github(`actions/runs/${rawId}`);
    const configuredWorkflow = await github(workflow);
    if (String(run.workflow_id) !== String(configuredWorkflow.id)) {
      return send(res, 404, { error: 'Execução não encontrada neste workflow.' });
    }
    const result = await github(`actions/runs/${rawId}/jobs?per_page=100`);
    const sections = [];
    for (const job of result.jobs || []) {
      const active = (job.steps || []).find((step) => step.status === 'in_progress');
      const jobText = await jobLog(job.id).catch(() => '');
      if (jobText) sections.push(`[JOB] ${cleanText(job.name, 150)}\n${jobText}`);
      if (active) sections.push(`[PASSO EM CURSO] ${cleanText(job.name, 150)} — ${cleanText(active.name, 150)}`);
      else if (!jobText && job.status !== 'completed') sections.push(`[LOGS] Os logs deste job ainda não estão disponíveis (${cleanText(job.name, 150)}).`);
    }
    let text = sections.join('\n\n');
    if (!text) text = run.status === 'queued' ? '[ESTADO] A execução está na fila do GitHub; os logs ainda não estão disponíveis.' : '[LOGS] O GitHub ainda não disponibilizou logs para esta execução.';
    text = cleanText(text);
    const summary = getSummary(text);
    return send(res, 200, {
      id: run.id,
      title: cleanText(run.display_title || run.name || 'Teste de carga', 300),
      status: localStatus(run),
      conclusion: run.conclusion,
      created_at: run.created_at,
      started_at: run.run_started_at || run.created_at,
      completed_at: run.status === 'completed' ? run.updated_at : null,
      url: `https://github.com/${config.repo}/actions/runs/${run.id}`,
      logs: text,
      summary: Object.values(summary).some(Boolean) ? summary : null,
    });
  } catch {
    return send(res, 502, { error: 'Não foi possível obter os logs desta execução.' });
  }
};
