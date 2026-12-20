# loadtest-runner — testes de carga k6 com verificação de propriedade

Projeto A: workflow GitHub Actions e scripts k6 para executar testes **apenas em sites próprios e verificados**. O workflow está em `.github/workflows/load-test.yml`; um token não confirmado significa zero pedidos de carga. Não há proxies, rotação de IP ou disfarce da origem. Os pedidos de teste são GET, o User-Agent é identificável e os redirecionamentos não são seguidos.

> **Organização deste checkout:** para preservar o ramo de trabalho existente, o runner está na raiz e o painel está em `painel-loadtest/`, no mesmo repositório Git. O nome do repositório existente não foi alterado. Se pretender um repositório separado chamado `loadtest-runner`, crie-o no GitHub e copie os ficheiros do runner para a raiz desse repositório; o workflow e os scripts do runner são independentes do painel. Depois, configure `GITHUB_REPO` no projeto Vercel com o repositório que contém o workflow.

## O que está incluído

- `.github/workflows/load-test.yml` — workflow_dispatch **Teste de carga**.
- `k6/load-test.js` — carga `constant-arrival-rate`, User-Agent próprio, métricas e thresholds.
- `scripts/validate-inputs.sh` — valida duração, pedidos e ritmo máximo.
- `scripts/verify-ownership.sh` e `scripts/ownership-lib.js` — confirmação HTTPS de `/loadtest-verify.txt`, bloqueio de IPs/hosts privados, anúncios, encurtadores e plataformas externas; fixa no runner o IP público que confirmou o token.
- `scripts/run-test.js` — inicia o k6 e escreve uma linha de progresso por minuto.
- `scripts/make-report.js` — cria `report.md` e `summary.json` em português.
- Projeto B (painel para Vercel ou Render): [`painel-loadtest/README.md`](painel-loadtest/README.md).

## Segurança e limites

- Campos: URL HTTPS, duração de 1 a 300 minutos, pedidos inteiros e intervalo de 1 a 300 minutos.
- O ritmo base é `pedidos ÷ intervalo ÷ 60`; qualquer execução acima de **20 pedidos/s** é recusada.
- O stress é opcional: 5, 10, 15 e 20 pedidos/s, um minuto por patamar. A duração total aumenta cerca de 6 min 30 s quando ativado.
- Antes de iniciar a carga, o workflow confirma que `https://<domínio>/loadtest-verify.txt` responde 200 e que o conteúdo corresponde ao segredo `LOADTEST_TOKEN`. A execução k6 volta a verificar o token no `setup()` antes da carga.
- O host tem de resolver apenas para endereços públicos. O runner fixa no `/etc/hosts` o endereço verificado, para impedir que uma alteração DNS redirecione a carga para redes privadas. Não segue redirecionamentos HTTP.
- Os thresholds globais k6 são `http_req_failed: rate<0.01` e `http_req_duration: p(95)<1500`. A execução continua até ao fim para gerar o relatório; se um threshold falhar, o job termina como falhado depois de guardar os artefactos.

## Configuração passo a passo

### 1. Criar/configurar o repositório GitHub

Coloque o workflow, `k6/` e `scripts/` na raiz do repositório que vai executar o teste. O nome pode ser `loadtest-runner`. Ative Actions e confirme que o branch escolhido na UI/API contém `.github/workflows/load-test.yml`.

### 2. Criar o token de propriedade e o ficheiro no site

Gere um valor aleatório localmente; não o cole em issues, código ou mensagens:

```sh
openssl rand -hex 32
```

Use esse mesmo valor para:

1. Criar o segredo do repositório GitHub `LOADTEST_TOKEN` em **Settings → Secrets and variables → Actions → New repository secret**.
2. Criar a variável de ambiente Vercel `LOADTEST_TOKEN` (instruções no README do painel).
3. Publicar, na raiz pública do site, o ficheiro de texto **`/loadtest-verify.txt`**, contendo apenas o valor, por exemplo `https://o-seu-dominio.pt/loadtest-verify.txt`. O conteúdo deve corresponder exatamente ao segredo; uma quebra de linha final é aceite.

O ficheiro é uma prova de controlo do domínio: quem consegue publicar o conteúdo pode autorizar o teste. Não use um token adivinhável. Rode-o se suspeitar de exposição.

### 3. Executar um teste pelo GitHub Actions

Abra **Actions → Teste de carga → Run workflow** e preencha:

- `target_url`: URL HTTPS do site próprio, sem query string ou fragmento;
- `duration_minutes`: 1–300;
- `requests` e `per_minutes`: pedidos por intervalo (por exemplo, `1000` a cada `3` minutos = 5,56 pedidos/s;
- `enable_stress`: opcional, aumenta gradualmente até 20 pedidos/s.

Os logs mostram `[VALIDAÇÃO]`, `[PROPRIEDADE] site confirmado`, `[TESTE] a iniciar`, progresso `[PROGRESSO] minuto N/Z` e `[RELATÓRIO] gerado`. O workflow apresenta o resumo na página e guarda `report.md`, `summary.json` e o resumo k6 como artefacto por 30 dias. O fluxo de métricas em tempo real é temporário e apagado no fim.

## Painel Vercel/Render e primeiro teste

Siga o passo a passo completo de variáveis, token GitHub fine-grained, publicação e primeiro teste em [`painel-loadtest/README.md`](painel-loadtest/README.md). Configure o diretório raiz Vercel como `painel-loadtest` e indique em `GITHUB_REPO` o repositório que contém este workflow.

## Desenvolvimento e validação local

Com Node.js 20 e k6 instalados:

```sh
TARGET_URL='https://o-seu-dominio.pt/' DURATION_MINUTES=5 REQUESTS=1000 PER_MINUTES=3 ENABLE_STRESS=false LOADTEST_TOKEN='valor-local-secreto' bash scripts/validate-inputs.sh
TARGET_URL='https://o-seu-dominio.pt/' LOADTEST_TOKEN='valor-local-secreto' bash scripts/verify-ownership.sh
```

A verificação altera `/etc/hosts` no runner apenas após confirmar a propriedade. Faça testes reais apenas com autorização explícita, monitorização e janela segura. Não execute cargas contra sites de terceiros.
