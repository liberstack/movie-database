# 🎬 Nebula Movies

Aplicação web para buscar filmes, séries e episódios usando a [API da OMDb](https://www.omdbapi.com/), escrita em **TypeScript puro** — sem framework, sem bundler, sem dependência de runtime. Só DOM, `fetch` e módulos ES nativos do browser.

Esse README existe pra explicar **como o projeto é organizado** e **por que** ele foi organizado assim, então mesmo que você não tenha escrito uma linha dele, consiga entender o fluxo em poucos minutos.

---

## 1. Visão geral rápida

O usuário digita um título, escolhe filtros opcionais (tipo, década, gênero, país) e clica em buscar. A aplicação:

1. Consulta a OMDb pra descobrir **quais IDs de filme** batem com o título buscado.
2. Busca os **detalhes completos** de cada ID em paralelo (limitado, pra não estourar rate limit), reaproveitando o cache de detalhes já carregados.
3. Filtra os resultados localmente pelos filtros que a OMDb não suporta direto (gênero, país, década).
4. Renderiza a lista, ordenada por nota do IMDb.
5. Ao clicar num item, abre um modal com sinopse, elenco, prêmios, notas etc.

Não tem backend próprio — o browser conversa direto com `omdbapi.com`.

---

## 2. Estrutura de pastas

```
nebula-movies/
├── src/                  # todo o código-fonte TypeScript
│   ├── main.ts           # ponto de entrada da aplicação
│   ├── search.ts         # tela de busca: formulário, filtros locais, orquestração, lista
│   ├── api.ts            # acesso à OMDb: fetch + timeout, erros, paginação, cache de detalhes
│   ├── modal.ts          # abrir/fechar o modal (foco, ESC, scroll lock)
│   ├── detail.ts         # monta o HTML interno do modal
│   ├── utils.ts          # escapeHtml, hasValue, mapLimit
│   └── types.ts          # contratos de tipo da API da OMDb
│
├── dist/                 # JS compilado (gerado pelo tsc — não vai pro git)
├── index.html            # HTML raiz, carrega dist/main.js como módulo ES
├── style.css             # estilos globais
├── tsconfig.json         # configuração do compilador TypeScript
├── package.json          # scripts (build/dev/typecheck) e dependência de dev (typescript)
├── package-lock.json
├── .gitignore            # ignora node_modules/ e dist/
└── .github/
    └── workflows/
        └── deploy.yml    # build + deploy automático pro GitHub Pages (Actions nativo)
```

**Por que `dist/` não vai pro git?** Porque é **gerado**, não é fonte. Todo artefato de build (coisa que pode ser recriada a partir do código-fonte) fica de fora do controle de versão — quem precisa dele é a etapa de deploy, que gera na hora (veja a seção 6).

---

## 3. Arquitetura: como as peças se encaixam

Não tem Redux, não tem componente, não tem estado global complexo. É o padrão mais simples que existe pra DOM puro: **funções que recebem um elemento e populam ele com HTML + listeners.**

### 3.1 Grafo de dependências entre módulos

```
main.ts
  └─▶ search.ts
        ├─▶ api.ts ──▶ utils.ts, types.ts
        ├─▶ modal.ts
        │     └─▶ detail.ts ──▶ utils.ts
        └─▶ utils.ts
```

- `main.ts` não sabe nada sobre filmes. Só pega a `<main id="app">` do HTML e delega tudo pra `search.ts`.
- `search.ts` é o "controller" da tela: monta o formulário, dispara a busca, aplica os filtros locais e renderiza a lista. Não faz `fetch` direto.
- `api.ts` é a única camada que fala com a OMDb: monta URLs, aplica timeout, traduz erros da API, pagina, controla concorrência e guarda o cache de detalhes.
- `modal.ts` é genérico: só sabe abrir/fechar um overlay (e cuidar de foco, ESC e scroll). Não sabe *o que* tem dentro — quem monta o conteúdo é o `detail.ts`.
- `detail.ts` é uma função pura que transforma um `OMDbDetail` em string HTML. Não manipula DOM, não tem estado.
- `utils.ts` não depende de DOM nem da OMDb: `escapeHtml`, `hasValue` (trata o `"N/A"` da OMDb) e `mapLimit`.
- `types.ts` não tem lógica nenhuma — só descreve o formato dos dados que a OMDb devolve.

Essa separação existe pra cada arquivo ter **uma responsabilidade só**: buscar dado é diferente de filtrar, que é diferente de renderizar lista, que é diferente de renderizar modal.

### 3.2 Fluxo de uma busca, passo a passo

```
usuário digita "blade runner" e clica em Search
        │
        ▼
doSearch()                         [search.ts]
   valida se o campo não está vazio
        │
        ▼
searchMovies(title, type, genre, country)
   aborta a busca anterior (se houver) e cria um AbortController novo
        │
        ├─▶ fetchIds(title, type, startYear, endYear, signal)        [api.ts]
        │     busca IDs na OMDb (endpoint "s=")
        │     • sem filtro de década: 1 request (+ até 4 páginas extras)
        │     • com filtro de década: 1 request por ano, em paralelo
        │       (limitado por mapLimit, pra não estourar rate limit)
        │     devolve { ids, failedRequests }
        │
        ├─▶ mapLimit(ids, ..., fetchDetail)                          [api.ts]
        │     busca o detalhe de CADA id (endpoint "i=")
        │     também limitado em paralelo; ids já vistos saem do cache
        │
        ├─▶ matchesFilters(movie, genre, country, startYear, endYear)
        │     filtra localmente o que a OMDb não filtra na URL
        │     (gênero e país não são parâmetros da API de busca)
        │
        ├─▶ sort por imdbRating, decrescente
        │
        └─▶ renderMovieLi(movie, resultsEl) para cada resultado
              cria <li><button>, registra o clique → openModal(movie)
```

### 3.3 Por que existe `mapLimit`?

A OMDb tem uma **key gratuita e limite de requisições**. Se você buscar com filtro de "1980s", ingenuamente isso significa 10 anos × N páginas × N detalhes — facilmente **centenas de requests simultâneos** se disparados todos de uma vez com `Promise.all`.

`mapLimit` é um "pool de workers" simples: só deixa `N` requests rodando ao mesmo tempo (hoje `N = CONCURRENCY = 6`), e assim que uma termina, a próxima da fila começa. Isso é aplicado em **duas camadas** dentro de `fetchIds`:

1. Primeiro busca a página 1 de cada ano (respeitando o limite).
2. Depois busca as páginas extras de todos os anos juntas, também respeitando o limite — em vez de cada ano ter seu próprio limite paralelo isolado (o que somaria muito mais que 6 requests reais ao mesmo tempo).

Duas garantias adicionais:

- Se um worker lança erro fatal, os outros **param de puxar itens novos** da fila.
- Se o `AbortSignal` for abortado, também param. Quem chama checa `signal.aborted` antes de usar o resultado.

### 3.4 Concorrência: uma busca por vez

Cada busca cria um `AbortController`. Iniciar uma nova busca **aborta a anterior**: os `fetch` em voo são cancelados, a fila do `mapLimit` para, e a busca antiga não escreve mais nada na lista nem no status (todo ponto de escrita checa `signal.aborted`). Sem isso, clicar em Search duas vezes fazia as duas buscas anexarem resultados na mesma lista.

### 3.5 Tratamento de erros da OMDb

A OMDb responde erro como **JSON com `Response: "False"`** (inclusive com HTTP 401 pra quota/key). `fetchJson` lê o corpo antes de olhar o status e separa dois casos:

| Situação | Exemplo | Comportamento |
|---|---|---|
| Sem resultado | `Movie not found!` | Não é erro. A busca retorna vazio → "No results found." |
| Erro que aborta | `Request limit reached!`, `Invalid API key!`, `Too many results.` | Lança `OmdbApiError`, a busca inteira para, e a mensagem aparece na tela (`OMDb: ...`) |
| Falha isolada | timeout, rede, HTTP 5xx | Conta como falha parcial; a busca continua e o status mostra `(N failed to load, N search request(s) failed)` |

Todo `fetch` tem timeout de 10s (`REQUEST_TIMEOUT_MS`).

### 3.6 Cache de detalhes

`fetchDetail` guarda cada detalhe carregado num `Map` em memória, por `imdbID`. Repetir a busca ou mudar só um filtro não gasta quota de novo com filmes já vistos. O cache vive enquanto a aba estiver aberta.

### 3.7 O modal é "burro" de propósito

`openModal()` não sabe nada sobre filme — ele só:
1. Cria (ou reaproveita) uma `<div id="movie-modal-overlay">` com `role="dialog"` e `aria-modal`.
2. Pede pro `detail.ts` montar o HTML de dentro (`buildDetailHTML`).
3. Cuida do genérico: foco no botão de fechar ao abrir e devolução do foco ao fechar, Tab preso dentro do modal, fechar no ESC ou clicando fora, travar o scroll da página, trocar poster quebrado por um placeholder.

Se amanhã você quiser um modal pra outra coisa (tipo detalhes de um ator), você reaproveita `modal.ts` inteiro e só troca a função que monta o HTML.

### 3.8 Segurança: escape de HTML

Todo texto vindo da OMDb (título, sinopse, elenco, URL do poster, notas...) passa por `escapeHtml()` antes de entrar em template de `innerHTML`. Na lista de resultados o texto entra via `textContent`. Regra do projeto: **dado de API nunca entra em `innerHTML` sem escape**.

---

## 4. Tipagem (`types.ts`)

O TypeScript não muda nada em tempo de execução — ele existe só pra te avisar **em tempo de compilação** quando você tenta usar um campo que não existe ou passar o tipo errado.

Toda resposta da OMDb é uma **união discriminada** por `Response`:

- `OMDbSearchResponse = OMDbSearchOk | OMDbError` → endpoint de busca (`?s=...`).
- `OMDbDetailResponse = OMDbDetail | OMDbError` → endpoint de detalhe (`?i=...`).

Depois de `if (data.Response === "True")`, o compilador sabe que `Search` / `Title` / etc. existem. No ramo `"False"`, só existe `Error`. Campos que a OMDb às vezes não manda (`Poster?`, `BoxOffice?`, `Ratings?`) são opcionais.

---

## 5. Como rodar localmente

```bash
# instalar a única dependência de dev (o próprio compilador TS)
npm install

# compilar src/*.ts → dist/*.js uma vez
npm run build

# ou, pra recompilar automaticamente a cada mudança
npm run dev

# só checar tipos, sem gerar arquivos
npm run typecheck
```

**Importante:** como `index.html` carrega `dist/main.js` como `<script type="module">`, o navegador exige que os arquivos venham de um servidor HTTP — abrir o `index.html` direto com `file://` não funciona (módulos ES bloqueiam por CORS/protocolo). Suba um servidor estático simples, por exemplo:

```bash
npx serve .
# ou
python3 -m http.server
```

---

## 6. Build e deploy (`.github/workflows/deploy.yml`)

A cada push na branch `main` (ou manualmente, via *Run workflow*), o workflow roda em dois jobs (`build` e `deploy`):

**Job `build`:**
1. Instala as dependências (`npm ci`, reproduzível a partir do `package-lock.json`) no Node 22, com cache do npm.
2. Compila o TypeScript (`npm run build`) — isso gera `dist/` do zero, já que ele não existe no git.
3. Monta uma pasta `deploy/` só com o que o site precisa em produção: `dist/`, `index.html`, `style.css`, além de um `.nojekyll` vazio (inofensivo; garante que nada tente processar o site como Jekyll).
4. Empacota `deploy/` como artifact via `actions/upload-pages-artifact`.

**Job `deploy`:**
5. Publica esse artifact direto no ambiente `github-pages` via `actions/deploy-pages`.

`cancel-in-progress` está em `false`: um deploy em andamento termina em vez de ser cancelado por um push mais novo (o seguinte entra na fila).

Ou seja: você nunca builda manualmente pra produção — só dá push na `main` e o pipeline cuida do resto.

**Nota histórica:** a versão anterior desse workflow publicava numa branch `gh-pages` via `peaceiris/actions-gh-pages`, com o Source do repo configurado como "Deploy from a branch". Isso disparava um build automático de Jekyll por cima do conteúdo publicado, o que causava falhas de deploy sem relação com o código em si. A branch `gh-pages` foi removida e o Source do repo (Settings → Pages) foi trocado para **"GitHub Actions"** — isso elimina o Jekyll do processo por completo.

---

## 7. Limitações conhecidas

- A key da OMDb usada (`trilogy`) é uma **key pública de teste**, compartilhada e com limite de requisições — não é uma chave paga/privada. Pra uso sério, gerar uma própria (grátis, ~1000 req/dia) e trocar `API_KEY` em `src/api.ts`.
- Como não tem backend, a key fica **exposta no código do cliente**. Isso é aceitável pra uma key de teste gratuita, mas não seria pra uma key paga.
- Buscas com filtro de década fazem múltiplos requests (um por ano, até 5 páginas cada) mais um request de detalhe por filme. Mesmo limitado por `mapLimit` e amortizado pelo cache, uma busca ampla pode consumir centenas de requests da quota diária e demorar alguns segundos.
- Os filtros de **gênero** e **país** são aplicados localmente, depois do fetch, sobre os primeiros 50 resultados que a API devolve por consulta (por ano, quando há década). Numa busca ampla, pode haver filmes que casam com o filtro e não aparecem. A UI avisa isso.
- O cache de detalhes é só em memória: recarregar a página zera.

---

## 8. Créditos

Dados fornecidos pela [OMDb API](https://www.omdbapi.com/).
Projeto: [github.com/liberstack](https://github.com/liberstack)
