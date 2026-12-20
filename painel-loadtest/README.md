# painel-loadtest — painel privado para k6

Projeto B: painel web mobile-first, tema escuro e sem dependências externas. As funções Node.js 20 em `api/` exigem a palavra-passe `PANEL_PASSWORD`, confirmam a propriedade do site e chamam o workflow GitHub Actions. O histórico e os logs vêm do GitHub; não há base de dados nem armazenamento próprio de execuções.

> Neste checkout o painel está no subdiretório `painel-loadtest/`, ao lado do runner que fica na raiz do mesmo repositório. Na Vercel, configure **Root Directory = `painel-loadtest`**. Se separar os projetos em repositórios GitHub distintos, mantenha no repositório runner os ficheiros da raiz e aponte `GITHUB_REPO` para ele.

## Pré-requisitos

- Repositório GitHub com `.github/workflows/load-test.yml` no branch que será usado.
- Conta Vercel para publicar este diretório como projeto **painel-loadtest**.
- Um domínio próprio sob o seu controlo e acesso para publicar um ficheiro de texto na raiz pública.
- Um token GitHub **fine-grained** limitado ao repositório do runner.

## Passo 1 — preparar o token de propriedade

Gere um segredo aleatório localmente e guarde-o num gestor de segredos:

```sh
openssl rand -hex 32
```

Publique no site que pretende testar o ficheiro de texto `/loadtest-verify.txt` cujo conteúdo seja exatamente esse valor. Exemplo: se o site é `https://exemplo.pt`, o URL deve ser `https://exemplo.pt/loadtest-verify.txt`. Uma quebra de linha final é aceite.

O valor tem de ser o mesmo em dois locais:

1. **GitHub → Settings → Secrets and variables → Actions → New repository secret**: nome `LOADTEST_TOKEN`.
2. **Vercel → Project → Settings → Environment Variables**: nome `LOADTEST_TOKEN`.

Sem confirmação do ficheiro, nenhuma carga é iniciada. O endpoint de verificação é um GET leve; a carga só começa depois de o conteúdo coincidir. Rode o token e atualize ambos os segredos e o ficheiro se for exposto.

## Passo 2 — criar o token GitHub fine-grained

1. No GitHub, abra **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Dê-lhe um nome como `painel-loadtest-vercel` e escolha uma expiração curta/adequada.
3. Em **Repository access**, selecione **Only select repositories** e escolha apenas o repositório que contém o workflow.
4. Em **Repository permissions**, conceda **Actions: Read and write**. Não conceda acesso a outros repositórios ou permissões desnecessárias.
5. Crie o token e copie-o diretamente para a variável Vercel `GITHUB_TOKEN`. O GitHub só o mostra uma vez. Nunca o coloque no HTML, no Git, em logs ou neste chat.

O token permite ao painel despachar o workflow e consultar execuções, jobs e logs apenas no repositório selecionado. Se o GitHub devolver erro de autenticação/permissões, emita um token fine-grained novo com o acesso correto e atualize a Vercel.

## Passo 3 — publicar na Vercel

1. Na Vercel, escolha **Add New → Project** e importe o repositório que contém o painel.
2. Defina **Project Name** como `painel-loadtest` e **Root Directory** como `painel-loadtest` (ative *Include files outside the root directory* apenas se a sua organização separar o runner de outra forma; o painel aqui não depende de ficheiros externos).
3. Escolha **Other** ou deteção automática, sem comando de build e sem dependências. `package.json` declara Node.js `20.x`; em **Settings → Functions**, use Node 20. `vercel.json` define até 60 s para despachar/verificar e recolher logs; confirme que o plano Vercel do projeto permite esse máximo.
4. Em **Settings → Environment Variables**, adicione as cinco variáveis seguintes para Production e para Preview se também quiser testar nesses deployments:

| Variável | Valor |
|---|---|
| `PANEL_PASSWORD` | Palavra-passe longa e aleatória, diferente do token GitHub. É a senha que introduz no painel. |
| `LOADTEST_TOKEN` | O mesmo segredo do GitHub Actions e do ficheiro `/loadtest-verify.txt`. |
| `GITHUB_REPO` | `proprietário/nome-do-repositório` que contém `.github/workflows/load-test.yml`. |
| `GITHUB_TOKEN` | Token fine-grained criado no passo 2. |
| `GITHUB_REF_NAME` | Branch que contém o workflow, normalmente `main`. |

`WORKFLOW_FILE` é opcional; o padrão é `load-test.yml`. Se alterar o nome do ficheiro, defina `WORKFLOW_FILE` apenas com o nome, por exemplo `meu-workflow.yml`. Não inclua `.github/workflows/`.

5. Defina cada variável como **Sensitive/Encrypted** quando a Vercel oferecer essa opção, guarde e faça **Deploy**. Ative a proteção de deployment/SSO da Vercel se disponível; não partilhe a URL do painel publicamente. A API também exige a palavra-passe no cabeçalho, mas isso não substitui o controlo de acesso.

## Passo 4 — correr o primeiro teste

1. Abra a URL HTTPS da deployment Vercel.
2. Confirme que o URL `/loadtest-verify.txt` do domínio a testar mostra apenas o token esperado (não o publique em capturas de ecrã ou logs).
3. Preencha um URL HTTPS sem query string/fragmento, por exemplo `https://o-seu-dominio.pt/`. O domínio tem de ser público e não pode ser IP, localhost, rede de anúncios, encurtador ou plataforma de terceiros.
4. Deixe **10 min — Recomendado**, **1.000 pedidos** a cada **3 min** (5,56 pedidos/s), e mantenha o stress opcional desligado no primeiro teste. Introduza `PANEL_PASSWORD` e escolha **Iniciar teste**.
5. Confirme em **Logs do teste** que aparece a execução, o passo de propriedade e a linha de progresso. O histórico atualiza a cada 20 s; os logs, a cada 5 s. No fim, use **Abrir no GitHub** para ver o relatório completo e os artefactos.

Só aumente a duração ou ative o stress com autorização explícita e monitorização do site, da aplicação e da base de dados. O limite é 20 pedidos/s para a carga base e 20 pedidos/s para cada patamar de stress, sem sobreposição. O teste envia GET e não segue redirecionamentos.

## O que faz o painel

- Calcula pedidos/s e total aproximado em tempo real; bloqueia ritmos base acima de 20 pedidos/s.
- Exige senha em todos os endpoints e guarda-a apenas em `sessionStorage` do separador do navegador.
- `POST /api/run`: valida os valores, rejeita IPs/localhost e plataformas proibidas, confirma o ficheiro de propriedade e despacha o workflow.
- `GET /api/runs`: mostra as últimas 10 execuções.
- `GET /api/logs?run_id=...`: obtém jobs/logs, marca o passo em curso e remove sequências ANSI e valores secretos antes de responder.
- O painel usa `textContent` ao mostrar logs e títulos; não interpreta conteúdo de log como HTML.

## Limites e resolução de problemas

- **Palavra-passe incorreta:** confirme `PANEL_PASSWORD` no deployment ativo; faça redeploy depois de mudar variáveis.
- **Propriedade não confirmada:** verifique que o ficheiro está acessível por HTTPS, na raiz do mesmo host, responde HTTP 200 e corresponde ao `LOADTEST_TOKEN` dos dois serviços.
- **GitHub 401/403:** confirme que `GITHUB_TOKEN` é fine-grained, está limitado ao repositório certo e tem Actions read/write. Confirme também `GITHUB_REPO`, `GITHUB_REF_NAME` e se o workflow já está nesse branch.
- **Workflow não encontrado:** confirme `WORKFLOW_FILE` (nome do ficheiro apenas) e a existência do workflow em `.github/workflows/`.
- **Execução foi enviada mas o ID ainda não aparece:** atualize o histórico alguns segundos depois; a API de `workflow_dispatch` não devolve diretamente o ID.
- **Limite de 20 pedidos/s:** reduza `Pedidos` ou aumente `A cada (min)`. A duração permitida é de 1 a 300 minutos.

## Privacidade

Não há serviços de analytics no painel. O token GitHub e a senha só existem em variáveis de ambiente e são enviados ao servidor pelo endpoint protegido; nunca são gravados no relatório. O histórico permanece no GitHub Actions e segue a retenção configurada para artefactos (30 dias). Os logs são saneados antes de chegarem ao navegador.
