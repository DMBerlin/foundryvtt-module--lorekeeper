import {
  BLOCK_PAGE_TYPE,
  MODULE_ID,
  OBJECTIVE_STATUSES,
  ROOT_FOLDER_NAME,
  TABS
} from "../constants.mjs";
import {
  isEntryUnread,
  matchesSearch,
  normalizeEntryFlags,
  resolveEffectiveIdentity,
  sortBlocks,
  sortEntries
} from "./helpers.mjs";
import { emitRevealNotification } from "../socket.mjs";
import { localize } from "../i18n.mjs";

const OWNERSHIP = () => globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS ?? { NONE: 0, OBSERVER: 2 };

function isRevealedOwnership(doc) {
  return Number(doc?.ownership?.default ?? 0) >= OWNERSHIP().OBSERVER;
}

/**
 * Ensure the managed Lorekeeper root folder and 5 tab subfolders exist (GM only).
 * @returns {Promise<{ root: Folder|null, tabs: Record<string, Folder> }>}
 */
export async function ensureFolders() {
  const result = { root: null, tabs: {} };
  if (!game.user?.isGM) return result;

  let root = game.folders.find(
    f => f.type === "JournalEntry" && f.flags?.[MODULE_ID]?.isRootFolder
  );
  if (!root) {
    root = await Folder.create({
      name: ROOT_FOLDER_NAME,
      type: "JournalEntry",
      color: "#58231a",
      flags: { [MODULE_ID]: { isRootFolder: true } }
    });
  }
  result.root = root;

  for (const tab of TABS) {
    let sub = game.folders.find(
      f => f.type === "JournalEntry" && f.flags?.[MODULE_ID]?.tabFolder === tab
    );
    if (!sub) {
      sub = await Folder.create({
        name: localize(`LOREKEEPER.Tabs.${tab}`),
        type: "JournalEntry",
        folder: root.id,
        color: "#3a1b14",
        flags: { [MODULE_ID]: { tabFolder: tab } }
      });
    }
    result.tabs[tab] = sub;
  }

  return result;
}

/**
 * Return the managed root Folder ID if it exists.
 * @returns {string|null}
 */
export function getRootFolderId() {
  const root = game.folders?.find(
    f => f.type === "JournalEntry" && f.flags?.[MODULE_ID]?.isRootFolder
  );
  return root?.id ?? null;
}

/**
 * Check if a JournalEntry belongs to Lorekeeper.
 * @param {JournalEntry} doc
 * @returns {boolean}
 */
export function isCodexJournal(doc) {
  return Boolean(doc?.flags?.[MODULE_ID]?.isCodexEntry);
}

/**
 * Convert a JournalEntryPage (`lorekeeper.block`) into a plain view model.
 * @param {JournalEntryPage} page
 * @param {number} userLastReadAt
 */
function toBlockView(page, userLastReadAt) {
  const sys = page.system ?? {};
  const revealed = isRevealedOwnership(page);
  const revealedAt = Number(sys.revealedAt ?? 0) || 0;
  return {
    id: page.id,
    name: page.name,
    sort: Number(page.sort ?? 0),
    revealed,
    isNew: revealed && revealedAt > userLastReadAt,
    inGameDate: String(sys.inGameDate ?? ""),
    revealedAt,
    content: String(sys.content ?? ""),
    overrides: {
      name: String(sys.overrides?.name ?? ""),
      subtitle: String(sys.overrides?.subtitle ?? ""),
      image: String(sys.overrides?.image ?? ""),
      status: String(sys.overrides?.status ?? "")
    }
  };
}

/**
 * Convert a Lorekeeper JournalEntry into an enriched view model.
 * @param {JournalEntry} doc
 * @param {{ isGM: boolean, userLastRead: Record<string, number> }} ctx
 */
export function toEntryView(doc, { isGM, userLastRead }) {
  const rawFlags = doc.flags?.[MODULE_ID] ?? {};
  const flags = normalizeEntryFlags(rawFlags, rawFlags.tab);
  const revealed = isRevealedOwnership(doc);
  const readAt = Number(userLastRead?.[doc.id] ?? 0);

  const rawPages = [...doc.pages.values()].filter(p => p.type === BLOCK_PAGE_TYPE);
  const blocks = sortBlocks(
    rawPages
      .filter(p => isGM || isRevealedOwnership(p))
      .map(p => toBlockView(p, readAt))
  );

  const identity = resolveEffectiveIdentity({ name: doc.name, flags }, blocks);

  // Client-side filter for structured sub-items (Branch 2.2)
  const tabData = foundry.utils.deepClone(flags.tabData);
  if (!isGM && flags.tab === "quests") {
    tabData.objectives = (tabData.objectives ?? []).filter(o => o.revealed);
  }
  if (!isGM && flags.tab === "threats") {
    tabData.traits = (tabData.traits ?? []).filter(t => t.revealed);
  }

  const unread = revealed && isEntryUnread(flags.lastRevealedAt, userLastRead, doc.id);

  return {
    id: doc.id,
    uuid: doc.uuid,
    name: doc.name,
    sort: Number(doc.sort ?? 0),
    revealed,
    unread,
    flags: { ...flags, prepTags: isGM ? flags.prepTags : [], tabData },
    effectiveName: identity.name,
    effectiveSubtitle: identity.subtitle,
    effectiveImage: identity.image,
    effectiveStatus: identity.status,
    hasFutureOverrides: isGM && identity.hasFutureOverrides,
    blocks
  };
}

/**
 * Fetch all visible Lorekeeper entries for the current user.
 * @param {{ tab?: string, search?: string, filter?: string, prepTag?: string, asPlayer?: boolean }} [opts]
 */
export function getEntries({ tab, search = "", filter = "all", prepTag = "", asPlayer = false } = {}) {
  const isGM = !asPlayer && Boolean(game.user?.isGM);
  const userLastRead = game.user?.getFlag(MODULE_ID, "lastRead") ?? {};

  const docs = game.journal.filter(doc => {
    if (!isCodexJournal(doc)) return false;
    if (!isGM && !isRevealedOwnership(doc)) return false;
    if (tab && doc.flags[MODULE_ID].tab !== tab) return false;
    return true;
  });

  let views = docs.map(doc => toEntryView(doc, { isGM, userLastRead }));

  if (prepTag && isGM) {
    const tagLower = prepTag.toLowerCase();
    views = views.filter(v => (v.flags.prepTags ?? []).some(t => t.toLowerCase() === tagLower));
  }

  if (filter && filter !== "all") {
    views = views.filter(v => {
      switch (v.flags.tab) {
        case "quests":
          if (filter === "main" || filter === "side") {
            return v.flags.tabData.questStatus === "active" && v.flags.tabData.priority === filter;
          }
          return v.flags.tabData.questStatus === filter;
        case "discoveries":
          return v.flags.tabData.subCategory === filter;
        case "threats":
          return v.flags.tabData.threatType === filter || v.effectiveStatus === filter;
        case "characters":
          return v.effectiveStatus === filter;
        default:
          return true;
      }
    });
  }

  if (search) {
    views = views.filter(v => matchesSearch(v, search));
  }

  return tab ? sortEntries(views, tab) : views;
}

/**
 * Fetch a single entry view by ID.
 * @param {string} entryId
 * @param {{ asPlayer?: boolean }} [opts]
 */
export function getEntryById(entryId, { asPlayer = false } = {}) {
  if (!entryId) return null;
  const doc = game.journal.get(entryId);
  if (!doc || !isCodexJournal(doc)) return null;
  const isGM = !asPlayer && Boolean(game.user?.isGM);
  if (!isGM && !isRevealedOwnership(doc)) return null;
  const userLastRead = game.user?.getFlag(MODULE_ID, "lastRead") ?? {};
  return toEntryView(doc, { isGM, userLastRead });
}

/**
 * Collect all unique GM prepTags across all Lorekeeper entries.
 * @returns {string[]}
 */
export function getAllPrepTags() {
  const set = new Set();
  for (const doc of game.journal) {
    if (!isCodexJournal(doc)) continue;
    for (const tag of doc.flags[MODULE_ID]?.prepTags ?? []) {
      set.add(tag);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

/**
 * Compute unread counts globally and per tab for the current user.
 * @param {{ asPlayer?: boolean }} [opts]
 */
export function getUnreadCounts({ asPlayer = false } = {}) {
  const byTab = Object.fromEntries(TABS.map(t => [t, 0]));
  let total = 0;
  for (const entry of getEntries({ asPlayer })) {
    if (entry.unread) {
      byTab[entry.flags.tab] = (byTab[entry.flags.tab] ?? 0) + 1;
      total += 1;
    }
  }
  return { total, byTab };
}

/**
 * Mark an entry as read for the current user.
 * @param {string} entryId
 */
export async function markEntryRead(entryId) {
  if (!entryId || !game.user) return;
  const current = foundry.utils.deepClone(game.user.getFlag(MODULE_ID, "lastRead") ?? {});
  current[entryId] = Date.now();
  await game.user.setFlag(MODULE_ID, "lastRead", current);
}

/**
 * Create a new Lorekeeper entry (GM only).
 * @param {string} tab
 * @param {object} data
 * @returns {Promise<JournalEntry>}
 */
export async function createEntry(tab, data) {
  if (!game.user?.isGM) throw new Error("Only GMs can create Lorekeeper entries.");
  const { tabs } = await ensureFolders();
  const flags = normalizeEntryFlags({ ...data, tab }, tab);

  const existing = getEntries({ tab });
  const maxSort = existing.reduce((m, e) => Math.max(m, e.sort), 0);
  const nextSort = tab === "journal"
    ? (existing.reduce((m, e) => Math.min(m, e.sort), 0) - 100)
    : (maxSort + 100);

  return JournalEntry.create({
    name: String(data.name ?? "").trim() || localize("LOREKEEPER.Actions.NewEntry"),
    folder: tabs[tab]?.id ?? null,
    sort: nextSort,
    ownership: { default: OWNERSHIP().NONE },
    flags: { [MODULE_ID]: flags }
  });
}

/**
 * Update an existing Lorekeeper entry's base metadata (GM only).
 * @param {string} entryId
 * @param {object} data
 */
export async function updateEntry(entryId, data) {
  if (!game.user?.isGM) throw new Error("Only GMs can update Lorekeeper entries.");
  const doc = game.journal.get(entryId);
  if (!doc) return null;
  const current = doc.flags[MODULE_ID] ?? {};
  const merged = normalizeEntryFlags({ ...current, ...data, tab: current.tab }, current.tab);
  merged.lastRevealedAt = current.lastRevealedAt ?? 0;

  return doc.update({
    name: String(data.name ?? doc.name).trim() || doc.name,
    [`flags.${MODULE_ID}`]: merged
  });
}

/**
 * Delete a Lorekeeper entry (GM only).
 * @param {string} entryId
 */
export async function deleteEntry(entryId) {
  if (!game.user?.isGM) throw new Error("Only GMs can delete Lorekeeper entries.");
  const doc = game.journal.get(entryId);
  if (doc) await doc.delete();
}

/**
 * Reveal or hide an entire entry (GM only).
 * @param {string} entryId
 * @param {boolean} revealed
 * @param {{ silent?: boolean }} [opts]
 */
export async function setEntryRevealed(entryId, revealed, { silent = false } = {}) {
  if (!game.user?.isGM) return;
  const doc = game.journal.get(entryId);
  if (!doc) return;

  const now = Date.now();
  const updateData = {
    "ownership.default": revealed ? OWNERSHIP().OBSERVER : OWNERSHIP().NONE
  };
  if (revealed) {
    updateData[`flags.${MODULE_ID}.lastRevealedAt`] = now;
  }
  await doc.update(updateData);

  if (revealed && !silent) {
    const view = getEntryById(entryId);
    emitRevealNotification({
      entryId,
      tab: view?.flags.tab ?? doc.flags[MODULE_ID]?.tab ?? "journal",
      name: view?.effectiveName ?? doc.name
    });
  }
}

/**
 * Swap manual sort order of an entry with its neighbor in the same tab (GM only).
 * @param {string} entryId
 * @param {"up"|"down"} direction
 */
export async function reorderEntry(entryId, direction) {
  if (!game.user?.isGM) return;
  const target = game.journal.get(entryId);
  if (!target || !isCodexJournal(target)) return;
  const tab = target.flags[MODULE_ID].tab;
  const list = getEntries({ tab });
  const idx = list.findIndex(e => e.id === entryId);
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) return;

  // Normalize sort values cleanly to guarantee deterministic ordering
  const reordered = [...list];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(swapIdx, 0, moved);

  const updates = reordered.map((item, i) => ({
    _id: item.id,
    sort: (i + 1) * 100
  }));
  await JournalEntry.updateDocuments(updates);
}

/**
 * Create a new progressive block inside a Lorekeeper entry (GM only).
 * @param {string} entryId
 * @param {object} data
 */
export async function createBlock(entryId, data) {
  if (!game.user?.isGM) throw new Error("Only GMs can create Lorekeeper blocks.");
  const doc = game.journal.get(entryId);
  if (!doc) return null;

  const pages = [...doc.pages.values()].filter(p => p.type === BLOCK_PAGE_TYPE);
  const maxSort = pages.reduce((m, p) => Math.max(m, Number(p.sort ?? 0)), 0);

  const created = await doc.createEmbeddedDocuments("JournalEntryPage", [{
    name: String(data.name ?? "").trim() || localize("LOREKEEPER.Actions.NewBlock"),
    type: BLOCK_PAGE_TYPE,
    sort: maxSort + 100,
    ownership: { default: OWNERSHIP().NONE },
    system: {
      content: String(data.content ?? ""),
      inGameDate: String(data.inGameDate ?? ""),
      revealedAt: null,
      overrides: {
        name: String(data.overrides?.name ?? "").trim(),
        subtitle: String(data.overrides?.subtitle ?? "").trim(),
        image: String(data.overrides?.image ?? "").trim(),
        status: String(data.overrides?.status ?? "").trim()
      }
    }
  }]);
  return created[0] ?? null;
}

/**
 * Update an existing progressive block (GM only).
 * @param {string} entryId
 * @param {string} blockId
 * @param {object} data
 */
export async function updateBlock(entryId, blockId, data) {
  if (!game.user?.isGM) return null;
  const doc = game.journal.get(entryId);
  const page = doc?.pages.get(blockId);
  if (!page) return null;

  return page.update({
    name: String(data.name ?? page.name).trim() || page.name,
    "system.content": String(data.content ?? page.system.content ?? ""),
    "system.inGameDate": String(data.inGameDate ?? ""),
    "system.overrides": {
      name: String(data.overrides?.name ?? "").trim(),
      subtitle: String(data.overrides?.subtitle ?? "").trim(),
      image: String(data.overrides?.image ?? "").trim(),
      status: String(data.overrides?.status ?? "").trim()
    }
  });
}

/**
 * Delete a progressive block (GM only).
 * @param {string} entryId
 * @param {string} blockId
 */
export async function deleteBlock(entryId, blockId) {
  if (!game.user?.isGM) return;
  const doc = game.journal.get(entryId);
  const page = doc?.pages.get(blockId);
  if (page) await page.delete();
}

/**
 * Reveal or lock a progressive block (GM only).
 * @param {string} entryId
 * @param {string} blockId
 * @param {boolean} revealed
 * @param {{ silent?: boolean }} [opts]
 */
export async function setBlockRevealed(entryId, blockId, revealed, { silent = false } = {}) {
  if (!game.user?.isGM) return;
  const doc = game.journal.get(entryId);
  const page = doc?.pages.get(blockId);
  if (!page) return;

  const now = Date.now();
  await page.update({
    "ownership.default": revealed ? OWNERSHIP().OBSERVER : OWNERSHIP().NONE,
    "system.revealedAt": revealed ? now : page.system.revealedAt
  });

  if (revealed && isRevealedOwnership(doc)) {
    await doc.update({ [`flags.${MODULE_ID}.lastRevealedAt`]: now });
    if (!silent) {
      const view = getEntryById(entryId);
      emitRevealNotification({
        entryId,
        tab: view?.flags.tab ?? doc.flags[MODULE_ID]?.tab ?? "journal",
        name: view?.effectiveName ?? doc.name
      });
    }
  }
}

/**
 * Reorder a progressive block up or down inside its entry (GM only).
 * @param {string} entryId
 * @param {string} blockId
 * @param {"up"|"down"} direction
 */
export async function reorderBlock(entryId, blockId, direction) {
  if (!game.user?.isGM) return;
  const doc = game.journal.get(entryId);
  if (!doc) return;
  const blocks = sortBlocks([...doc.pages.values()].filter(p => p.type === BLOCK_PAGE_TYPE));
  const idx = blocks.findIndex(p => p.id === blockId);
  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (idx < 0 || swapIdx < 0 || swapIdx >= blocks.length) return;

  const reordered = [...blocks];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(swapIdx, 0, moved);

  const updates = reordered.map((p, i) => ({ _id: p.id, sort: (i + 1) * 100 }));
  await doc.updateEmbeddedDocuments("JournalEntryPage", updates);
}

/**
 * Cycle a quest objective's status (active -> completed -> failed -> active).
 * @param {string} entryId
 * @param {string} objectiveId
 */
export async function cycleQuestObjective(entryId, objectiveId) {
  if (!game.user?.isGM) return;
  const doc = game.journal.get(entryId);
  if (!doc) return;
  const objectives = foundry.utils.deepClone(doc.flags[MODULE_ID]?.tabData?.objectives ?? []);
  const item = objectives.find(o => o.id === objectiveId);
  if (!item) return;
  const nextIdx = (OBJECTIVE_STATUSES.indexOf(item.status) + 1) % OBJECTIVE_STATUSES.length;
  item.status = OBJECTIVE_STATUSES[nextIdx];
  await doc.update({ [`flags.${MODULE_ID}.tabData.objectives`]: objectives });
}

/**
 * Toggle visibility of a quest objective or threat trait (GM only).
 * @param {string} entryId
 * @param {"objectives"|"traits"} listKey
 * @param {string} itemId
 */
export async function toggleSubItemRevealed(entryId, listKey, itemId) {
  if (!game.user?.isGM) return;
  const doc = game.journal.get(entryId);
  if (!doc) return;
  const list = foundry.utils.deepClone(doc.flags[MODULE_ID]?.tabData?.[listKey] ?? []);
  const item = list.find(i => i.id === itemId);
  if (!item) return;
  item.revealed = !item.revealed;
  await doc.update({ [`flags.${MODULE_ID}.tabData.${listKey}`]: list });
}
