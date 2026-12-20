'use strict';

const { cleanText, github, requiredEnv, safeEqual, workflowPath } = require('./_lib');

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(body);
}

module.exports = async function runs(req, res) {
  if (!process.env.PANEL_PASSWORD || !safeEqual(req.headers['x-panel-password'], process.env.PANEL_PASSWORD)) {
    return send(res, 401, { error: 'Palavra-passe do painel incorreta.' });
  }
  if (req.method !== 'GET') return send(res, 405, { error: 'Método não permitido.' });
  try {
    const config = requiredEnv();
    const data = await github(`${workflowPath(config)}/runs?per_page=10`);
    const items = (data.workflow_runs || []).slice(0, 10).map((run) => ({
      id: run.id,
      title: cleanText(run.display_title || run.name || 'Teste de carga', 300),
      status: run.status,
      conclusion: run.conclusion,
      created_at: run.created_at,
      completed_at: run.status === 'completed' ? run.updated_at : null,
      url: `https://github.com/${config.repo}/actions/runs/${run.id}`,
    }));
    return send(res, 200, { runs: items });
  } catch {
    return send(res, 502, { error: 'Não foi possível obter o histórico do GitHub.' });
  }
};
