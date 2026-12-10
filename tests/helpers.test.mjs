import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceRevision,
  groupEntriesForIndex,
  indexGroupDestinations,
  indexGroupKey,
  indexGroupPatch,
  matchesSearch,
  mergeEdit,
  mergeReadMarker,
  nextRevision,
  normalizeEntryFlags,
  normalizeSubItems,
  normalizeTabData,
  planEntryOrder,
  preserveSecretStates,
  projectEntryView,
  resolveDefaultOwnership,
  resolveEffectiveIdentity,
  sanitizePlayerEnrichers,
  sortBlocks,
  sortEntries,
  stripSecretSections,
  toggleSecretSection
} from "../scripts/data/helpers.mjs";
import {
  addCategory,
  axisLabel,
  defaultCategories,
  distinctLabels,
  noCategoryLabel,
  normalizeAxis,
  normalizeCategoryList,
  removeCategory,
  renameCategory,
  resetCategoryLabel,
  validateCategoryDeletion
} from "../scripts/data/categories.mjs";
import { themeRegistry } from "../scripts/themes/registry.mjs";
import { DISCOVERY_CATEGORIES, THREAT_TYPES } from "../scripts/constants.mjs";

test("resolveEffectiveIdentity applies only revealed block overrides and flags locked future overrides", () => {
  const entry = {
    name: "A Mulher sob o Véu",
    flags: {
      subtitle: "Figura Misteriosa",
      image: "base.webp",
      status: "unknown"
    }
  };
  const blocks = [
    {
      sort: 100,
      revealed: true,
      overrides: { name: "Seraphina al-Falak", subtitle: "Estrela Maior", image: "", status: "alive" }
    },
    {
      sort: 200,
      revealed: false,
      overrides: { name: "", subtitle: "Arquiteta da Armadilha", image: "secret.webp", status: "" }
    }
  ];

  const resolved = resolveEffectiveIdentity(entry, blocks);
  assert.equal(resolved.name, "Seraphina al-Falak");
  assert.equal(resolved.subtitle, "Estrela Maior");
  assert.equal(resolved.image, "base.webp");
  assert.equal(resolved.status, "alive");
  assert.equal(resolved.hasFutureOverrides, true);
});

test("mergeReadMarker keeps the highest revision per part and converts legacy numbers", () => {
  const seen = { entry: 100, blocks: [["p1", 200]] };
  assert.deepEqual(mergeReadMarker(undefined, seen), { marker: { entry: 100, blocks: [["p1", 200]] }, changed: true });
  assert.equal(mergeReadMarker({ entry: 100, blocks: [["p1", 200]] }, seen).changed, false);

  const kept = mergeReadMarker({ entry: 150, blocks: [["p0", 50], ["p1", 300]] }, seen);
  assert.deepEqual(kept, { marker: { entry: 150, blocks: [["p0", 50], ["p1", 300]] }, changed: false });

  const legacy = mergeReadMarker(250, { entry: 100, blocks: [["p1", 200], ["p2", 300]] });
  assert.deepEqual(legacy, { marker: { entry: 250, blocks: [["p1", 250], ["p2", 300]] }, changed: true });
});

test("sortEntries honors manual sort first and hybrid journal newest-first fallback", () => {
  const journalEntries = [
    { name: "Sessão 1", sort: 0, flags: { tabData: { sessionNumber: 1 } } },
    { name: "Sessão 3", sort: 0, flags: { tabData: { sessionNumber: 3 } } },
    { name: "Fixada", sort: -100, flags: { tabData: { sessionNumber: 2 } } }
  ];
  const sorted = sortEntries(journalEntries, "journal");
  assert.deepEqual(sorted.map(e => e.name), ["Fixada", "Sessão 3", "Sessão 1"]);
});

test("sortBlocks orders ascending by sort", () => {
  const blocks = [
    { name: "B", sort: 200 },
    { name: "A", sort: 100 }
  ];
  assert.deepEqual(sortBlocks(blocks).map(b => b.name), ["A", "B"]);
});

test("matchesSearch searches metadata and stripped block HTML", () => {
  const view = {
    effectiveName: "Eira Egai",
    effectiveSubtitle: "Marcada pelo Fogo Solar",
    flags: { tags: ["caravancara"], prepTags: ["ep01"], tabData: { location: "Solaris Draco" } },
    blocks: [{ name: "Erupção", content: "<p>Uma chama dourada rompeu seus olhos.</p>" }]
  };
  assert.equal(matchesSearch(view, "dourada"), true);
  assert.equal(matchesSearch(view, "solaris"), true);
  assert.equal(matchesSearch(view, "ep01"), true);
  assert.equal(matchesSearch(view, "inexistente"), false);

  const playerView = { ...view, flags: { ...view.flags, prepTags: [] } };
  assert.equal(matchesSearch(playerView, "ep01"), false);
});

test("normalizeEntryFlags sets clean tab defaults", () => {
  const flags = normalizeEntryFlags({ tab: "quests", tags: "al-riyad, urgente, al-riyad" });
  assert.equal(flags.tab, "quests");
  assert.deepEqual(flags.tags, ["al-riyad", "urgente"]);
  // Managed categories start unassigned (filed under Uncategorized), never coerced to a stock id.
  assert.equal(flags.tabData.priority, "");
  assert.equal(indexGroupKey({ flags }, "quests"), "active:uncategorized");
  assert.equal(normalizeEntryFlags({ tab: "threats", tabData: { threatType: "bad:id" } }, "threats").tabData.threatType, "");
  assert.deepEqual(flags.tabData.objectives, []);
});

test("groupEntriesForIndex groups characters by affiliation category and counts items", () => {
  const categories = [{ id: "falak", label: "Casa al-Falak" }];
  const chars = [
    { id: "1", flags: { tabData: { affiliation: "falak" } } },
    { id: "2", flags: { tabData: { affiliation: "falak" } } },
    { id: "3", flags: { tabData: { affiliation: "" } } }
  ];
  const groups = groupEntriesForIndex(chars, "characters", k => k, { categories, noneLabel: "No affiliation" });
  assert.deepEqual(groups.map(g => [g.key, g.label, g.count, g.uncategorized]), [
    ["falak", "Casa al-Falak", 2, false],
    ["uncategorized", "No affiliation", 1, true]
  ]);
});

test("groupEntriesForIndex keeps canonical order and adds empty GM targets except closed quests", () => {
  const quests = [
    { id: "f", flags: { tabData: { questStatus: "failed" } } },
    { id: "s", flags: { tabData: { questStatus: "active", priority: "side" } } }
  ];
  assert.deepEqual(groupEntriesForIndex(quests, "quests").map(g => g.key), ["active:side", "failed"]);
  const gm = groupEntriesForIndex(quests, "quests", k => k, { includeEmpty: true });
  assert.deepEqual(gm.map(g => g.key), ["active:main", "active:side", "failed"]);
  assert.deepEqual(gm.map(g => g.closed), [false, false, true]);
  const labels = { "LOREKEEPER.QuestPriority.main": "Main" };
  assert.equal(groupEntriesForIndex([], "quests", k => labels[k] ?? k, { includeEmpty: true })[0].label, "Main");

  const threats = groupEntriesForIndex([], "threats", k => k, { includeEmpty: true });
  assert.deepEqual(threats.map(g => g.key), [...THREAT_TYPES]);
  assert.ok(threats.every(g => g.count === 0));

  // A tab without categories still offers the GM one place to create the first entry.
  assert.deepEqual(groupEntriesForIndex([], "characters", k => k, { includeEmpty: true }).map(g => g.key), ["uncategorized"]);
  assert.deepEqual(groupEntriesForIndex([], "characters"), []);
  // With categories, an empty "No category" group is not shown.
  assert.deepEqual(groupEntriesForIndex([], "journal", k => k, { includeEmpty: true, categories: [{ id: "a1", label: "Act I" }] })
    .map(g => g.key), ["a1"]);
});

test("journal and characters store category ids: legacy free text is not a category", () => {
  assert.equal(normalizeTabData("journal", { act: "Ato I — Cinzas", chapter: " Capítulo 1 " }).act, "");
  assert.equal(normalizeTabData("journal", { chapter: " Capítulo 1 " }).chapter, "Capítulo 1");
  assert.equal(normalizeTabData("characters", { affiliation: "Casa al-Falak" }).affiliation, "");
  // A chapter alone never files a journal entry: it is display only.
  assert.equal(indexGroupKey({ flags: { tabData: { act: "", chapter: "Capítulo 1" } } }, "journal", []), "uncategorized");
  assert.equal(indexGroupKey({ flags: { tabData: { act: "a1" } } }, "journal", [{ id: "a1", label: "Ato I" }]), "a1");
});

test("index groups seen by a player never reveal hidden entries or empty groups", () => {
  // The sidebar groups the already-projected list, without GM-only empty targets.
  const visible = [{ id: "v", flags: { tabData: { threatType: "creature" } } }];
  const groups = groupEntriesForIndex(visible, "threats", k => k, { includeEmpty: false });
  assert.deepEqual(groups.map(g => [g.key, g.count]), [["creature", 1]]);
});

test("indexGroupPatch files entries under any group, No category clearing the field", () => {
  assert.deepEqual(indexGroupPatch("threats", THREAT_TYPES[1]), { threatType: THREAT_TYPES[1] });
  assert.deepEqual(indexGroupPatch("discoveries", DISCOVERY_CATEGORIES[0]), { subCategory: DISCOVERY_CATEGORIES[0] });
  assert.deepEqual(indexGroupPatch("quests", "active:side"), { questStatus: "active", priority: "side" });
  assert.deepEqual(indexGroupPatch("quests", "completed"), { questStatus: "completed" });
  assert.equal(indexGroupPatch("quests", "active:ultra"), null);
  assert.equal(indexGroupPatch("threats", "dragon"), null);

  assert.deepEqual(indexGroupPatch("threats", "uncategorized"), { threatType: "" });
  assert.deepEqual(indexGroupPatch("quests", "active:uncategorized"), { questStatus: "active", priority: "" });
  assert.equal(indexGroupPatch("quests", "uncategorized"), null);
  const acts = [{ id: "a1", label: "Ato I" }];
  assert.deepEqual(indexGroupPatch("journal", "a1", acts), { act: "a1" });
  assert.deepEqual(indexGroupPatch("journal", "uncategorized", acts), { act: "" });
  assert.deepEqual(indexGroupPatch("characters", "uncategorized", []), { affiliation: "" });
  assert.equal(indexGroupPatch("characters", "gone", []), null);
});

test("indexGroupDestinations lists every category, then No category, then closed quests", () => {
  assert.deepEqual(indexGroupDestinations("quests").map(d => d.key),
    ["active:main", "active:side", "active:uncategorized", "completed", "failed"]);
  assert.deepEqual(indexGroupDestinations("characters", k => k, [{ id: "o", label: "Ordem" }], "No affiliation"), [
    { key: "o", label: "Ordem" },
    { key: "uncategorized", label: "No affiliation" }
  ]);
  assert.deepEqual(indexGroupDestinations("journal", k => k, [], "No act"), [{ key: "uncategorized", label: "No act" }]);
});

test("planEntryOrder keeps other groups and heading order when moving inside a group", () => {
  const categories = [{ id: "A", label: "A" }, { id: "B", label: "B" }];
  const list = [
    { id: "a1", flags: { tabData: { affiliation: "A" } } },
    { id: "b1", flags: { tabData: { affiliation: "B" } } },
    { id: "a2", flags: { tabData: { affiliation: "A" } } }
  ];
  const keyOf = e => indexGroupKey(e, "characters", categories);
  const order = planEntryOrder(list, "a1", { anchorId: "a2", position: "after", keyOf });
  assert.deepEqual(order, ["a2", "b1", "a1"]);
  const byId = Object.fromEntries(list.map(e => [e.id, e]));
  assert.deepEqual(groupEntriesForIndex(order.map(id => byId[id]), "characters", k => k, { categories }).map(g => g.label), ["A", "B"]);
  // Into another group: placed next to the anchor in the full list.
  assert.deepEqual(planEntryOrder(list, "b1", { anchorId: "a1", position: "before", keyOf }), ["b1", "a1", "a2"]);
});

test("planEntryOrder places by sibling ID across a filtered view and skips no-ops", () => {
  const list = ["a", "b", "c", "d"].map(id => ({ id }));
  assert.deepEqual(planEntryOrder(list, "d", { anchorId: "b", position: "before" }), ["a", "d", "b", "c"]);
  assert.deepEqual(planEntryOrder(list, "a", { anchorId: "c", position: "after" }), ["b", "c", "a", "d"]);
  assert.equal(planEntryOrder(list, "b", { anchorId: "a", position: "after" }), null);
  assert.equal(planEntryOrder(list, "b", { anchorId: "gone" }), null);
  assert.equal(planEntryOrder(list, "b", { anchorId: "b" }), null);
});

test("normalizeTabData rejects unknown enums and drops unknown keys", () => {
  const quest = normalizeTabData("quests", { priority: "bad id!", questStatus: "ultra", isHandout: true, giverName: "  Ana " });
  assert.equal(quest.priority, normalizeTabData("quests", {}).priority);
  assert.equal(quest.questStatus, "active");
  assert.equal(normalizeTabData("quests", { questStatus: "completed" }).questStatus, "completed");
  assert.equal(quest.giverName, "Ana");
  assert.equal("isHandout" in quest, false);

  const journal = normalizeTabData("journal", { sessionNumber: "-3" });
  assert.equal(journal.sessionNumber, normalizeTabData("journal", {}).sessionNumber);
});

test("normalizeEntryFlags derives status from the tab status field", () => {
  const flags = normalizeEntryFlags({ status: "alive", tabData: { threatStatus: "defeated" } }, "threats");
  assert.equal(flags.status, "defeated");
  assert.equal(normalizeEntryFlags({ status: "bogus" }, "characters").status, normalizeEntryFlags({}, "characters").status);
});

test("normalizeSubItems drops empty rows and assigns stable unique ids", () => {
  const input = [
    { id: "a", text: "Primeiro", status: "nonsense" },
    { id: "a", text: "Duplicado" },
    { text: "Sem id", revealed: false },
    { id: "b", text: "   " }
  ];
  const first = normalizeSubItems(input, "objectives");
  const second = normalizeSubItems(input, "objectives");
  assert.deepEqual(first, second);
  assert.equal(first.length, 3);
  assert.equal(new Set(first.map(o => o.id)).size, 3);
  assert.equal(first[0].status, "active");
  assert.equal(first[2].revealed, false);
});

test("nextRevision is strictly monotonic even with a skewed clock", () => {
  assert.equal(nextRevision(0, 500), 500);
  assert.equal(nextRevision(1000, 500), 1001);
  assert.equal(nextRevision(1000, 1000), 1001);
});

test("resolveDefaultOwnership follows INHERIT to the parent level", () => {
  assert.equal(resolveDefaultOwnership(-1, 2), 2);
  assert.equal(resolveDefaultOwnership(0, 2), 0);
  assert.equal(resolveDefaultOwnership(undefined, 2), 0);
});

function rawQuest() {
  return {
    id: "e1",
    name: "A Mulher sob o Véu",
    revealed: true,
    visible: true,
    flags: {
      tab: "quests",
      subtitle: "Figura Misteriosa",
      prepTags: ["vilã-secreta"],
      lastRevealedAt: 2000,
      tabData: {
        objectives: [
          { id: "o1", text: "Encontrar o selo", revealed: true },
          { id: "o2", text: "Trair o conselho", revealed: false }
        ]
      }
    },
    pages: [
      { id: "p1", name: "Visível", sort: 100, revealed: true, visible: true,
        system: { content: "<p>ok</p>", revealedAt: 2000, overrides: { name: "Seraphina" } } },
      { id: "p2", name: "Segredo", sort: 200, revealed: false, visible: false,
        system: { content: "<p>spoiler</p>", revealedAt: 0, overrides: { subtitle: "Arquiteta da Armadilha" } } }
    ]
  };
}

test("projectEntryView never exposes locked blocks, hidden objectives or prep tags to players", () => {
  const view = projectEntryView(rawQuest(), { isGM: false, readState: 0 });
  const serialized = JSON.stringify(view);
  assert.equal(serialized.includes("spoiler"), false);
  assert.equal(serialized.includes("Arquiteta"), false);
  assert.equal(serialized.includes("Trair"), false);
  assert.equal(serialized.includes("vilã-secreta"), false);
  assert.deepEqual(view.blocks.map(b => b.id), ["p1"]);
  assert.equal(view.effectiveName, "Seraphina");
  assert.equal(view.effectiveSubtitle, "Figura Misteriosa");
  assert.equal(view.hasFutureOverrides, false);
});

test("projectEntryView gives the GM every block and flags future overrides", () => {
  const view = projectEntryView(rawQuest(), { isGM: true, readState: 0 });
  assert.deepEqual(view.blocks.map(b => b.id), ["p1", "p2"]);
  assert.equal(view.effectiveSubtitle, "Figura Misteriosa");
  assert.equal(view.hasFutureOverrides, true);
  assert.deepEqual(view.flags.prepTags, ["vilã-secreta"]);
});

test("projectEntryView shows players what was shared with them alone as revealed", () => {
  const raw = rawQuest();
  raw.revealed = false;
  raw.pages[1].visible = true;
  const player = projectEntryView(raw, { isGM: false, readState: 0 });
  assert.equal(player.revealed, true);
  assert.deepEqual(player.blocks.map(b => [b.id, b.revealed]), [["p1", true], ["p2", true]]);
  const gm = projectEntryView(raw, { isGM: true, readState: 0 });
  assert.equal(gm.revealed, false);
  assert.deepEqual(gm.blocks.map(b => [b.id, b.revealed]), [["p1", true], ["p2", false]]);
});

test("projectEntryView unread and isNew compare against the read revision", () => {
  const unseen = projectEntryView(rawQuest(), { isGM: false, readState: 1500 });
  assert.equal(unseen.unread, true);
  assert.equal(unseen.blocks[0].isNew, true);

  const seen = projectEntryView(rawQuest(), { isGM: false, readState: unseen.readMarker });
  assert.equal(seen.unread, false);
  assert.equal(seen.blocks[0].isNew, false);
  assert.equal(projectEntryView(rawQuest(), { isGM: false, readState: 2000 }).unread, false);
});

test("stripSecretSections removes unrevealed native secrets, keeping revealed ones and nested markup", () => {
  const html = '<p>a</p><section class="secret" id="s1"><p>x</p><section><p>y</p></section><p>z</p></section>'
    + '<section class="secret revealed"><p>shown</p></section><section class="note"><p>b</p></section>';
  assert.equal(stripSecretSections(html),
    '<p>a</p><section class="secret revealed"><p>shown</p></section><section class="note"><p>b</p></section>');
  assert.equal(stripSecretSections('<p>a</p><section class="secret"><p>open'), "<p>a</p>");
  assert.equal(stripSecretSections("<p>plain</p>"), "<p>plain</p>");
});

test("player search never matches text inside unrevealed native secrets", () => {
  const raw = rawQuest();
  raw.pages[0].system.content = '<p>ok</p><section class="secret"><p>conspiração</p></section>';
  assert.equal(matchesSearch(projectEntryView(raw, { isGM: false }), "conspiração"), false);
  assert.equal(matchesSearch(projectEntryView(raw, { isGM: true }), "conspiração"), true);
});

test("themeRegistry keeps first registration, filters variables and protects the built-in fallback", t => {
  t.mock.method(console, "warn", () => {});
  assert.equal(themeRegistry.register({ id: "clay-ember", variables: { "--lk-accent": "red" } }), false);
  assert.equal(themeRegistry.get("clay-ember").variables, null);
  assert.equal(themeRegistry.register({ id: "test-theme", variables: { "--lk-accent": "#fff", color: "red" } }), true);
  assert.deepEqual(themeRegistry.get("test-theme").variables, { "--lk-accent": "#fff" });
  assert.equal(themeRegistry.register({ id: "test-theme" }), false);
  assert.equal(themeRegistry.get("missing").id, "clay-ember");
});

test("stripSecretSections reads the real class attribute, not data-class", () => {
  assert.equal(stripSecretSections('<section data-class="note" class="secret"><p>x</p></section><p>y</p>'), "<p>y</p>");
  assert.equal(stripSecretSections("<section class=secret><p>x</p></section><p>y</p>"), "<p>y</p>");
});

test("projectEntryView uses the injected secret stripper for player content only", () => {
  const stripSecrets = () => "<p>stripped</p>";
  assert.equal(projectEntryView(rawQuest(), { isGM: false, stripSecrets }).blocks[0].content, "<p>stripped</p>");
  assert.equal(projectEntryView(rawQuest(), { isGM: true, stripSecrets }).blocks[0].content, "<p>ok</p>");
});

test("advanceRevision never moves an entry revision backwards", () => {
  assert.equal(advanceRevision(200, 100), 200);
  assert.equal(advanceRevision(100, 101), 102);
  assert.equal(advanceRevision(100, 100), 101);
});

test("toggleSecretSection flips only the targeted secret, from the stored markup", () => {
  const html = '<section class="secret" id="secret-a"><p>a</p></section><section class="secret revealed" id="secret-b"><p>b</p></section>';
  const once = toggleSecretSection(html, "secret-a");
  assert.match(once, /<section class="secret revealed" id="secret-a">/);
  assert.match(once, /<section class="secret revealed" id="secret-b">/);
  assert.equal(toggleSecretSection(once, "secret-a"), html);
  assert.match(toggleSecretSection(html, "secret-b"), /<section class="secret" id="secret-b">/);
  assert.equal(toggleSecretSection(html, "secret-zzz"), html);
  assert.equal(toggleSecretSection('<section class="note" id="x"></section>', "x"), '<section class="note" id="x"></section>');
});

test("mergeEdit writes only fields changed since the editor opened", () => {
  const base = { name: "Old", subtitle: "S", tags: ["a"], tabData: { giverName: "G", priority: "main" } };
  const draft = { name: "New", subtitle: "S", tags: ["a"], tabData: { giverName: "G", priority: "main" } };
  const current = { name: "Old", subtitle: "Changed elsewhere", tags: ["a", "b"], tab: "quests",
    tabData: { giverName: "G2", priority: "main", questStatus: "done" } };
  assert.deepEqual(mergeEdit(base, draft, current), {
    name: "New", subtitle: "Changed elsewhere", tags: ["a", "b"], tab: "quests",
    tabData: { giverName: "G2", priority: "main", questStatus: "done" }
  });
  assert.deepEqual(mergeEdit(undefined, draft, current), draft);
});

test("mergeEdit merges keyed sub-items per item and field", () => {
  const base = [
    { id: "a", text: "A", status: "active", revealed: false },
    { id: "b", text: "B", status: "active", revealed: true },
    { id: "c", text: "C", status: "active", revealed: true }
  ];
  const draft = [
    { id: "a", text: "A edited", status: "active", revealed: false },
    { id: "c", text: "C", status: "active", revealed: true },
    { id: "n", text: "New", status: "active", revealed: true }
  ];
  const current = [
    { id: "a", text: "A", status: "completed", revealed: true },
    { id: "b", text: "B", status: "active", revealed: true },
    { id: "x", text: "Added elsewhere", status: "active", revealed: true }
  ];
  assert.deepEqual(mergeEdit(base, draft, current), [
    { id: "a", text: "A edited", status: "completed", revealed: true },
    { id: "n", text: "New", status: "active", revealed: true },
    { id: "x", text: "Added elsewhere", status: "active", revealed: true }
  ]);
});

test("projectEntryView derives unread from the entry reveal and the blocks the viewer sees", () => {
  const raw = {
    id: "e1", name: "Entry", revealed: true, visible: true,
    flags: { tab: "characters", lastRevealedAt: 300, entryRevealedAt: 100 },
    pages: [
      { id: "p1", name: "Seen", revealed: true, visible: true, system: { revealedAt: 200 } },
      { id: "p2", name: "Someone else's", revealed: true, visible: false, system: { revealedAt: 300 } }
    ]
  };
  const read = { entry: 100, blocks: [["p1", 200]] };
  const player = projectEntryView(raw, { isGM: false, readState: read });
  assert.equal(player.revision, 200);
  assert.equal(player.unread, false);
  assert.deepEqual(player.readMarker, read);
  assert.equal(projectEntryView(raw, { isGM: false, readState: { entry: 100, blocks: [["p1", 150]] } }).unread, true);
  assert.equal(projectEntryView(raw, { isGM: true, readState: read }).unread, true);

  const legacy = projectEntryView({ ...raw, flags: { tab: "characters", lastRevealedAt: 300 }, pages: [] },
    { isGM: false, readState: 250 });
  assert.equal(legacy.unread, true);
});

test("projectEntryView flags an older block granted after the entry was read", () => {
  const raw = {
    id: "e1", name: "Entry", revealed: true, visible: true,
    flags: { tab: "characters", entryRevealedAt: 100 },
    pages: [
      { id: "p1", name: "Read", sort: 1, revealed: true, visible: true, system: { revealedAt: 300 } },
      { id: "p2", name: "Granted later", sort: 2, revealed: true, visible: true, system: { revealedAt: 200 } }
    ]
  };
  const view = projectEntryView(raw, { isGM: false, readState: { entry: 100, blocks: [["p1", 300]] } });
  assert.equal(view.unread, true);
  assert.deepEqual(view.blocks.map(b => [b.id, b.isNew]), [["p1", false], ["p2", true]]);
});

test("projectEntryView shows a per-user grant as new only to the granted user", () => {
  const raw = {
    id: "e1", name: "Entry", revealed: true, visible: true,
    flags: { tab: "characters", entryRevealedAt: 100 },
    grants: { b: 500 },
    pages: [
      { id: "p1", name: "Shared", sort: 1, revealed: false, visible: true, system: { revealedAt: 200 }, grants: { b: 400 } }
    ]
  };
  const readState = { entry: 100, blocks: [["p1", 200]] };
  const reader = projectEntryView(raw, { isGM: false, userId: "a", readState });
  assert.equal(reader.unread, false);
  assert.equal(reader.blocks[0].isNew, false);

  const granted = projectEntryView(raw, { isGM: false, userId: "b", readState });
  assert.equal(granted.unread, true);
  assert.equal(granted.blocks[0].isNew, true);
  assert.deepEqual(granted.readMarker, { entry: 500, blocks: [["p1", 400]] });
  const read = projectEntryView(raw, { isGM: false, userId: "b", readState: granted.readMarker });
  assert.equal(read.unread, false);
});

const stock = { "LOREKEEPER.ThreatType.creature": "Creature", "LOREKEEPER.ThreatType.faction": "Faction" };
const loc = k => stock[k] ?? k;

test("category mutators refuse blank, duplicate (case-insensitive) and reserved names or ids", () => {
  const list = defaultCategories("threats");
  assert.equal(addCategory("threats", list, { id: "x1", label: "  " }, loc).error, "invalidName");
  assert.equal(addCategory("threats", list, { id: "x1", label: "creature" }, loc).error, "duplicate");
  assert.equal(addCategory("threats", list, { id: "uncategorized", label: "Cult" }, loc).error, "invalidId");
  assert.equal(addCategory("threats", list, { id: "creature", label: "Cult" }, loc).error, "invalidId");
  const { list: next } = addCategory("threats", list, { id: "x1", label: " Cult " }, loc);
  assert.deepEqual(next.at(-1), { id: "x1", label: "Cult" });
  assert.equal(renameCategory("threats", next, "x1", "FACTION", loc).error, "duplicate");
});

test("renaming a built-in back to its stock name stores null; reset refuses a taken stock name", () => {
  const list = defaultCategories("threats");
  const renamed = renameCategory("threats", list, "creature", "Beast", loc).list;
  assert.equal(renamed.find(c => c.id === "creature").label, "Beast");
  assert.equal(renameCategory("threats", renamed, "creature", "Creature", loc).list.find(c => c.id === "creature").label, null);
  const taken = addCategory("threats", renamed, { id: "c2", label: "Creature" }, loc).list;
  assert.equal(resetCategoryLabel("threats", taken, "creature", loc).error, "duplicate");
});

test("the last category can be deleted; an in-use delete needs a live target or none", () => {
  assert.deepEqual(removeCategory([{ id: "solo", label: "Solo" }], "solo").list, []);
  const list = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
  assert.equal(validateCategoryDeletion(list, "a", null, false), null);
  assert.equal(validateCategoryDeletion(list, "a", null, true), "missing");
  assert.equal(validateCategoryDeletion(list, "a", "a", true), "sameTarget");
  assert.equal(validateCategoryDeletion(list, "a", "gone", true), "missing");
  assert.equal(validateCategoryDeletion(list, "a", "b", true), null);
  assert.equal(validateCategoryDeletion([{ id: "a", label: "A" }], "a", "", true), null);
});

test("normalizeCategoryList drops malformed, duplicate and unnamed records; a stored empty list stays empty", () => {
  const list = normalizeCategoryList("threats", [
    { id: "creature", label: "" }, { id: "creature", label: "Dup" }, { id: "bad id!", label: "X" },
    { id: "k1", label: "" }, { id: "k2", label: " Cult " }
  ]);
  assert.deepEqual(list, [{ id: "creature", label: null }, { id: "k2", label: "Cult" }]);
  assert.deepEqual(normalizeCategoryList("threats", []), []);
  assert.deepEqual(normalizeCategoryList("threats", undefined), defaultCategories("threats"));
  assert.deepEqual(normalizeCategoryList("journal", undefined), []);
});

test("the axis name is optional and names the No category group", () => {
  const loc2 = k => ({ "LOREKEEPER.Index.GroupName.journal": "Act", "LOREKEEPER.Index.NoCategory.journal": "No act" }[k] ?? k);
  const fmt = (k, d) => (k === "LOREKEEPER.Index.NoAxis" ? `No ${d.axis}` : k);
  assert.equal(normalizeAxis("  Story   arc "), "Story arc");
  assert.equal(normalizeAxis("   "), null);
  assert.equal(normalizeAxis(42), null);
  assert.equal(axisLabel("journal", null, loc2), "Act");
  assert.equal(axisLabel("journal", "Arc", loc2), "Arc");
  assert.equal(noCategoryLabel("journal", null, loc2, fmt), "No act");
  assert.equal(noCategoryLabel("journal", "Arc", loc2, fmt), "No Arc");
});

test("custom categories set index order; unknown ids keep their value and file under Uncategorized", () => {
  const categories = [{ id: "k2", label: "Cult" }, { id: "creature", label: null }];
  const kept = normalizeTabData("threats", { threatType: "gone1" });
  assert.equal(kept.threatType, "gone1");
  const entries = [
    { id: "a", flags: { tabData: { threatType: "creature" } } },
    { id: "b", flags: { tabData: kept } }
  ];
  const gm = groupEntriesForIndex(entries, "threats", loc, { includeEmpty: true, categories, noneLabel: "No threat type" });
  assert.deepEqual(gm.map(g => [g.key, g.label, g.count]), [["k2", "Cult", 0], ["creature", "Creature", 1], ["uncategorized", "No threat type", 1]]);
  assert.equal(gm.at(-1).uncategorized, true);
  // Players never see empty categories.
  assert.deepEqual(groupEntriesForIndex(entries.slice(0, 1), "threats", loc, { categories }).map(g => g.key), ["creature"]);
  assert.deepEqual(indexGroupDestinations("threats", loc, categories).map(d => d.key), ["k2", "creature", "uncategorized"]);
  assert.equal(indexGroupPatch("threats", "faction", categories), null);
  assert.deepEqual(indexGroupPatch("threats", "k2", categories), { threatType: "k2" });
});

test("custom quest priorities group active quests and patch status back to active", () => {
  const categories = [{ id: "urgent", label: "Urgent" }];
  const entry = { id: "q", flags: { tabData: { priority: "urgent", questStatus: "completed" } } };
  assert.equal(indexGroupKey(entry, "quests", categories), "completed");
  assert.equal(indexGroupKey({ flags: { tabData: { priority: "urgent" } } }, "quests", categories), "active:urgent");
  assert.deepEqual(indexGroupPatch("quests", "active:urgent", categories), { questStatus: "active", priority: "urgent" });
  assert.equal(groupEntriesForIndex([], "quests", k => k, { includeEmpty: true, categories })[0].label, "Urgent");
});

test("matchesSearch also matches extra terms such as the category label", () => {
  const view = { effectiveName: "Ghoul", flags: { tabData: {} }, blocks: [] };
  assert.equal(matchesSearch(view, "cult"), false);
  assert.equal(matchesSearch(view, "cult", { extra: ["Cult of Ash"] }), true);
});

test("category names cannot take a reserved name such as the No category heading", () => {
  const list = defaultCategories("threats");
  const reserved = ["No threat type"];
  assert.equal(addCategory("threats", list, { id: "x", label: " no threat TYPE " }, loc, reserved).error, "duplicate");
  assert.equal(renameCategory("threats", list, list[0].id, "NO THREAT TYPE", loc, reserved).error, "duplicate");
  assert.ok(addCategory("threats", list, { id: "x", label: "Uncategorized" }, loc, reserved).list);
});

test("distinctLabels numbers names that still collide in a chooser", () => {
  const out = distinctLabels([{ id: "a", label: "Creature" }, { id: "b", label: "Beast" }, { id: "c", label: "creature" }]);
  assert.deepEqual(out.map(o => o.label), ["Creature", "Beast", "creature (2)"]);
  assert.equal(out[2].id, "c");
});

test("distinctLabels never lands a suffix on another real name", () => {
  const out = distinctLabels([{ label: "Criatura" }, { label: "Criatura (2)" }, { label: "criatura" }]);
  assert.deepEqual(out.map(o => o.label), ["Criatura", "Criatura (2)", "criatura (3)"]);
});

test("non-string category values are malformed, never a live id", () => {
  assert.equal(normalizeTabData("threats", { threatType: ["creature"] }).threatType, "");
  assert.equal(normalizeTabData("threats", { threatType: " creature " }).threatType, "creature");
  assert.equal(indexGroupKey({ flags: { tabData: { threatType: ["creature"] } } }, "threats"), indexGroupKey({ flags: { tabData: {} } }, "threats"));
});

test("sanitizePlayerEnrichers blocks locked embeds, strips embed secrets, and masks locked UUID links", () => {
  const targets = {
    "JournalEntryPage.locked": { visible: false },
    "JournalEntryPage.open": { visible: true },
    "JournalEntry.masked": { visible: true, label: "The Stranger" },
    "JournalEntry.secret": { visible: false }
  };
  const resolve = uuid => targets[uuid] ?? null;

  const html = [
    "@Embed[JournalEntryPage.locked caption=false]",
    "@Embed[JournalEntryPage.open inline secrets=true]",
    "@UUID[JournalEntry.secret]",
    "@UUID[JournalEntry.secret]{rumored figure}",
    "@UUID[JournalEntry.masked]"
  ].join(" | ");

  const out = sanitizePlayerEnrichers(html, resolve, { lockedLabel: "Locked" });
  assert.equal(out.includes("JournalEntryPage.locked"), false);
  assert.equal(out.includes("@Embed[JournalEntryPage.open inline]"), true);
  assert.equal(out.includes("secrets"), false);
  assert.equal(out.includes("JournalEntry.secret"), false);
  assert.equal(out.includes("Locked"), true);
  assert.equal(out.includes("rumored figure"), true);
  assert.equal(out.includes("@UUID[JournalEntry.masked]{The Stranger}"), true);
});

test("preserveSecretStates keeps concurrent secret visibility toggles when saving a stale draft", () => {
  const base = '<p>Intro</p><section class="secret revealed" id="s1"><p>Clue</p></section>';
  const current = '<p>Intro</p><section class="secret" id="s1"><p>Clue</p></section>';
  const draft = '<p>Edited intro</p><section class="secret revealed" id="s1"><p>Clue</p></section>';

  const merged = preserveSecretStates(draft, base, current);
  assert.equal(merged, '<p>Edited intro</p><section class="secret" id="s1"><p>Clue</p></section>');
  // Unchanged current preserves the draft as-is.
  assert.equal(preserveSecretStates(draft, base, base), draft);
});

test("player search does not match masked base name while GM search still does", () => {
  const raw = {
    id: "e1",
    name: "Count Vlad (Vampire)",
    revealed: true,
    visible: true,
    flags: { tab: "characters" },
    pages: [{ id: "b1", name: "Intro", sort: 100, revealed: true, visible: true, system: { overrides: { name: "Lord Alucard" } } }]
  };
  const playerView = projectEntryView(raw, { isGM: false });
  const gmView = projectEntryView(raw, { isGM: true });

  assert.equal(matchesSearch(playerView, "vampire"), false);
  assert.equal(matchesSearch(playerView, "alucard"), true);
  assert.equal(matchesSearch(gmView, "vampire"), true);
});

test("projectEntryView exposes sharedWith only to the GM on hidden entries and blocks", () => {
  const raw = {
    id: "e1",
    name: "Secret Plan",
    revealed: false,
    visible: true,
    sharedWith: ["Alice"],
    flags: { tab: "journal" },
    pages: [{ id: "b1", name: "Note", sort: 100, revealed: false, visible: true, sharedWith: ["Alice"], system: {} }]
  };
  const gmView = projectEntryView(raw, { isGM: true });
  const playerView = projectEntryView(raw, { isGM: false });

  assert.deepEqual(gmView.sharedWith, ["Alice"]);
  assert.deepEqual(gmView.blocks[0].sharedWith, ["Alice"]);
  assert.deepEqual(playerView.sharedWith, []);
  assert.deepEqual(playerView.blocks[0].sharedWith, []);
});

test("indexGroupKey groups quests by effectiveStatus when overridden by a revealed block", () => {
  const raw = {
    id: "q1",
    name: "Find the Relic",
    revealed: true,
    visible: true,
    flags: { tab: "quests", tabData: { priority: "main", questStatus: "active" } },
    pages: [{ id: "b1", name: "Ending", sort: 100, revealed: true, visible: true, system: { overrides: { status: "completed" } } }]
  };
  const view = projectEntryView(raw, { isGM: false });
  assert.equal(view.effectiveStatus, "completed");
  assert.equal(indexGroupKey(view, "quests"), "completed");
});
