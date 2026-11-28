import test from "node:test";
import assert from "node:assert/strict";
import {
  groupEntriesForIndex,
  isEntryUnread,
  matchesSearch,
  normalizeEntryFlags,
  resolveEffectiveIdentity,
  sortBlocks,
  sortEntries
} from "../scripts/data/helpers.mjs";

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

test("isEntryUnread compares lastRevealedAt against user lastRead map", () => {
  assert.equal(isEntryUnread(0, {}, "e1"), false);
  assert.equal(isEntryUnread(1000, {}, "e1"), true);
  assert.equal(isEntryUnread(1000, { e1: 900 }, "e1"), true);
  assert.equal(isEntryUnread(1000, { e1: 1000 }, "e1"), false);
  assert.equal(isEntryUnread(1000, { e1: 1200 }, "e1"), false);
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
    flags: { tags: ["caravancara"], prepTags: ["ep01"], tabData: { affiliation: "Solaris Draco" } },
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
  assert.equal(flags.tabData.priority, "main");
  assert.deepEqual(flags.tabData.objectives, []);
});

test("groupEntriesForIndex groups characters by affiliation and counts items", () => {
  const chars = [
    { id: "1", flags: { tabData: { affiliation: "Casa al-Falak" } } },
    { id: "2", flags: { tabData: { affiliation: "Casa al-Falak" } } },
    { id: "3", flags: { tabData: { affiliation: "" } } }
  ];
  const groups = groupEntriesForIndex(chars, "characters", k => k);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].label, "Casa al-Falak");
  assert.equal(groups[0].count, 2);
  assert.equal(groups[1].label, "LOREKEEPER.Groups.Unaffiliated");
  assert.equal(groups[1].count, 1);
});
