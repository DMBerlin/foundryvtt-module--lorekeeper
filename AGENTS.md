# Diretrizes para Agentes de IA (`AGENTS.md`) — Lorekeeper

Este documento instrumentaliza qualquer agente ou modelo de IA (Gemini, Claude, Copilot, Cursor, etc.) a iniciar iterações, corrigir bugs ou desenvolver novas funcionalidades no módulo **Lorekeeper** para Foundry VTT v14+ com máxima coerência arquitetural.

---

## 1. Visão & Integridade Conceitual

- **Projeto:** **Lorekeeper** (`id: "lorekeeper"`, repositório `DMBerlin/foundryvtt-module--lorekeeper`).
- **O que é:** Um **Codex Vivo de Campanha em tela cheia** para **Foundry VTT v14+**, **100% agnóstico a sistema**, compartilhado por toda a mesa e **100% editado pelo Mestre**.
- **Referências de Design:**
  - *Ember* (Foundry Gaming): interface editorial minimalista e centralizada sem "caixas de dashboard", 5 ícones centralizados no topo, pilar de arte à direita e `TypeDataModel` em `JournalEntryPage`.
  - *The Witcher 3*: paleta padrão `clay-ember` (marrom-carvão escuro descendo para vermelho barro) e entradas que evoluem bloco a bloco.
  - *The Design of Design* (Frederick P. Brooks Jr.): decisões arquiteturais explícitas documentadas em [`docs/DESIGN_DECISIONS.md`](docs/DESIGN_DECISIONS.md). **Consulte esse arquivo antes de alterar decisões estruturais.**

---

## 2. Arquitetura Técnica (Foundry VTT v14+)

- **Stack:** **Vanilla ES Modules (`.mjs`) + CSS puro** (zero bundler, zero build step).
- **Persistência Nativa (Visibilidade, não Sigilo):**
  - **Pasta Raiz Gerenciada:** `Folder` (`type: "JournalEntry"`, flag `isRootFolder: true`) com 5 subpastas (uma por aba), ocultada automaticamente na sidebar nativa para jogadores (e opcionalmente para o GM via setting `hideFolderGm`).
  - **1 Entrada = 1 `JournalEntry`** (`flags.lorekeeper.isCodexEntry: true`), visibilidade global controlada por `ownership.default` (`0 = NONE`, `2 = OBSERVER`).
  - **1 Bloco Evolutivo = 1 `JournalEntryPage` (`type: "lorekeeper.block"`):** validado por `LorekeeperBlockModel` (`scripts/data/block-model.mjs`, `foundry.abstract.TypeDataModel`). Blocos trancados (`ownership.default = 0`) ficam ocultos **na interface**. Atenção: o Foundry envia todos os `JournalEntry` e páginas a todos os clientes, então ownership **não** é sigilo; toda remoção de dados GM-only para jogadores passa por `projectEntryView` (`scripts/data/helpers.mjs`) e é coberta por teste.
  - **Identidade Evolutiva (`resolveEffectiveIdentity` em `scripts/data/helpers.mjs`):** cabeçalho resolvido a partir da base + `overrides` apenas dos **blocos revelados** (evitando spoilers acidentais na narração do Mestre, com badge de aviso quando existem overrides futuros trancados).
  - **Estado "Não Lido":** `user.flags.lorekeeper.readRevisions[entryId]` guarda a **revisão** (`lastRevealedAt`) vista pelo jogador; a revisão é gerada por `nextRevision` (monotônica) e marcada como lida só **depois** que o detalhe renderiza.
  - **Socket:** payload contém apenas `entryId`; mensagens só são aceitas se o remetente for GM e a entrada é resolvida localmente.
- **Interface (`ApplicationV2`):**
  - `LorekeeperApp` (`scripts/apps/codex-app.mjs`) usa `HandlebarsApplicationMixin(ApplicationV2)` com **3 `PARTS` independentes** (`header`, `sidebar`, `detail`).
  - **Grid Horizontal Invariante:** o layout mantém trilhas fixas nas 5 abas (`215px` índice agrupado | coluna de leitura | `320px` espaço do pilar de arte) para **zero salto horizontal** ao trocar entre abas com e sem pilar de arte.
  - **Modais Singleton:** `LorekeeperEntryEditor` e `LorekeeperBlockEditor` estendem `LorekeeperEditorBase` (`scripts/apps/editor-base.mjs`) e devem ser abertos via `.open(...)`, que usa registro síncrono para impedir janelas duplicadas.
  - **Sheet Nativa:** `LorekeeperBlockPageSheet` (`scripts/apps/block-page-sheet.mjs`) renderiza/edita páginas `lorekeeper.block` no journal nativo do Foundry.
  - **Teclado:** `Shift+L` abre/fecha (Shift+C é do `core.focusChat` no v14); `Esc` é uma keybinding (`closeCodex`, precedência `PRIORITY`) que só fecha o codex quando nenhuma janela/menu do core consumiria a tecla.
- **Idioma & Localização (`scripts/i18n.mjs`):**
  - Todo texto visível em `.hbs` deve usar `{{lkLocalize "LOREKEEPER...."}}` e em `.mjs` usar `localize` / `format` / `hasKey` de `scripts/i18n.mjs`.
  - A configuração `language` (`scope: "world"`) permite ao GM definir o idioma para toda a mesa (`auto`, `pt-BR`, `en`).
  - Mantenha **100% de paridade de chaves** entre `lang/en.json` e `lang/pt-BR.json` (verificado automaticamente em `make check`).
- **Temas Extensíveis (`scripts/themes/registry.mjs`):**
  - Configuração `theme` (`scope: "world"`), tokens CSS `--lk-*` sob `.lorekeeper-app[data-theme="<id>"]` e hook público `lorekeeper.registerThemes`.

---

## 3. Mapa de Arquivos

```text
├── module.json                  # Manifesto Foundry v14+ e documentTypes.JournalEntryPage.block
├── CHANGELOG.md                 # Keep a Changelog + SemVer (gerenciado por tools/changelog.mjs)
├── Makefile                     # Validação, testes, package, bundle, symlink e deploy local
├── LICENSE                      # MIT
├── CONTRIBUTING.md              # Guia de contribuição (en)
├── CODE_OF_CONDUCT.md / SECURITY.md
├── AGENTS.md                    # Este guia operacional
├── .github/
│   ├── workflows/               # CI (push/PR) e Release (tag vX.Y.Z -> GitHub Release)
│   └── skills/                  # Skills do repositório (commit, release)
├── tools/
│   ├── changelog.mjs            # CLI para Unreleased, SemVer, release e notas
│   ├── check.mjs                # Validação estática (manifesto, chaves i18n, templates)
│   └── package.sh               # Empacota dist/module.zip e dist/module.json para Release
├── docs/DESIGN_DECISIONS.md     # Árvore de Decisão de Brooks (fonte da verdade arquitetural)
├── lang/                        # en.json e pt-BR.json (paridade obrigatória)
├── scripts/
│   ├── constants.mjs            # MODULE_ID, TABS, SETTINGS, enums
│   ├── i18n.mjs                 # localize/format respeitando idioma World do GM
│   ├── lorekeeper.mjs           # Hooks init/ready, settings, SceneControls, keybinding
│   ├── socket.mjs               # Toast clicável + chime Web Audio API
│   ├── data/
│   │   ├── block-model.mjs      # LorekeeperBlockModel (TypeDataModel)
│   │   ├── categories.mjs       # Lógica pura das categorias gerenciadas pelo GM (Trunk 6.6)
│   │   ├── helpers.mjs          # Lógica pura testável em Node (overrides, sort, group, search)
│   │   └── repository.mjs       # CRUD em JournalEntry / JournalEntryPage
│   ├── themes/registry.mjs      # ThemeRegistry + tema padrão clay-ember
│   └── apps/
│       ├── codex-app.mjs        # LorekeeperApp (ApplicationV2)
│       ├── category-manager.mjs # Modal singleton "Gerenciar categorias" (todas as abas, com nome do agrupamento)
│       ├── entry-editor.mjs     # Modal singleton de criação/edição de Entrada
│       └── block-editor.mjs     # Modal singleton de criação/edição de Bloco + ProseMirror
├── templates/                   # Templates Handlebars (.hbs)
├── styles/
│   ├── lorekeeper.css           # Layout base consumindo --lk-*
│   └── themes/clay-ember.css    # Tema padrão (marrom escuro -> vermelho barro)
├── tests/helpers.test.mjs       # Testes unitários nativos (node --test)
└── tests/e2e/                   # Smoke test Playwright opcional (make smoke)
```

---

## 4. Fluxo de Desenvolvimento, Foundry Local, Symlink & Deploy

Este repositório usa o padrão **Git `bare` + `worktrees`** (`.bare/` + `.git` + worktrees irmãos como `main/`, `feat-*/`).

### Ambiente Foundry VTT Local & Symlink
- **Instalação do Foundry VTT v14 local:** configurada via `FOUNDRY_APP` (padrão `$(HOME)/Documents/FoundryVTT/FoundryVTT-14.370`, iniciado via `make start-foundry` ou `node main.mjs`).
- **Diretório de módulos (User Data):** `~/Library/Application Support/FoundryVTT/Data/modules/lorekeeper` (sobrescrevível via `FOUNDRY_DATA=...`).
- **Symlink ativo:**
  - `make deploy` — valida (`make check`), gera o bundle limpo em `dist/lorekeeper/` + `dist/lorekeeper.zip` e cria/atualiza o symlink `~/Library/Application Support/FoundryVTT/Data/modules/lorekeeper -> <worktree>/dist/lorekeeper`.
  - `make link` — aponta o symlink direto para a raiz do worktree atual (`<worktree>`) para desenvolvimento com reload instantâneo (`F5` no navegador) sem regerar bundle.
  - `make unlink` — remove o symlink do Foundry local.
- **Envio para VM / Foundry na Nuvem:** copie a pasta `dist/lorekeeper/` para `<FOUNDRY_DATA>/Data/modules/lorekeeper` **ou** extraia `dist/lorekeeper.zip` (que já contém a pasta raiz `lorekeeper/`) dentro de `<FOUNDRY_DATA>/Data/modules/`. Para instalação via gerenciador nativo do Foundry, use o manifesto público `https://github.com/DMBerlin/foundryvtt-module--lorekeeper/releases/latest/download/module.json`.

### Validação Obrigatória
Antes de encerrar qualquer tarefa ou fazer commit, execute e garanta **0 erros**:
- `make check` (ou `make test`) — roda `tools/check.mjs` (manifesto e arquivos declarados, paridade `en.json` ↔ `pt-BR.json`, chaves i18n usadas em código/templates e templates referenciados), `node --check` em todos os `.mjs` e `node --test tests/*.test.mjs`.
- `make smoke` (opcional, exige Foundry rodando com mundo descartável) — smoke test E2E com Playwright como GM e jogador; ver [`tests/e2e/README.md`](tests/e2e/README.md).

---

## 5. Skills do Repositório (`.github/skills/`)

Todo agente deve consultar e respeitar as skills registradas em `.github/skills/<nome>/SKILL.md`:

1. **`commit`** ([`.github/skills/commit/SKILL.md`](.github/skills/commit/SKILL.md)):
   - **Gatilho:** Sempre que for realizar um commit no repositório.
   - **Regras:** Commits atômicos, padrão *Conventional Commits*, mensagem em **linha única** e **estritamente sem `--trailer`** (proibido `Co-authored-by`, `Signed-off-by`, etc.).
2. **`release`** ([`.github/skills/release/SKILL.md`](.github/skills/release/SKILL.md)):
   - **Gatilho:** Quando o usuário pedir release, nova versão, tag ou publicação do manifesto público no GitHub.
   - **Regras:** Corta versão SemVer em `CHANGELOG.md` e `module.json` (`tools/changelog.mjs`), valida com `make package` e `make check`, cria tag assinada `vX.Y.Z`, envia via `git push --atomic origin main vX.Y.Z` e acompanha o workflow `.github/workflows/release.yml` até `releases/latest/download/module.json` servir a nova versão.
