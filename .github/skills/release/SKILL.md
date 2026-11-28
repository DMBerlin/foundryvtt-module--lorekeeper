---
name: release
description: >-
  Publica uma nova versão do Lorekeeper (DMBerlin/foundryvtt-module--lorekeeper) de ponta a
  ponta: anuncia a intenção, resolve os pontos abertos com o usuário (versão
  SemVer e compatibilidade declarada com o Foundry VTT), move Unreleased do
  CHANGELOG para a versão com a linha de compatibilidade, cria o commit e a tag
  assinada vX.Y.Z, faz o push atômico que dispara o workflow Release e acompanha
  o pipeline até o manifesto público do Foundry servir a nova versão. Use quando
  o usuário pedir release, nova versão, tag ou publicação.
---

# release

Leia a skill `commit` antes de começar. Trabalhe **somente** na worktree `main`.

## Política de versões

- O módulo **Lorekeeper** é 100% agnóstico a sistema e segue **SemVer (`X.Y.Z`)**.
- A compatibilidade com o core do Foundry VTT é **documentada**, não codificada no número:
  - no `module.json`: `compatibility` (`minimum`, `verified` e opcionalmente `maximum`);
  - no `CHANGELOG.md`: cada versão começa com a linha `**Compatibilidade:** Foundry VTT (…)` gravada pelo `tools/changelog.mjs release`;
  - na GitHub Release: título `vX.Y.Z · Foundry VTT <verified>` e a mesma linha nas notas.
- Tags publicadas são imutáveis: nunca mova nem reutilize uma tag que já foi enviada.

## 1. Anunciar a intenção

Antes de qualquer comando que altere algo, diga ao usuário, em poucas linhas, o que vai acontecer: as fases desta skill e que, ao final, a release ficará pública e o manifesto (`releases/latest/download/module.json`) passará a servi-la a todos os mundos que instalaram o módulo.

## 2. Levantar o estado (somente leitura)

```bash
export GH_TOKEN="${GH_TOKEN:-$(gh auth token --user DMBerlin)}"
git status --short                                         # precisa estar vazio
git fetch -q origin --tags
git rev-list --left-right --count origin/main...main       # precisa ser "0 0"
git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || echo "sem tags"
node tools/changelog.mjs next                              # versão sugerida
node tools/changelog.mjs compat                            # compatibilidade declarada
node -p 'JSON.stringify(require("./module.json").compatibility)'     # core declarado
curl -s -m 5 "${FOUNDRY_URL:-http://localhost:30000}/api/status"; echo   # core em execução (campo version), se o Foundry estiver no ar
gh run list -R DMBerlin/foundryvtt-module--lorekeeper --workflow release.yml --limit 3
make check
```

Bloqueios (pare e explique; não siga para a fase 3):
- árvore suja ou `main` diferente de `origin/main` (commits sem push ou `main` desatualizada);
- `Unreleased` vazio em `CHANGELOG.md`;
- `make check` falhando;
- um workflow `Release` ainda em execução.

A regra do `next`:
- sem nenhuma tag: usa a versão atual do `module.json` (primeira release);
- `Removed` ou `BREAKING`: minor em `0.x`, major a partir de `1.0`;
- `Added` ou `Changed`: minor;
- só `Fixed` ou `Security`: patch.

## 3. Pontos abertos e versão

Mostre ao usuário, de forma compacta:
- as entradas de `Unreleased`, agrupadas por seção (contagem e resumo);
- a versão sugerida e o motivo;
- a compatibilidade declarada no `module.json`, comparada com o core do Foundry em execução (se disponível).

Depois faça **uma única** pergunta com:
- **versão**: a sugestão como padrão, mais as alternativas patch, minor e major (texto livre permitido);
- **compatibilidade**, só se houver divergência (por exemplo, core do Foundry em execução mais novo que `compatibility.verified`): atualizar `verified` para a versão testada ou manter;
- **publicar agora**: sim (padrão) ou só preparar localmente, sem push.

Não invente pontos abertos: se não houver divergência de compatibilidade, pergunte só sobre versão e publicação.

Se o usuário pedir para atualizar a compatibilidade, edite o `module.json` e faça um commit próprio antes da release seguindo a skill `commit`: `chore: bump verified foundry compatibility`.

## 4. Cortar a versão

```bash
node tools/changelog.mjs release <x.y.z>     # CHANGELOG: Unreleased → "## v<x.y.z> - <data>" + linha de compatibilidade; module.json: version + download
node tools/changelog.mjs notes <x.y.z>       # conferir as notas
make package && rm -rf dist                  # valida download, manifest e geração do zip
make check
git add CHANGELOG.md module.json
git commit -m "chore(release): v<x.y.z>"
git tag -s v<x.y.z> -m "v<x.y.z>"
git log -1 --format='%G? %s' && git tag -v v<x.y.z> >/dev/null && echo "tag assinada OK"
```

A tag precisa ser **anotada e assinada** (`-s`) e o commit deve seguir estritamente a skill `commit` (linha única, sem `--trailer`).

Se o usuário escolheu só preparar, pare aqui: entregue a versão, as notas, o comando `git push --atomic origin main v<x.y.z>` e como desfazer antes do push (`git tag -d v<x.y.z> && git reset --hard HEAD~1`).

## 5. Disparar e acompanhar o pipeline

```bash
git push --atomic origin main v<x.y.z>
```

O `--atomic` envia a `main` e a tag juntas, ou nenhuma. A tag dispara o workflow **Release** (`.github/workflows/release.yml`), que:
1. valida que a tag bate com o `module.json`, está na `main` e tem seção no `CHANGELOG.md`;
2. roda `make check`;
3. empacota `dist/module.zip` e `dist/module.json` (`tools/package.sh`);
4. publica a GitHub Release como `latest`, com título `v<x.y.z> · Foundry VTT <verified>` e as notas do `CHANGELOG.md`;
5. confere que `releases/latest/download/module.json` serve a nova versão e que o `download` responde.

Acompanhe até o fim:

```bash
run=$(gh run list -R DMBerlin/foundryvtt-module--lorekeeper --workflow release.yml --branch v<x.y.z> --limit 1 --json databaseId -q '.[0].databaseId')
gh run watch "$run" -R DMBerlin/foundryvtt-module--lorekeeper --exit-status --interval 10 > /dev/null
gh release view v<x.y.z> -R DMBerlin/foundryvtt-module--lorekeeper --json name,url,assets -q '"\(.name) · \([.assets[].name] | join(", ")) · \(.url)"'
gh api repos/DMBerlin/foundryvtt-module--lorekeeper/releases/latest -q '"latest=\(.tag_name)"'
curl -sL https://github.com/DMBerlin/foundryvtt-module--lorekeeper/releases/latest/download/module.json | node -p 'JSON.parse(require("fs").readFileSync(0)).version'
```

### Se o pipeline falhar

Leia o log (`gh run view "$run" --log-failed -R DMBerlin/foundryvtt-module--lorekeeper`) e classifique:
- **falha transitória** (rede, runner): `gh run rerun "$run" --failed` e acompanhe de novo;
- **falha real** antes de publicar (validação, testes, empacotamento): a tag já é pública e não deve ser movida. Explique a causa ao usuário, corrija na `main` com um commit próprio e publique uma nova versão patch (`<x.y.z+1>`) rodando esta skill de novo. Se a GitHub Release chegou a ser criada incompleta, peça confirmação antes de apagá-la (`gh release delete v<x.y.z> --yes`), mantendo a tag.

## 6. Manifesto e Formulário do Foundry (Add Version)

Entregue a URL do manifesto público para instalação direta no Foundry:
- **Manifest URL (sempre última versão):** `https://github.com/DMBerlin/foundryvtt-module--lorekeeper/releases/latest/download/module.json`

E, caso o pacote esteja listado em `foundryvtt.com`, entregue os valores prontos para o formulário **Add Version** (lidos do `module.json` publicado):

| Campo | Valor |
|---|---|
| Version Number | `<x.y.z>` |
| Package Manifest URL | `https://github.com/DMBerlin/foundryvtt-module--lorekeeper/releases/download/v<x.y.z>/module.json` |
| Release Notes URL | `https://github.com/DMBerlin/foundryvtt-module--lorekeeper/releases/tag/v<x.y.z>` |
| Minimum Core Version | `compatibility.minimum` |
| Verified Core Version | `compatibility.verified` |
| Maximum Core Version | `compatibility.maximum`; em branco se o `module.json` não declarar |

## 7. Entregar

Responda de forma concisa:
- versão, commit e tag;
- link da release e status do workflow;
- versão servida pelo manifesto público (`releases/latest/download/module.json`);
- as notas da versão (`node tools/changelog.mjs notes <x.y.z>`), resumidas se forem longas;
- a tabela do formulário Add Version (fase 6), com os valores reais.
