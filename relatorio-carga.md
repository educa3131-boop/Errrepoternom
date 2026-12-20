# Relatório de teste de carga — estado inicial

**Estado:** não executado. Não há medições de latência, taxa de erros ou capacidade neste relatório, para evitar apresentar resultados inventados. O teste foi preparado para produzir o relatório de resultados em `results/relatorio-carga.md` quando executado com k6 e autorização.

## Plano configurado

- **Alvo:** `https://arwf.org/4/8453fd5303906b38415ba939c24ccb17`
- **Allowlist:** apenas `https://arwf.org`, controlada pelo ficheiro `urls.txt`.
- **Carga base:** 1.000 pedidos por cada 3 minutos durante 30 minutos (taxa média teórica: 5,56 pedidos/s; cerca de 10.000 pedidos).
- **Stress:** 5, 10, 25, 50, 75 e 100 pedidos/s, dois minutos por patamar.
- **Métricas:** média e p95 da latência, pedidos concluídos e taxa de erros, por fase e no total.
- **Critério configurado para determinar degradação:** taxa de erros ≥ 1% ou p95 > 2.000 ms. O limite será localizado entre os patamares medidos, não extrapolado.

## Resultados

| Fase | Pedidos | Iterações descartadas | Média | p95 | Erros | Estado |
|---|---:|---:|---:|---:|---:|---|
| Carga base | — | — | — | — | — | Pendente de execução |
| Stress 5–100 pedidos/s | — | — | — | — | — | Pendente de execução |

**Ponto de falha/limite sustentável:** indeterminado até à execução autorizada. A execução é dirigida a um site real e não foi iniciada automaticamente.

## Recomendações para a base de dados

Ainda sem métricas para identificar um gargalo, e sem confirmação da tecnologia usada. Durante um teste aprovado, correlacione a latência e os erros com a telemetria da aplicação e da base de dados. Inspecione saturação de CPU/IO, conexões e pool, queries lentas, locks e índices. Para Supabase/Postgres, verifique também pooler e limites do projeto; para MySQL, conexões e slow query log; para outras bases, use os equivalentes do fornecedor. Não aumente capacidade nem atribua a causa ao banco sem essa correlação.

## Como gerar o relatório com resultados

Consulte `README.md` para as instruções. Após a execução, o k6 vai gravar os resultados detalhados em `results/relatorio-carga.md` e `results/k6-summary.json`.
