import { BLOCK_PAGE_TYPE, MODULE_ID } from "../constants.mjs";
import { categoryLabel, MANAGED_CATEGORY_FIELDS } from "./categories.mjs";
import { normalizeEntryFlags } from "./helpers.mjs";
import { createCategory, ensureFolders, getCategories, isCodexJournal, withManagedTabLocks } from "./repository.mjs";
import { localize } from "../i18n.mjs";

/** Legacy marker: demo entries created before the `demo` provenance flag used this prep tag. */
const LEGACY_DEMO_TAG = "lk-demo-seed";
let seedingInProgress = false;


const LONG_PARAGRAPHS = [
  "<p>As muralhas de arenito avermelhado ainda guardavam o calor do dia quando a caravana atravessou o arco sul. Lanternas de óleo balançavam sob o vento seco, lançando sombras compridas sobre mercadores apressados e guardas de semblante fechado.</p><p>Entre os sussurros no pátio da estalagem, um detalhe se repetia em quase todas as mesas: os poços da cidade alta haviam secado na mesma noite em que o cometa rubro riscou o horizonte.</p>",
  "<p>No salão subterrâneo sob a torre do relógio, os registros antigos confirmaram o que o grupo suspeitava. Nomes haviam sido raspados das tábuas de argila há décadas, substituídos por selos de uma ordem que ninguém ousava pronunciar em voz alta.</p><p>Ao tocar o medalhão de bronze encontrado na cripta, as inscrições gravadas na pedra polida reagiram com um brilho fraco, revelando um mapa parcial das rotas perdidas sob o cânion.</p>",
  "<p>A negociação no terraço terminou antes do amanhecer. Embora o conselho tenha prometido salvo-conduto e suprimentos, ficou claro que pelo menos dois emissários trabalham sob ordens paralelas e monitoram cada movimento do grupo.</p>",
  "<p>Na travessia da garganta de basalto, o silêncio foi interrompido pelo som metálico de sinos distantes. Marcas recentes de carroças pesadas seguiam para o norte, desviando da estrada imperial rumo às ruínas da antiga fundição.</p><p>O guia reconheceu o padrão das ferraduras e alertou que não havia tempo para montar acampamento antes da tempestade de areia.</p>",
  "<p>Com o amanhecer cinzento, a névoa revelou o acampamento abandonado às pressas. Fogueiras ainda mornas, mapas rasgados e uma caixa lacrada com cera negra indicavam que o alvo havia partido poucas horas antes.</p>",
  "<p>De volta ao refúgio, os fragmentos reunidos finalmente formaram uma cronologia coerente. O próximo passo exige decidir se o grupo confronta o arquivista diretamente ou intercepta o carregamento no porto antes da lua nova.</p>"
];

function buildDemoPlan() {
  const plan = [];

  // 42 Journal entries across 7 Acts (6 entries each — guarantees vertical scroll in left index)
  const acts = [
    "Ato I — Cinzas do Deserto",
    "Ato II — O Véu de Al-Riyad",
    "Ato III — Ecos da Tempestade",
    "Ato IV — Sob o Arco de Basalto",
    "Ato V — A Marcha das Três Luas",
    "Ato VI — O Arquivo Submerso",
    "Ato VII — Alvorada de Cinza"
  ];
  const totalJournal = acts.length * 6;
  for (let i = 1; i <= totalJournal; i++) {
    const act = acts[Math.floor((i - 1) / 6)];
    const isFeatured = i === totalJournal;
    plan.push({
      tab: "journal",
      categoryName: act,
      revealed: i !== totalJournal - 1,
      sort: (totalJournal + 1 - i) * 100,
      data: {
        name: `Sessão ${String(i).padStart(2, "0")} — Crônica de Miraya`,
        subtitle: isFeatured ? "O Conclave sob a Pedra Polida" : `Capítulo ${Math.ceil(i / 2)}`,
        firstImpression: isFeatured
          ? "O cheiro de incenso queimado e ferro frio paira no salão circular enquanto os selos antigos finalmente cedem."
          : "Registros da jornada do grupo pelas rotas do deserto e pelas intrigas da capital.",
        encounterNote: `Registrado no ${act} — Marco ${i}.`,
        tags: ["cronica", `ato-${Math.floor((i - 1) / 6) + 1}`],
        tabData: {
          chapter: `Capítulo ${Math.ceil(i / 2)}`,
          sessionNumber: i,
          inGameDate: `Dia ${i * 2} da Lua Rubra`
        }
      },
      blocks: isFeatured
        ? LONG_PARAGRAPHS.map((content, idx) => ({
            name: `Cena ${idx + 1} — ${["Chegada ao Arco Sul", "As Tábuas Raspadas", "Pacto no Terraço", "Sinos na Garganta", "Acampamento Abandonado", "Segredo do Arquivista"][idx]}`,
            inGameDate: `Dia 84 — Parte ${idx + 1}`,
            content,
            revealed: idx < 5
          }))
        : [
            {
              name: "Resumo da Sessão",
              inGameDate: `Dia ${i * 2}`,
              content: LONG_PARAGRAPHS[i % LONG_PARAGRAPHS.length],
              revealed: true
            }
          ]
    });
  }

  // 14 Quests (Main, Side, Completed, Failed)
  for (let i = 1; i <= 14; i++) {
    const questStatus = i <= 8 ? "active" : i <= 12 ? "completed" : "failed";
    const priority = i <= 4 ? "main" : "side";
    plan.push({
      tab: "quests",
      revealed: i !== 13,
      sort: i * 100,
      data: {
        name: `Missão ${String(i).padStart(2, "0")} — ${i === 1 ? "Os Poços Secos de Miraya" : "Contrato da Caravana"}`,
        subtitle: priority === "main" ? "Trama Principal" : "Investigação Local",
        firstImpression: "Um pedido urgente selado em cera vermelha chegou antes do amanhecer.",
        encounterNote: "Recebida no pátio do Caravançará das Três Luas.",
        image: i === 1 ? "icons/svg/book.svg" : "",
        imageMode: "banner",
        status: questStatus,
        tags: ["missao", priority],
        tabData: {
          priority,
          questStatus,
          giverName: i % 2 === 0 ? "Magistrado Halim" : "Capitã Soreya",
          objectives: [
            { id: `obj-${i}-1`, text: "Investigar os registros no arquivo subterrâneo.", status: "completed", revealed: true },
            { id: `obj-${i}-2`, text: "Interrogar o mercador de especiarias no porto.", status: "active", revealed: true },
            { id: `obj-${i}-3`, text: "Descobrir quem financiou o bloqueio da estrada.", status: "active", revealed: false }
          ]
        }
      },
      blocks: i === 1
        ? LONG_PARAGRAPHS.slice(0, 5).map((content, idx) => ({
            name: `Etapa ${idx + 1}`,
            inGameDate: `Dia ${10 + idx}`,
            content,
            revealed: idx < 4
          }))
        : [{ name: "Pistas Iniciais", inGameDate: "", content: LONG_PARAGRAPHS[0], revealed: true }]
    });
  }

  // 14 Characters across 4 affiliations (tests sidebar scroll + art pillar)
  const affiliations = [
    "Casa al-Falak",
    "Ordem do Relógio",
    "Caravana de Miraya",
    "Mercadores do Porto"
  ];
  for (let i = 1; i <= 14; i++) {
    const affiliation = affiliations[(i - 1) % affiliations.length];
    plan.push({
      tab: "characters",
      categoryName: affiliation,
      revealed: i !== 14,
      sort: i * 100,
      data: {
        name: `Personagem ${String(i).padStart(2, "0")} — ${["Seraphina", "Kaelen", "Tariq", "Lyla", "Darian", "Nadia", "Orin", "Vesper", "Samira", "Bram", "Yara", "Cyrus", "Mirela", "Gideon"][i - 1]}`,
        subtitle: "Figura Influente de Miraya",
        firstImpression: "Olhar atento, postura serena e um broche gasto que denuncia anos de viagem.",
        encounterNote: `Conhecido junto à ${affiliation}.`,
        image: "icons/svg/mystery-man.svg",
        imageMode: "portrait",
        status: i === 12 ? "missing" : "alive",
        tags: ["npc", affiliation.toLowerCase()],
        tabData: {
          disposition: i % 3 === 0 ? "ally" : i % 3 === 1 ? "wary" : "neutral",
          location: "Cidade Alta de Miraya"
        }
      },
      blocks: i === 1
        ? LONG_PARAGRAPHS.slice(0, 5).map((content, idx) => ({
            name: `Encontro ${idx + 1}`,
            inGameDate: `Capítulo ${idx + 1}`,
            content,
            revealed: idx < 4
          }))
        : [{ name: "Primeiras Impressões", inGameDate: "", content: LONG_PARAGRAPHS[i % LONG_PARAGRAPHS.length], revealed: true }]
    });
  }

  // 16 Discoveries across all 5 categories (scroll in index + 5 long blocks on top entry)
  const discCats = ["places", "factions", "lore", "relics", "documents"];
  for (let i = 1; i <= 16; i++) {
    plan.push({
      tab: "discoveries",
      revealed: i !== 16,
      sort: i * 100,
      data: {
        name: `Descoberta ${String(i).padStart(2, "0")} — ${i === 1 ? "Relíquia de Basalto Polido" : "Vestígio de Miraya"}`,
        subtitle: "Vestígio Antigo",
        firstImpression: "Superfície fria e polida com entalhes geométricos quase apagados pelo tempo.",
        encounterNote: "Catalogada nos arquivos subterrâneos de Miraya.",
        image: "icons/svg/aura.svg",
        imageMode: "medallion",
        tags: ["descoberta", discCats[(i - 1) % discCats.length]],
        tabData: { subCategory: discCats[(i - 1) % discCats.length] }
      },
      blocks: i === 1
        ? LONG_PARAGRAPHS.slice(0, 5).map((content, idx) => ({
            name: `Análise ${idx + 1}`,
            inGameDate: `Estudo ${idx + 1}`,
            content,
            revealed: idx < 4
          }))
        : [{ name: "Estudo Inicial", inGameDate: "", content: LONG_PARAGRAPHS[i % LONG_PARAGRAPHS.length], revealed: true }]
    });
  }

  // 14 Threats across all 4 types (scroll in index + 5 long blocks on top entry)
  const threatTypes = ["antagonist", "creature", "faction", "phenomenon"];
  for (let i = 1; i <= 14; i++) {
    plan.push({
      tab: "threats",
      revealed: i !== 14,
      sort: i * 100,
      data: {
        name: `Ameaça ${String(i).padStart(2, "0")} — ${i === 1 ? "Sombra da Fundição" : "Perigo das Rotas do Norte"}`,
        subtitle: "Perigo nas Rotas do Norte",
        firstImpression: "Um zumbido grave precede sua chegada, extinguindo chamas próximas.",
        encounterNote: "Avistada pela primeira vez na Garganta de Basalto.",
        image: "icons/svg/skull.svg",
        imageMode: "portrait",
        status: i <= 10 ? "active" : "defeated",
        tags: ["ameaca", threatTypes[(i - 1) % threatTypes.length]],
        tabData: {
          threatType: threatTypes[(i - 1) % threatTypes.length],
          threatStatus: i <= 10 ? "active" : "defeated",
          traits: [
            { id: `tr-${i}-1`, label: "Fraqueza", text: "Sensível a luz solar direta.", revealed: true },
            { id: `tr-${i}-2`, label: "Padrão", text: "Ataca sempre após o toque dos sinos.", revealed: true },
            { id: `tr-${i}-3`, label: "Segredo", text: "Controlada pelo selo do arquivista.", revealed: false }
          ]
        }
      },
      blocks: i === 1
        ? LONG_PARAGRAPHS.slice(0, 5).map((content, idx) => ({
            name: `Relato ${idx + 1}`,
            inGameDate: `Ocorrência ${idx + 1}`,
            content,
            revealed: idx < 4
          }))
        : [{ name: "Relatos de Sobreviventes", inGameDate: "", content: LONG_PARAGRAPHS[i % LONG_PARAGRAPHS.length], revealed: true }]
    });
  }

  return plan;
}

function isDemoDoc(doc) {
  const flags = doc.flags?.[MODULE_ID] ?? {};
  return flags.demo === true || (flags.prepTags ?? []).includes(LEGACY_DEMO_TAG);
}

function getDemoDocs() {
  return game.journal.filter(doc => isCodexJournal(doc) && isDemoDoc(doc));
}

/**
 * Category id of each named plan category, reusing a live one with the same name and
 * creating the rest. A name that cannot be created leaves its entries without a category.
 * Runs under the tab locks.
 * @param {Array<{ tab: string, categoryName?: string }>} plan
 * @returns {Promise<Map<string, string>>}  `${tab}:${name}` → id ("" when unavailable).
 */
async function resolveDemoCategories(plan) {
  const ids = new Map();
  for (const { tab, categoryName } of plan) {
    const key = `${tab}:${categoryName}`;
    if (!categoryName || ids.has(key)) continue;
    const list = getCategories(tab);
    const same = name => name?.toLocaleLowerCase() === categoryName.toLocaleLowerCase();
    const existing = list.find(c => same(categoryLabel(tab, c.id, list, localize)));
    ids.set(key, existing?.id ?? (await createCategory(tab, categoryName)).category?.id ?? "");
  }
  return ids;
}

/**
 * Populate the current world with rich Lorekeeper entries for vertical scroll & layout testing (GM only).
 * Batch-creates all entries + embedded pages in a single DB operation and guards against duplicates.
 * @param {{ replace?: boolean }} [opts]
 */
export async function seedDemoData({ replace = false } = {}) {
  if (!game.user?.isGM) return 0;
  if (seedingInProgress) return 0;

  seedingInProgress = true;
  try {
    const existing = getDemoDocs();
    if (existing.length > 0 && !replace) {
      console.warn(`${MODULE_ID} | Demo data already exists (${existing.length} entries). Call seedDemoData({ replace: true }) or clearDemoData().`);
      return 0;
    }

    const { tabs } = await ensureFolders();
    const now = Date.now();
    const own = CONST.DOCUMENT_OWNERSHIP_LEVELS;

    // Categories resolve and the batch lands under the tab locks, so a delete cannot interleave.
    const plan = buildDemoPlan();
    const created = await withManagedTabLocks(async () => {
      const named = await resolveDemoCategories(plan);
      return JournalEntry.createDocuments(plan.map(item => {
        const flags = normalizeEntryFlags({ ...item.data, tab: item.tab }, item.tab);
        // Journal and Characters name their categories; the rest use stock ids the GM may have deleted.
        const field = MANAGED_CATEGORY_FIELDS[item.tab];
        if (item.categoryName) flags.tabData[field] = named.get(`${item.tab}:${item.categoryName}`);
        else if (!getCategories(item.tab).some(c => c.id === flags.tabData[field])) flags.tabData[field] = "";
        if (item.revealed) flags.lastRevealedAt = now;
        flags.demo = true;

        return {
          name: item.data.name,
          folder: tabs[item.tab]?.id ?? null,
          sort: item.sort,
          ownership: { default: item.revealed ? own.OBSERVER : own.NONE },
          flags: { [MODULE_ID]: flags },
          pages: item.blocks.map((blk, idx) => ({
            name: blk.name,
            type: BLOCK_PAGE_TYPE,
            sort: (idx + 1) * 100,
            ownership: { default: blk.revealed ? own.OBSERVER : own.NONE },
            system: {
              content: blk.content,
              inGameDate: blk.inGameDate ?? "",
              revealedAt: blk.revealed ? now : null,
              overrides: { name: "", subtitle: "", image: "", status: "" }
            }
          }))
        };
      }));
    });

    // Created before deleting so a failed replace never leaves the world without demo data.
    if (existing.length) await JournalEntry.deleteDocuments(existing.map(d => d.id));
    console.info(`${MODULE_ID} | Seeded ${created.length} demo entries.`);
    return created.length;
  } finally {
    seedingInProgress = false;
  }
}

/**
 * Remove all entries previously created by `seedDemoData()` in a single batch operation (GM only).
 */
export async function clearDemoData() {
  if (!game.user?.isGM) return 0;
  const targets = getDemoDocs();
  if (!targets.length) return 0;
  await JournalEntry.deleteDocuments(targets.map(d => d.id));
  console.info(`${MODULE_ID} | Removed ${targets.length} demo entries.`);
  return targets.length;
}
