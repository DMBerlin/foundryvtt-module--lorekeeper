# Changelog

Mudanças relevantes do módulo **Lorekeeper**. O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e as versões seguem o [SemVer](https://semver.org/lang/pt-BR/). Cada entrada ocupa uma linha, em português. Cada versão começa com a compatibilidade declarada no `module.json` (Foundry VTT) no momento da release.

<!--
Não edite as seções de versão à mão.
- Novas entradas: `node tools/changelog.mjs add <Added|Changed|Fixed|Security|Removed> "<entrada>"`
- Nova versão: `node tools/changelog.mjs release <x.y.z>` (feito pela skill release).
-->

## Unreleased

## v0.7.0 - 2026-12-10

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)

### Changed

- Toast de revelação movido do canto inferior direito para o centro superior da tela para evitar conflito com o chat e outros elementos da interface, respeitando as notificações nativas do Foundry.

## v0.6.0 - 2026-12-10

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)

### Fixed

- Pré-visualização de Jogador fecha automaticamente editores abertos do Mestre e diálogos de movimentação; a busca de jogadores não encontra mais nomes base mascarados por identidade evolutiva.
- Salvar um bloco preserva alterações concorrentes em seções secretas; missões agrupam pelo status efetivo, a pasta nativa usa classe CSS dedicada e cliques em ações dentro do conteúdo de blocos são ignorados.

### Security

- Sanitiza enriquecedores @Embed e @UUID para jogadores: remove embeds de páginas trancadas, bloqueia opções de segredos em embeds visíveis, mascara links sem rótulo para documentos trancados e aplica o nome efetivo de entradas visíveis.
- Entradas e blocos ocultos que ainda possuem permissões individuais exibem indicador com os jogadores com acesso e a ação Ocultar de todos para revogar permissões individuais.
- Blocos criados pelo Journal nativo nascem trancados por padrão, novos objetivos e traços nascem ocultos e a folha nativa de bloco restringe segredos apenas ao Mestre.

## v0.5.0 - 2026-11-30

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)

### Added

- Som breve de virar página ao abrir o Lorekeeper, no volume de Interface do Foundry, com a configuração por cliente Som de Abertura; o sino de descoberta tem prioridade e os dois nunca tocam juntos.
- Transição breve de surgimento (fade-in deslizando para cima) no índice e no conteúdo ao trocar de aba; o cabeçalho permanece estático e a animação respeita a preferência de movimento reduzido.
- Transição de abertura do Lorekeeper: o codex surge em fade-in enquanto índice e conteúdo sobem, no mesmo tempo da troca de aba (também sem som; respeita movimento reduzido).

### Fixed

- Trocar idioma, tema ou modo de exibição logo depois de fechar o Lorekeeper não o reabre mais.

## v0.4.0 - 2026-11-30

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)

### Added

- Categorias gerenciadas pelo Mestre em todas as abas (ato no Diário, prioridade em Missões, categoria em Descobertas, tipo em Ameaças, afiliação em Personagens): criar, renomear, reordenar, restaurar nome padrão e excluir (movendo as entradas para outra categoria ou para nenhuma), pelo índice ou pela janela Gerenciar categorias; o nome do agrupamento de cada aba pode ser trocado (ex.: Arco em vez de Ato), uma aba pode ficar sem categorias, e entradas sem categoria ou com categoria inexistente aparecem em "Sem …" em vez de serem reclassificadas em silêncio.

## v0.3.0 - 2026-11-29

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)

### Added

- Índice lateral: cada aba mostra a regra de agrupamento, e o Mestre cria entradas direto num grupo pelo + (campo rápido ou editor completo com Shift+clique), cria e renomeia grupos em Personagens e Diário, e move entradas entre grupos arrastando ou por Mover para grupo…

### Fixed

- Índice lateral: grupos seguem a ordem canônica de cada aba e as setas de ordenação movem a entrada só dentro do grupo visível, inclusive durante a busca.

## v0.2.2 - 2026-11-29

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)

### Fixed

- Índice lateral: nomes voltam a ficar alinhados à esquerda e o clique não deixa mais a moldura de foco do core; o contorno de foco aparece só na navegação por teclado.
- Índice lateral: cadeado e ponto de não lido ficam numa margem à esquerda, alinhando todos os nomes ao título do grupo, e o contorno de foco não é mais cortado pela borda da rolagem.

## v0.2.1 - 2026-11-29

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)

### Fixed

- Workflow de release: o job de publicação informa o repositório ao gh (GH_REPO), que falhava sem checkout e impediu a publicação da v0.2.0.

## v0.2.0 - 2026-11-29

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)

### Added

- Licença MIT (`LICENSE`) declarada no `module.json` e incluída nos pacotes de release.
- Sheet nativa para páginas `lorekeeper.block`, permitindo ler e editar blocos pelo journal do próprio Foundry.

### Changed

- `make check` agora usa `tools/check.mjs` (Node) para validar arquivos declarados no manifesto, chaves i18n usadas em código e templates referenciados.
- Campos de imagem usam o `<file-picker>` nativo do Foundry, e os editores compartilham uma base singleton que libera a janela se a renderização falhar.
- Botão de cena usa apenas `onChange` no formato de controles do v14, e a versão no log vem do manifesto.
- README reescrito (instalação, uso, configurações, API, temas e aviso de que visibilidade não é sigilo), com guias de contribuição, código de conduta, política de segurança e templates de issue/PR.
- O estado de leitura passa a ser guardado em user.flags.lorekeeper.readRevisions; o mapa antigo lastRead é removido na atualização (redefinição única do 'não lido').
- Registro de temas: IDs já registrados (incluindo o clay-ember padrão) são recusados com aviso; register retorna se o tema foi aceito.

### Fixed

- Estado "não lido" passa a comparar revisões do Mestre (`lastRevealedAt` monotônico) em vez do relógio do jogador, e só é marcado depois que a entrada é exibida.
- Flags de entrada e sub-itens (objetivos, traços) são validados contra os enums de cada aba, com IDs estáveis e sem duplicatas.
- Permissões de páginas com `INHERIT` passam a seguir o nível da entrada; jogadores não recebem mais prep tags, objetivos/traços ocultos ou overrides de blocos trancados na view.
- `seedDemoData({ replace: true })` cria os novos dados antes de apagar os antigos e marca a origem com a flag `demo`.
- O som de descoberta usa o contexto de áudio de interface do Foundry e respeita o volume de interface.
- Temas registrados só com `variables` herdam os tokens do `clay-ember`; variáveis fora de `--lk-*` são ignoradas e temas desconhecidos caem no padrão.
- Editores de entrada e bloco preservam campos não salvos ao adicionar/remover objetivos ou traços, e não apagam mais overrides de imagem.
- Esc agora é uma keybinding configurável que fecha o codex sem abrir o menu principal do Foundry junto, e na busca apenas limpa/fecha o campo.
- Renderizações disparadas por hooks e o badge do botão de cena são agrupados (debounce), e o conteúdo dos blocos é enriquecido relativo à página (links relativos e segredos nativos).
- Acessibilidade: itens do índice são botões reais, botões só com ícone têm `aria-label`/tooltip, foco visível e suporte a `prefers-reduced-motion`.
- Camadas (z-index) do codex e do toast derivam das variáveis CSS do Foundry, mantendo janelas e notificações por cima.
- A busca de jogadores não considera mais texto dentro de segredos nativos não revelados (section.secret).
- Uma revelação recebida durante a renderização do Codex não é mais marcada como lida sem ter sido exibida; o Codex renderiza de novo após a renderização em curso.
- ESC não fecha mais o Codex enquanto houver posicionamento de token/região ou planejamento de movimento em andamento; o núcleo cancela essas ações primeiro.
- Acessibilidade: o foco do teclado é preservado ao trocar de aba/entrada e volta à lupa ao fechar a busca; o status dos objetivos é anunciado a leitores de tela.
- Segredos nativos (Secret) podem ser revelados/ocultados pelo Mestre no Codex e no journal nativo, salvando em system.content; a remoção de segredos para jogadores usa o DOM e ignora atributos como data-class.
- Alterações de uma mesma entrada feitas pelo mesmo cliente de Mestre (revelações, segredos, objetivos, traços, edições) são serializadas e não se sobrescrevem; a revisão calculada nesse cliente não regride, e editar uma entrada não reescreve mais lastRevealedAt.
- openEntry limpa a busca ativa para sempre exibir a entrada alvo, e o foco do teclado é mantido ao alternar objetivos e traços.
- No modo overlay, ESC deixa o núcleo soltar objetos controlados no canvas antes de fechar o Codex.
- O "não lido" e o toast consideram só o que cada jogador vê: um bloco revelado apenas para outro jogador não marca a entrada nem notifica os demais.
- Jogadores e a prévia de jogador do Mestre não veem mais o botão de revelar/ocultar segredos nativos no Codex.
- No modo tela cheia, o foco vai para o Codex ao abrir, a área de trabalho coberta fica fora da navegação por teclado (inert) e o foco volta ao elemento anterior ao fechar.
- Fechar a busca pelo botão cancela uma consulta pendente, sem deixar filtro invisível ativo.
- No modo tela cheia, atalhos do canvas (Delete, desfazer, setas) não agem mais sobre tokens e objetos escondidos atrás do Codex; a área de trabalho é liberada também se uma renderização falhar.
- Salvar um editor aberto há tempo grava só os campos alterados nele, preservando revelações, segredos e objetivos mudados enquanto isso; reordenar blocos e entradas também entra na fila de escrita.
- Ao trocar de overlay para tela cheia o foco vai para o Codex, e ao fechar só volta ao elemento anterior se o foco não tiver ido para outro lugar.
- O 'não lido' passa a ser guardado por bloco: um bloco antigo liberado depois para o jogador aparece como novo, e a leitura nunca regride.
- Salvar o editor de bloco sem editar o texto (mesmo após mover o cursor ou abrir e fechar o modo código-fonte) não sobrescreve mais um segredo revelado enquanto isso, e qualquer edição real do texto é sempre salva.
- Na tela cheia, só ESC e digitação em campos chegam ao núcleo; os atalhos do Lorekeeper são executados pela própria proteção, então uma tecla compartilhada com o núcleo (ex.: Delete) nunca age no canvas, nem quando mantida pressionada após fechar o Codex.
- Em telas estreitas o Codex recolhe a coluna de arte e, abaixo de 720px, empilha o índice sobre o texto.
- Conceder acesso pela janela de permissões nativa do Foundry conta como revelação só para quem ganhou acesso: a entrada/bloco aparece como novo e notifica esses jogadores, sem marcar de novo para quem já tinha lido.
- Marcações de leitura simultâneas da mesma entrada entram em fila e não apagam mais blocos já vistos.
- Atalho padrão para abrir o Codex passa a ser Shift+L, pois Shift+C é do atalho nativo de focar o chat no v14 e impedia o Codex de abrir.
- Blocos e entradas compartilhados só com um jogador pela janela nativa de permissões não aparecem mais para ele esmaecidos e com o selo 'Trancado'.

### Security

- Notificações via socket só são aceitas quando enviadas por um Mestre e carregam apenas IDs (`entryId` e, em blocos, `blockId`); o toast não usa mais `innerHTML`.

### Removed

- Campo sem uso `isHandout` das Descobertas.

## v0.1.0 - 2026-11-28

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370)

### Added

- Codex Vivo de Campanha em tela cheia para Foundry VTT v14+, 100% agnóstico a sistema, com 5 abas estruturadas (Diário, Missões, Descobertas, Ameaças e Personagens), revelação progressiva zero-spoiler por blocos (`TypeDataModel`), modo de prévia de jogador para o Mestre, tema padrão `clay-ember` extensível e localização completa em `pt-BR` e `en`.
