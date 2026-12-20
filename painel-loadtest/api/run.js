'use strict';

const {
  cleanText,
  github,
  requiredEnv,
  safeEqual,
  validateDispatchInputs,
  verifyOwnership,
  workflowPath,
} = require('./_lib');

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(body);
}

module.exports = async function run(req, res) {
  if (!process.env.PANEL_PASSWORD || !safeEqual(req.headers['x-panel-password'], process.env.PANEL_PASSWORD)) {
    return send(res, 401, { error: 'Palavra-passe do painel incorreta.' });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'Método não permitido.' });

  let input;
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    input = validateDispatchInputs(body);
  } catch (error) {
    const message = error instanceof SyntaxError ? 'O corpo do pedido não é JSON válido.' : error.message;
    return send(res, 400, { error: cleanText(message, 400) || 'Campos inválidos.' });
  }

  let config;
  try {
    config = requiredEnv();
  } catch {
    return send(res, 503, { error: 'Configuração do painel incompleta ou inválida.' });
  }
  try {
    await verifyOwnership(input.target, process.env.LOADTEST_TOKEN);
  } catch (error) {
    return send(res, 403, { error: cleanText(error.message, 400) || 'Não foi possível confirmar a propriedade do site.' });
  }

  try {
    const workflow = workflowPath(config);
    const expectedTitle = `Teste ${input.target} — ${input.duration} min`;
    const before = await github(`${workflow}/runs?event=workflow_dispatch&per_page=20`);
    const oldIds = new Set((before.workflow_runs || []).map((run) => run.id));
    const dispatchedAt = Date.now();
    await github(`${workflow}/dispatches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: config.ref,
        inputs: {
          target_url: input.target,
          duration_minutes: String(input.duration),
          requests: String(input.requests),
          per_minutes: String(input.perMinutes),
          enable_stress: String(input.enableStress),
        },
      }),
    });

    // workflow_dispatch responde 204 sem o ID da execução; procura a execução nova.
    const deadline = Date.now() + 25000;
    let started = null;
    while (Date.now() < deadline && !started) {
      const result = await github(`${workflow}/runs?event=workflow_dispatch&per_page=20`);
      const candidates = (result.workflow_runs || []).filter((run) =>
        !oldIds.has(run.id) &&
        run.event === 'workflow_dispatch' &&
        run.head_branch === config.ref &&
        Date.parse(run.created_at) >= dispatchedAt - 5000,
      );
      started = candidates.find((run) => run.display_title === expectedTitle || run.name === expectedTitle) || candidates[0] || null;
      if (!started) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (!started) {
      return send(res, 504, { error: 'O workflow foi enviado, mas a execução ainda não apareceu na API do GitHub. Atualize o histórico em alguns segundos.' });
    }
    return send(res, 202, {
      id: started.id,
      title: cleanText(started.display_title || expectedTitle, 300),
      status: started.status,
      created_at: started.created_at,
      url: `https://github.com/${config.repo}/actions/runs/${started.id}`,
    });
  } catch {
    return send(res, 502, { error: 'Não foi possível iniciar ou localizar o workflow no GitHub.' });
  }
};
