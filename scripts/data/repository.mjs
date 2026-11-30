import {
  BLOCK_PAGE_TYPE,
  LEGACY_READ_FLAG,
  MODULE_ID,
  OBJECTIVE_STATUSES,
  READ_FLAG,
  ROOT_FOLDER_NAME,
  SETTINGS,
  TABS
} from "../constants.mjs";
import {
  addCategory,
  categoryLabel,
  isManagedTab,
  MANAGED_CATEGORY_FIELDS,
  MANAGED_CATEGORY_TABS,
  moveCategory,
  normalizeCategoryList,
  removeCategory,
  renameCategory,
  resetCategoryLabel,
  validateCategoryDeletion
} from "./categories.mjs";
import {
  advanceRevision,
  FREE_TEXT_INDEX_TABS,
  indexGroupKey,
  indexGroupPatch,
  matchesSearch,
  mergeReadMarker,
  mergeEdit,
  nextRevision,
  normalizeEntryFlags,
  normalizeSubItems,
  planEntryOrder,
  projectEntryView,
  renameGroupPatch,
  resolveDefaultOwnership,
  sortBlocks,
  sortEntries,
  toggleSecretSection,
  UNGROUPED_KEY
} from "./helpers.mjs";
import { emitRevealNotification } from "../socket.mjs";
import { localize } from "../i18n.mjs";

const OWNERSHIP = () => CONST.DOCUMENT_OWNERSHIP_LEVELS;

/**
 * Effective default ownership of an entry or page (pages may INHERIT from their entry).
 * This is what the GM toggles with "reveal" / "hide".
 * @param {JournalEntry|JournalEntryPage} doc
 */
function defaultLevel(doc) {
  const parent = doc?.parent?.ownership?.default;
  return resolveDefaultOwnership(doc?.ownership?.default, parent);
}

function isRevealedOwnership(doc) {
  return defaultLevel(doc) >= OWNERSHIP().OBSERVER;
}

/**
 * Whether the current viewer may see a document in the codex.
 * Real users go through Foundry's own permission check (including per-user grants);
 * the GM player preview simulates a player with only the default level.
 * @param {JournalEntry|JournalEntryPage} doc
 * @param {boolean} asPlayer
 */
function canView(doc, asPlayer) {
  if (asPlayer) return isRevealedOwnership(doc);
  return doc.testUserPermission(game.user, "OBSERVER");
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
 * Remove unrevealed secrets with the same selector `TextEditor.enrichHTML` uses, so player
 * search and display agree. A `<template>` keeps the parsed content inert.
 * @param {string} html
 * @returns {string}
 */
function stripSecretsWithDom(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("section.secret:not(.revealed)").forEach(s => s.remove());
  return template.innerHTML;
}

/**
 * Convert a Lorekeeper JournalEntry into the view model for the current viewer.
 * @param {JournalEntry} doc
 * @param {{ isGM: boolean, asPlayer: boolean, userLastRead: Record<string, number> }} ctx
 */
function toEntryView(doc, { isGM, asPlayer, userLastRead }) {
  const pages = doc.pages.contents
    .filter(p => p.type === BLOCK_PAGE_TYPE)
    .map(p => ({
      id: p.id,
      name: p.name,
      sort: p.sort,
      revealed: isRevealedOwnership(p),
      visible: canView(p, asPlayer),
      system: p.system,
      grants: p.flags?.[MODULE_ID]?.grants
    }));

  return projectEntryView({
    id: doc.id,
    uuid: doc.uuid,
    name: doc.name,
    sort: doc.sort,
    revealed: isRevealedOwnership(doc),
    visible: canView(doc, asPlayer),
    flags: doc.flags?.[MODULE_ID] ?? {},
    grants: doc.flags?.[MODULE_ID]?.grants,
    pages
  }, { isGM, userId: game.user?.id, readState: userLastRead?.[doc.id], stripSecrets: stripSecretsWithDom });
}

function viewerContext(asPlayer) {
  const preview = Boolean(asPlayer && game.user?.isGM);
  return {
    isGM: !preview && Boolean(game.user?.isGM),
    asPlayer: preview,
    userLastRead: game.user?.getFlag(MODULE_ID, READ_FLAG) ?? {}
  };
}

/**
 * Fetch all visible Lorekeeper entries for the current user.
 * @param {{ tab?: string, search?: string, asPlayer?: boolean }} [opts]
 */
export function getEntries({ tab, search = "", asPlayer = false } = {}) {
  const ctx = viewerContext(asPlayer);
  let views = game.journal
    .filter(doc => isCodexJournal(doc)
      && (ctx.isGM || canView(doc, ctx.asPlayer))
      && (!tab || doc.flags[MODULE_ID].tab === tab))
    .map(doc => toEntryView(doc, ctx));

  if (search) {
    const lists = new Map();
    const listOf = t => lists.get(t) ?? lists.set(t, getCategories(t)).get(t);
    views = views.filter(v => {
      const t = v.flags.tab;
      const label = isManagedTab(t)
        ? categoryLabel(t, v.flags.tabData[MANAGED_CATEGORY_FIELDS[t]], listOf(t), localize)
        : null;
      return matchesSearch(v, search, { extra: label ? [label] : [] });
    });
  }
  return tab ? sortEntries(views, tab) : views;
}

/**
 * The live categories of a managed tab (Trunk 6.6), stored in a hidden world setting.
 * @param {string} tab
 * @returns {import("./categories.mjs").Category[]}  Empty on free-text tabs.
 */
export function getCategories(tab) {
  if (!isManagedTab(tab)) return [];
  let stored = null;
  try {
    stored = game.settings.get(MODULE_ID, SETTINGS.CATEGORIES[tab]);
  } catch {
    // Not registered yet (early hooks): the stock list applies.
  }
  return normalizeCategoryList(tab, stored?.list);
}

/**
 * How many entries of a managed tab use each category, counting hidden entries and
 * closed quests. Values missing from the list are counted under `null`.
 * @param {string} tab
 * @returns {Map<string|null, number>}
 */
export function countCategoryUsage(tab) {
  const counts = new Map();
  if (!isManagedTab(tab)) return counts;
  const ids = new Set(getCategories(tab).map(c => c.id));
  for (const doc of categoryMembers(tab)) {
    const id = categoryOf(doc, tab);
    const key = ids.has(id) ? id : null;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Every codex entry of a tab, hidden ones included. */
function categoryMembers(tab) {
  return game.journal.filter(doc => isCodexJournal(doc) && doc.flags[MODULE_ID].tab === tab);
}

/** The category an entry is filed under, read the way the index reads it. */
function categoryOf(doc, tab) {
  return normalizeEntryFlags(doc.flags[MODULE_ID] ?? {}, tab).tabData[MANAGED_CATEGORY_FIELDS[tab]];
}

/**
 * Apply a pure list operation to the live categories of a tab and store the result.
 * Runs in the tab's category queue and reads the setting inside it, so every edit
 * starts from the latest list and is checked against it again.
 * @param {string} tab
 * @param {(list: import("./categories.mjs").Category[]) => { list?: Array, error?: string }} op
 */
async function editCategories(tab, op) {
  if (!game.user?.isGM || !isManagedTab(tab)) return { error: "forbidden" };
  return withEntryLock(`categories:${tab}`, () => commitCategories(tab, op));
}

async function commitCategories(tab, op) {
  const result = op(getCategories(tab));
  if (result.error || !result.list) return result;
  await game.settings.set(MODULE_ID, SETTINGS.CATEGORIES[tab], { list: result.list });
  return result;
}

/**
 * Add a category at the end of a tab's list (GM only).
 * @param {string} tab
 * @param {string} label
 * @returns {Promise<{ category?: object, error?: string }>}
 */
export function createCategory(tab, label) {
  return editCategories(tab, list => addCategory(tab, list, { id: foundry.utils.randomID(), label }, localize));
}

/**
 * Rename a category (GM only). Edits the list only: entries keep the id.
 * @param {string} tab
 * @param {string} id
 * @param {string} label
 * @param {{ expected?: string }} [opts]  Displayed name when the prompt opened.
 */
export function renameCategoryOf(tab, id, label, { expected } = {}) {
  return editCategories(tab, list => {
    // The name the GM saw when the prompt opened: a rename made meanwhile wins.
    if (expected !== undefined && categoryLabel(tab, id, list, localize) !== expected) return { error: "stale" };
    return renameCategory(tab, list, id, label, localize);
  });
}

/**
 * Give a renamed built-in its translated name back (GM only).
 * @param {string} tab
 * @param {string} id
 */
export function resetCategoryOf(tab, id) {
  return editCategories(tab, list => resetCategoryLabel(tab, list, id, localize));
}

/**
 * Move a category one step in display order (GM only).
 * @param {string} tab
 * @param {string} id
 * @param {"up"|"down"} direction
 */
export function moveCategoryOf(tab, id, direction) {
  return editCategories(tab, list => moveCategory(list, id, direction));
}

/**
 * Delete a category (GM only). Entries using it (hidden ones and closed quests included)
 * are first moved to `targetId`, patching only the category field: sort, ownership,
 * reveal revisions, read state and quest status stay as they are, and nothing is announced.
 * The category is removed only once no entry points to it, so a partial failure keeps it
 * and can be retried.
 * @param {string} tab
 * @param {string} id
 * @param {string|null} [targetId]  Required when the category is in use.
 * @returns {Promise<{ moved?: number, remaining?: number, error?: string }>}
 */
export async function deleteCategoryOf(tab, id, targetId = null) {
  if (!game.user?.isGM || !isManagedTab(tab)) return { error: "forbidden" };
  // Moves file entries under the tab lock, so none can land in the category mid-delete.
  return withEntryLock(`tab:${tab}`, () => withEntryLock(`categories:${tab}`, async () => {
    const field = MANAGED_CATEGORY_FIELDS[tab];
    const users = () => categoryMembers(tab).filter(doc => categoryOf(doc, tab) === id);
    const refs = users();
    const error = validateCategoryDeletion(getCategories(tab), id, targetId, refs.length > 0);
    if (error) return { error };

    const results = await Promise.allSettled(refs.map(ref => withEntryLock(ref.id, async () => {
      const doc = game.journal.get(ref.id);
      if (!doc || categoryOf(doc, tab) !== id) return false;
      await doc.update({ [`flags.${MODULE_ID}.tabData.${field}`]: targetId });
      return true;
    })));
    const moved = results.filter(r => r.status === "fulfilled" && r.value).length;
    for (const r of results) {
      if (r.status === "rejected") console.error(`${MODULE_ID} | Failed to move an entry out of category ${id}`, r.reason);
    }

    const remaining = users().length;
    if (remaining) return { error: "partial", moved, remaining };
    // Another GM may have removed the destination while entries moved: keep the source then.
    const result = await commitCategories(tab, list => (targetId && !list.some(c => c.id === targetId)
      ? { error: "missing" }
      : removeCategory(list, id)));
    return { ...result, moved };
  }));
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
  const ctx = viewerContext(asPlayer);
  if (!ctx.isGM && !canView(doc, ctx.asPlayer)) return null;
  return toEntryView(doc, ctx);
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
 * Mark an entry as read for the current user by storing what they saw: the entry
 * revision and each displayed block's revision. Pass the marker that was actually
 * rendered so a reveal arriving mid-render stays unread. No-op when already covered,
 * so it is safe on every display.
 * @param {string} entryId
 * @param {import("./helpers.mjs").ReadMarker} [marker]  Rendered marker; defaults to the current view.
 * @returns {Promise<boolean>} Whether a write happened.
 */
export async function markEntryRead(entryId, marker) {
  const doc = entryId ? game.journal.get(entryId) : null;
  if (!doc || !game.user) return false;
  const seen = marker ?? getEntryById(entryId)?.readMarker;
  if (!seen) return false;
  // Each write replaces the stored block list, so queue them and merge with what the
  // previous write stored; otherwise overlapping reads could drop a block already seen.
  return withEntryLock(`read:${entryId}`, async () => {
    const stored = game.user.getFlag(MODULE_ID, READ_FLAG)?.[entryId];
    const { marker: next, changed } = mergeReadMarker(stored, seen);
    if (!changed || (next.entry <= 0 && !next.blocks.length)) return false;
    await game.user.update({ [`flags.${MODULE_ID}.${READ_FLAG}.${entryId}`]: next });
    return true;
  });
}

/**
 * Drop the pre-revision `lastRead` map. It held player-clock timestamps that cannot
 * be compared with GM revisions, so upgrading performs a one-time unread reset.
 * @returns {Promise<boolean>} Whether a write happened.
 */
export async function dropLegacyReadState() {
  if (!game.user || game.user.getFlag(MODULE_ID, LEGACY_READ_FLAG) === undefined) return false;
  await game.user.update({ [`flags.${MODULE_ID}.${LEGACY_READ_FLAG}`]: _del });
  return true;
}

/**
 * Create a new Lorekeeper entry (GM only).
 * @param {string} tab
 * @param {object} data
 * @returns {Promise<JournalEntry>}
 */
export async function createEntry(tab, data) {
  if (!game.user?.isGM) throw new Error("Only GMs can create Lorekeeper entries.");
  // Managed tabs create under the tab lock, so a category delete cannot miss the new entry.
  if (isManagedTab(tab)) return withEntryLock(`tab:${tab}`, () => writeNewEntry(tab, data));
  return writeNewEntry(tab, data);
}

/**
 * Thrown when a create or edit assigns a category deleted meanwhile; the caller keeps
 * its draft and asks for another one.
 */
export class CategoryGoneError extends Error {
  constructor() {
    super("The chosen category no longer exists.");
    this.name = "CategoryGoneError";
  }
}

async function writeNewEntry(tab, data) {
  const { tabs } = await ensureFolders();
  const flags = normalizeEntryFlags({ ...data, tab }, tab);
  // Without a category, a new entry goes under the first live one; a chosen one must still exist.
  if (isManagedTab(tab)) {
    const field = MANAGED_CATEGORY_FIELDS[tab];
    const list = getCategories(tab);
    if (!flags.tabData[field]) flags.tabData[field] = list[0].id;
    else if (!list.some(c => c.id === flags.tabData[field])) throw new CategoryGoneError();
  }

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
 * `tabData` fields that file a new or moved entry under an index group, or `null` when
 * the key is not a valid destination of the tab.
 * @param {string} tab
 * @param {string} groupKey
 */
export function resolveGroupPatch(tab, groupKey) {
  return indexGroupPatch(tab, groupKey, getEntries({ tab }), getCategories(tab));
}

/**
 * Update an existing Lorekeeper entry's base metadata (GM only).
 * @param {string} entryId
 * @param {object} data
 * @param {{ base?: object }} [opts]  Values when the editor opened; only fields changed since
 *   then are written, so a stale editor does not undo concurrent changes (see `mergeEdit`).
 */
export async function updateEntry(entryId, data, { base } = {}) {
  if (!game.user?.isGM) throw new Error("Only GMs can update Lorekeeper entries.");
  const tab = game.journal.get(entryId)?.flags?.[MODULE_ID]?.tab;
  // Same order as moves and category deletes: tab lock, then entry lock.
  if (isManagedTab(tab)) {
    return withEntryLock(`tab:${tab}`, () => withEntryLock(entryId, () => writeEntry(entryId, data, base)));
  }
  return withEntryLock(entryId, () => writeEntry(entryId, data, base));
}

async function writeEntry(entryId, data, base) {
  const doc = game.journal.get(entryId);
  if (!doc) return null;
  const current = doc.flags[MODULE_ID] ?? {};
  const edit = mergeEdit(base, data, { ...current, name: doc.name });
  const merged = normalizeEntryFlags({ ...edit, tab: current.tab }, current.tab);
  // Reveals own the revisions; omitting them lets the flag merge keep the stored values.
  delete merged.lastRevealedAt;
  delete merged.entryRevealedAt;
  delete merged.name;
  // An editor can only assign a live category; an unknown id it merely kept stays as stored.
  const field = MANAGED_CATEGORY_FIELDS[current.tab];
  if (field) {
    const stored = normalizeEntryFlags(current, current.tab).tabData[field];
    const next = merged.tabData[field];
    if (next !== stored && !getCategories(current.tab).some(c => c.id === next)) throw new CategoryGoneError();
  }

  return doc.update({
    name: String(edit.name ?? doc.name).trim() || doc.name,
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
 * Pending write chain per entry. Every read-modify-write of an entry or its blocks runs
 * here, so it reads the state left by the previous write instead of a stale snapshot.
 */
const entryLocks = new Map();

/**
 * Run writes for one entry sequentially on this client.
 * @template T
 * @param {string} entryId
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
/**
 * Run a task holding every managed tab's lock, taken in a fixed order (bulk writes such
 * as the demo seed, so a category delete cannot interleave).
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
export function withManagedTabLocks(task) {
  return MANAGED_CATEGORY_TABS.reduceRight((inner, tab) => () => withEntryLock(`tab:${tab}`, inner), task)();
}

function withEntryLock(entryId, task) {
  const previous = entryLocks.get(entryId) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(task);
  const tail = run.catch(() => {});
  entryLocks.set(entryId, tail);
  tail.then(() => { if (entryLocks.get(entryId) === tail) entryLocks.delete(entryId); });
  return run;
}

/**
 * Toggle a native secret (`<section class="secret">`) inside a block's `system.content` (GM only).
 * Core journal handlers write `text.content`, which `lorekeeper.block` pages do not have.
 * @param {JournalEntryPage} page
 * @param {string} secretId  The id of the secret section to toggle.
 */
export async function toggleBlockSecret(page, secretId) {
  if (!game.user?.isGM || page?.type !== BLOCK_PAGE_TYPE || !secretId || !page.parent) return;
  return withEntryLock(page.parent.id, async () => {
    const content = String(page.system.content ?? "");
    const modified = toggleSecretSection(content, secretId);
    if (modified !== content) await page.update({ "system.content": modified });
  });
}

/**
 * Reveal or hide an entire entry (GM only).
 * @param {string} entryId
 * @param {boolean} revealed
 * @param {{ silent?: boolean }} [opts]
 */
export async function setEntryRevealed(entryId, revealed, opts) {
  if (!game.user?.isGM) return;
  return withEntryLock(entryId, () => revealEntry(entryId, revealed, opts));
}

async function revealEntry(entryId, revealed, { silent = false } = {}) {
  const doc = game.journal.get(entryId);
  if (!doc) return;

  const updateData = {
    "ownership.default": revealed ? OWNERSHIP().OBSERVER : OWNERSHIP().NONE
  };
  if (revealed) {
    const revision = nextRevision(doc.flags[MODULE_ID]?.lastRevealedAt);
    updateData[`flags.${MODULE_ID}.lastRevealedAt`] = revision;
    updateData[`flags.${MODULE_ID}.entryRevealedAt`] = revision;
  }
  await doc.update(updateData);

  if (revealed && !silent) emitRevealNotification(entryId);
}

/**
 * Entry flags after filing it under another index group. Reveal revisions are left out
 * so the flag merge keeps the stored values: filing is never a reveal.
 * @param {JournalEntry} doc
 * @param {object} patch  Partial `tabData`.
 * @returns {object|null}  `null` when the patch changes nothing.
 */
function filedFlags(doc, patch) {
  const current = doc.flags[MODULE_ID] ?? {};
  const tabData = { ...(current.tabData ?? {}), ...patch };
  const merged = normalizeEntryFlags({ ...current, tabData }, current.tab);
  const before = normalizeEntryFlags(current, current.tab);
  if (JSON.stringify(merged.tabData) === JSON.stringify(before.tabData) && merged.status === before.status) return null;
  delete merged.lastRevealedAt;
  delete merged.entryRevealedAt;
  return merged;
}

/**
 * Move an entry in the index (GM only): optionally file it under another group and/or
 * place it before or after a sibling. Group and order change in one queued write.
 * @param {string} entryId
 * @param {{ groupKey?: string, anchorId?: string|null, position?: "before"|"after" }} move
 *   `groupKey` is a stable key from `indexGroupKey`; `anchorId` resolves against the full tab.
 * @returns {Promise<boolean>} Whether anything was written.
 */
export async function moveEntry(entryId, move = {}) {
  if (!game.user?.isGM) return false;
  const tab = game.journal.get(entryId)?.flags?.[MODULE_ID]?.tab;
  if (!tab) return false;
  // Sorting rewrites the whole tab and filing edits the entry: queue on both, tab first.
  return withEntryLock(`tab:${tab}`, () => withEntryLock(entryId, () => writeMove(entryId, tab, move)));
}

async function writeMove(entryId, tab, { groupKey, anchorId = null, position = "after" }) {
  const doc = game.journal.get(entryId);
  if (!doc || !isCodexJournal(doc) || doc.flags[MODULE_ID].tab !== tab) return false;
  const list = getEntries({ tab });
  const categories = getCategories(tab);
  const keyOf = entry => indexGroupKey(entry, tab, categories);

  let flags = null;
  // Already filed there: only reorder (never rewrite the member's own spelling).
  if (groupKey != null && groupKey !== keyOf({ flags: doc.flags[MODULE_ID] })) {
    const patch = indexGroupPatch(tab, groupKey, list, categories);
    if (!patch) return false;
    flags = filedFlags(doc, patch);
  }

  // Validate the anchor inside the queue: it must still sit in the group the entry is
  // filed under after the move, else the entry lands at the end of that group.
  const targetKey = keyOf({ flags: flags ?? doc.flags[MODULE_ID] });
  const anchor = list.find(e => e.id === anchorId);
  if (!anchor || keyOf(anchor) !== targetKey) {
    if (!flags) anchorId = null;
    else {
      anchorId = list.filter(e => e.id !== entryId && keyOf(e) === targetKey).at(-1)?.id ?? null;
      position = "after";
    }
  }
  const order = planEntryOrder(list, entryId, { anchorId, position, keyOf });
  const updates = order
    ? order.map((id, i) => ({ _id: id, sort: (i + 1) * 100 }))
    : [];
  if (flags) {
    const own = updates.find(u => u._id === entryId);
    if (own) own[`flags.${MODULE_ID}`] = flags;
    else updates.push({ _id: entryId, [`flags.${MODULE_ID}`]: flags });
  }
  if (!updates.length) return false;
  await JournalEntry.updateDocuments(updates);
  return true;
}

/**
 * Rename a free-text index group (affiliation, act or chapter) on every entry filed
 * under it (GM only). Each entry is re-read in its own queue, so an entry edited or
 * moved meanwhile is left alone.
 * @param {string} tab
 * @param {string} groupKey
 * @param {string} name
 * @returns {Promise<number>} How many entries were renamed.
 */
export async function renameIndexGroup(tab, groupKey, name) {
  if (!game.user?.isGM || !FREE_TEXT_INDEX_TABS.includes(tab) || groupKey === UNGROUPED_KEY) return 0;
  const members = getEntries({ tab }).filter(e => indexGroupKey(e, tab) === groupKey);
  const results = await Promise.all(members.map(member => withEntryLock(member.id, async () => {
    const doc = game.journal.get(member.id);
    const current = doc?.flags?.[MODULE_ID];
    if (!current || indexGroupKey({ flags: current }, tab) !== groupKey) return false;
    const patch = renameGroupPatch(tab, current.tabData, name);
    const flags = patch && filedFlags(doc, patch);
    if (!flags) return false;
    await doc.update({ [`flags.${MODULE_ID}`]: flags });
    return true;
  })));
  return results.filter(Boolean).length;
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
 * @param {{ base?: object }} [opts]  Values when the editor opened (see `updateEntry`).
 */
export async function updateBlock(entryId, blockId, data, { base } = {}) {
  if (!game.user?.isGM) return null;
  return withEntryLock(entryId, () => writeBlock(entryId, blockId, data, base));
}

async function writeBlock(entryId, blockId, draft, base) {
  const doc = game.journal.get(entryId);
  const page = doc?.pages.get(blockId);
  if (!page) return null;
  const data = mergeEdit(base, draft, {
    name: page.name,
    inGameDate: page.system.inGameDate ?? "",
    content: page.system.content ?? "",
    overrides: { ...page.system.overrides }
  });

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
export async function setBlockRevealed(entryId, blockId, revealed, opts) {
  if (!game.user?.isGM) return;
  return withEntryLock(entryId, () => revealBlock(entryId, blockId, revealed, opts));
}

async function revealBlock(entryId, blockId, revealed, { silent = false } = {}) {
  const doc = game.journal.get(entryId);
  const page = doc?.pages.get(blockId);
  if (!page) return;

  if (!revealed) {
    await page.update({ "ownership.default": OWNERSHIP().NONE });
    return;
  }

  // Reveal the page first so players already hold the block when the entry revision bumps.
  const revision = nextRevision(doc.flags[MODULE_ID]?.lastRevealedAt);
  await page.update({
    "ownership.default": OWNERSHIP().OBSERVER,
    "system.revealedAt": revision
  });

  // `lastRevealedAt` is only the entry's revision counter; unread state comes from the
  // entry reveal plus the blocks each viewer can see. Freeze the entry reveal of older
  // worlds, where the counter doubled as that marker, before advancing it.
  const flags = doc.flags[MODULE_ID] ?? {};
  const updateData = { [`flags.${MODULE_ID}.lastRevealedAt`]: advanceRevision(revision, flags.lastRevealedAt) };
  if (flags.entryRevealedAt === undefined) {
    updateData[`flags.${MODULE_ID}.entryRevealedAt`] = Number(flags.lastRevealedAt ?? 0) || 0;
  }
  await doc.update(updateData);
  // Receivers resolve the entry and block with their own permissions and ignore what they cannot see.
  if (!silent) emitRevealNotification(entryId, blockId);
}

/** Non-GM users who can currently see a codex document. */
function playerViewers(doc) {
  return game.users.filter(u => !u.isGM && doc.testUserPermission(u, "OBSERVER")).map(u => u.id);
}

/** Whether a document is a codex entry or block. */
function isCodexDocument(doc) {
  return doc?.documentName === "JournalEntry" ? isCodexJournal(doc) : doc?.type === BLOCK_PAGE_TYPE;
}

/**
 * Who could see each codex document after its last change, kept by GM clients. Foundry's
 * ownership dialog saves with `noHook`, which skips `preUpdate` hooks, so the state
 * before an update has to be remembered from earlier.
 * @type {Map<string, string[]>}
 */
const knownViewers = new Map();

/** Remember the current player viewers of every codex document (GM clients only). */
export function rememberAllViewers() {
  knownViewers.clear();
  if (!game.user?.isGM) return;
  for (const entry of game.journal) {
    if (!isCodexJournal(entry)) continue;
    knownViewers.set(entry.uuid, playerViewers(entry));
    for (const page of entry.pages) {
      if (page.type === BLOCK_PAGE_TYPE) knownViewers.set(page.uuid, playerViewers(page));
    }
  }
}

/**
 * Track a created or updated codex document and return who gained access since the
 * last change. Call it for every change, on every GM client, so the snapshot stays current.
 * Blocks can inherit their visibility from the entry, so an entry change also refreshes
 * its blocks; access they gain that way is part of the entry's change, not a block grant.
 * @param {JournalEntry|JournalEntryPage} doc
 * @returns {string[]} User IDs that can now see the document and could not before.
 */
export function noteViewers(doc) {
  if (!game.user?.isGM || !isCodexDocument(doc)) return [];
  const before = knownViewers.get(doc.uuid);
  const now = playerViewers(doc);
  knownViewers.set(doc.uuid, now);
  if (doc.documentName === "JournalEntry") {
    for (const page of doc.pages) {
      if (page.type === BLOCK_PAGE_TYPE) knownViewers.set(page.uuid, playerViewers(page));
    }
  }
  return before ? now.filter(id => !before.includes(id)) : [];
}

/** @param {JournalEntry|JournalEntryPage} doc */
export function forgetViewers(doc) {
  knownViewers.delete(doc.uuid);
}

/**
 * Give a native ownership grant (Foundry's ownership dialog, or any ownership update
 * without a Lorekeeper reveal revision) a revision for the users who just gained access,
 * so the entry or block is new and announced for them only, not for existing readers.
 * @param {JournalEntry|JournalEntryPage} doc
 * @param {object} changes   The update diff.
 * @param {string[]} userIds  Users who gained access with this update (see `noteViewers`).
 * @param {{ silent?: boolean }} [opts]
 */
export async function stampNativeGrant(doc, changes, userIds, { silent = false } = {}) {
  if (!game.user?.isGM || !userIds.length || !foundry.utils.hasProperty(changes, "ownership")) return;
  const isEntry = doc.documentName === "JournalEntry";
  const revisionKey = isEntry ? `flags.${MODULE_ID}.entryRevealedAt` : "system.revealedAt";
  if (foundry.utils.hasProperty(changes, revisionKey)) return;
  const entryId = isEntry ? doc.id : doc.parent?.id;
  if (!entryId) return;
  await withEntryLock(entryId, async () => {
    const entry = game.journal.get(entryId);
    if (!entry) return;
    const flags = entry.flags[MODULE_ID] ?? {};
    const revision = nextRevision(flags.lastRevealedAt);
    const grants = Object.fromEntries(userIds.map(id => [`flags.${MODULE_ID}.grants.${id}`, revision]));
    const updateData = { [`flags.${MODULE_ID}.lastRevealedAt`]: revision };
    if (flags.entryRevealedAt === undefined) {
      updateData[`flags.${MODULE_ID}.entryRevealedAt`] = Number(flags.lastRevealedAt ?? 0) || 0;
    }
    if (isEntry) Object.assign(updateData, grants);
    else await doc.update(grants);
    await entry.update(updateData);
  });
  if (!silent) emitRevealNotification(entryId, isEntry ? undefined : doc.id, userIds);
}

/**
 * Reorder a progressive block up or down inside its entry (GM only).
 * @param {string} entryId
 * @param {string} blockId
 * @param {"up"|"down"} direction
 */
export async function reorderBlock(entryId, blockId, direction) {
  if (!game.user?.isGM) return;
  return withEntryLock(entryId, () => moveBlock(entryId, blockId, direction));
}

async function moveBlock(entryId, blockId, direction) {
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
  return withEntryLock(entryId, () => cycleObjective(entryId, objectiveId));
}

async function cycleObjective(entryId, objectiveId) {
  const doc = game.journal.get(entryId);
  if (!doc) return;
  const objectives = normalizeSubItems(doc.flags[MODULE_ID]?.tabData?.objectives, "objectives");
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
  return withEntryLock(entryId, () => toggleSubItem(entryId, listKey, itemId));
}

async function toggleSubItem(entryId, listKey, itemId) {
  const doc = game.journal.get(entryId);
  if (!doc) return;
  if (listKey !== "objectives" && listKey !== "traits") return;
  const list = normalizeSubItems(doc.flags[MODULE_ID]?.tabData?.[listKey], listKey);
  const item = list.find(i => i.id === itemId);
  if (!item) return;
  item.revealed = !item.revealed;
  await doc.update({ [`flags.${MODULE_ID}.tabData.${listKey}`]: list });
}
