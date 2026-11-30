import { DISCOVERY_CATEGORIES, QUEST_PRIORITIES, THREAT_TYPES } from "../constants.mjs";

/**
 * GM-managed categories (Trunk 6.6): the values that file entries in the index of every
 * tab (quests: active ones only). Pure, so it runs in Node tests; storage lives in `repository.mjs`.
 * @typedef {{ id: string, label: string|null }} Category
 *   `label: null` on a built-in follows the Lorekeeper i18n key (switches with the language).
 *   A list is ordered: array order is display order.
 */

/** `tabData` field each managed tab files its entries by. */
export const MANAGED_CATEGORY_FIELDS = Object.freeze({
  journal: "act",
  quests: "priority",
  discoveries: "subCategory",
  threats: "threatType",
  characters: "affiliation"
});
export const MANAGED_CATEGORY_TABS = Object.freeze(Object.keys(MANAGED_CATEGORY_FIELDS));

/** Stock categories; Journal and Characters start empty. */
const BUILTIN_IDS = Object.freeze({
  journal: [],
  characters: [],
  threats: THREAT_TYPES,
  discoveries: DISCOVERY_CATEGORIES,
  quests: QUEST_PRIORITIES
});
const BUILTIN_LABEL_PREFIX = Object.freeze({
  threats: "LOREKEEPER.ThreatType",
  discoveries: "LOREKEEPER.DiscoveryCategory",
  quests: "LOREKEEPER.QuestPriority"
});

/**
 * Group key of entries without a category (or with one that no longer exists). Filing
 * an entry there stores "". Never a category id.
 */
export const UNCATEGORIZED_KEY = "uncategorized";
/** CSS class of every category dialog, so entering the player preview can dismiss them. */
export const CATEGORY_DIALOG_CLASS = "lorekeeper-category-dialog";
/** Keys used by index groups or quest statuses; a category may never take them as an id. */
const RESERVED_IDS = new Set([UNCATEGORIZED_KEY, "none", "active", "completed", "failed"]);
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_LABEL = 80;
const MAX_AXIS = 40;

const clean = value => String(value ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_LABEL);
const sameName = (a, b) => clean(a).toLocaleLowerCase() === clean(b).toLocaleLowerCase();

/**
 * @param {string} tab
 * @returns {boolean}
 */
export function isManagedTab(tab) {
  return Object.hasOwn(MANAGED_CATEGORY_FIELDS, tab);
}

/**
 * Whether a value can be stored as a category id (never a reserved group key, never `:`).
 * @param {unknown} id
 */
export function isCategoryId(id) {
  return typeof id === "string" && ID_PATTERN.test(id) && !RESERVED_IDS.has(id);
}

/**
 * @param {string} tab
 * @param {string} id
 */
export function isBuiltinCategory(tab, id) {
  return Boolean(BUILTIN_IDS[tab]?.includes(id));
}

/**
 * The stock list of a managed tab: today's enums, unrenamed.
 * @param {string} tab
 * @returns {Category[]}
 */
export function defaultCategories(tab) {
  return (BUILTIN_IDS[tab] ?? []).map(id => ({ id, label: null }));
}

/**
 * Clean a stored list: valid unique ids, trimmed labels, custom categories always named.
 * A stored array is kept even when empty (a tab may have no categories); anything else
 * (never saved, corrupt) yields the stock list.
 * @param {string} tab
 * @param {unknown} raw
 * @returns {Category[]}
 */
export function normalizeCategoryList(tab, raw) {
  if (!isManagedTab(tab)) return [];
  const seen = new Set();
  const list = [];
  if (!Array.isArray(raw)) return defaultCategories(tab);
  for (const item of raw) {
    if (!item || typeof item !== "object" || !isCategoryId(item.id) || seen.has(item.id)) continue;
    const label = clean(item.label) || null;
    if (!label && !isBuiltinCategory(tab, item.id)) continue;
    seen.add(item.id);
    list.push({ id: item.id, label });
  }
  return list;
}

/**
 * Clean a stored axis name (what a tab groups by, e.g. "Arc" instead of "Act").
 * @param {unknown} raw
 * @returns {string|null}  `null` follows the translated default.
 */
export function normalizeAxis(raw) {
  return typeof raw === "string" ? (clean(raw).slice(0, MAX_AXIS) || null) : null;
}

/**
 * Display name of what a tab groups by.
 * @param {string} tab
 * @param {string|null} axis  Custom name, or `null` for the translated default.
 * @param {(key: string) => string} localize
 */
export function axisLabel(tab, axis, localize = k => k) {
  return axis || localize(`LOREKEEPER.Index.GroupName.${tab}`);
}

/**
 * Name of the group holding entries without a category ("No act", "No Arc").
 * @param {string} tab
 * @param {string|null} axis
 * @param {(key: string) => string} localize
 * @param {(key: string, data: object) => string} format
 */
export function noCategoryLabel(tab, axis, localize = k => k, format = k => k) {
  return axis ? format("LOREKEEPER.Index.NoAxis", { axis }) : localize(`LOREKEEPER.Index.NoCategory.${tab}`);
}

/**
 * Display name of a category, or `null` when the id is not in the list.
 * @param {string} tab
 * @param {string} id
 * @param {Category[]} list
 * @param {(key: string) => string} localize
 * @returns {string|null}
 */
export function categoryLabel(tab, id, list, localize = k => k) {
  const record = list.find(c => c.id === id);
  if (!record) return null;
  if (record.label) return record.label;
  return isBuiltinCategory(tab, id) ? localize(`${BUILTIN_LABEL_PREFIX[tab]}.${id}`) : id;
}

/**
 * Categories with resolved labels, for selects and the manager.
 * @param {string} tab
 * @param {Category[]} list
 * @param {(key: string) => string} localize
 * @returns {Array<Category & { name: string, builtin: boolean, renamed: boolean }>}
 */
export function describeCategories(tab, list, localize = k => k) {
  return list.map(c => ({
    ...c,
    name: categoryLabel(tab, c.id, list, localize),
    builtin: isBuiltinCategory(tab, c.id),
    renamed: Boolean(c.label) && isBuiltinCategory(tab, c.id)
  }));
}

/**
 * Category ids an operation can fail with; the UI maps each to a message.
 * @typedef {"invalidName"|"duplicate"|"missing"|"sameTarget"|"invalidId"} CategoryError
 */

/**
 * Whether `name` collides with another category's displayed name (case-insensitive).
 * @param {string} tab
 * @param {Category[]} list
 * @param {string} name
 * @param {(key: string) => string} localize
 * @param {string} [exceptId]
 * @param {string[]} [reserved]  Names no category may take (the "No category" heading).
 */
function nameTaken(tab, list, name, localize, exceptId, reserved = []) {
  if (reserved.some(r => sameName(r, name))) return true;
  return list.some(c => c.id !== exceptId && sameName(categoryLabel(tab, c.id, list, localize), name));
}

/**
 * Make labels in a chooser distinguishable: names that still collide (a custom name
 * matching a built-in after a language switch) get " (2)", " (3)"… in list order.
 * @template {{ label: string }} T
 * @param {T[]} items
 * @returns {T[]}
 */
export function distinctLabels(items) {
  const key = label => String(label ?? "").toLocaleLowerCase();
  // Every original name stays reserved, so a suffix never lands on another real name.
  const used = new Set(items.map(item => key(item.label)));
  const seen = new Set();
  return items.map(item => {
    const k = key(item.label);
    if (!seen.has(k)) {
      seen.add(k);
      return item;
    }
    let n = 2;
    while (used.has(key(`${item.label} (${n})`))) n += 1;
    const label = `${item.label} (${n})`;
    used.add(key(label));
    return { ...item, label };
  });
}

/**
 * Append a category.
 * @param {string} tab
 * @param {Category[]} list
 * @param {{ id: string, label: string }} input  `id` comes from the caller (`randomID` at runtime).
 * @param {(key: string) => string} [localize]
 * @param {string[]} [reserved]  Names no category may take.
 * @returns {{ list?: Category[], category?: Category, error?: CategoryError }}
 */
export function addCategory(tab, list, { id, label }, localize = k => k, reserved = []) {
  const name = clean(label);
  if (!name) return { error: "invalidName" };
  if (!isCategoryId(id) || list.some(c => c.id === id) || isBuiltinCategory(tab, id)) return { error: "invalidId" };
  if (nameTaken(tab, list, name, localize, undefined, reserved)) return { error: "duplicate" };
  const category = { id, label: name };
  return { list: [...list, category], category };
}

/**
 * Rename a category. Never merges: a name already in use is refused.
 * Renaming a built-in to its default name stores `null`, so it keeps following the language.
 * @param {string} tab
 * @param {Category[]} list
 * @param {string} id
 * @param {string} label
 * @param {(key: string) => string} [localize]
 * @param {string[]} [reserved]  Names no category may take.
 * @returns {{ list?: Category[], error?: CategoryError }}
 */
export function renameCategory(tab, list, id, label, localize = k => k, reserved = []) {
  const name = clean(label);
  if (!name) return { error: "invalidName" };
  if (!list.some(c => c.id === id)) return { error: "missing" };
  if (nameTaken(tab, list, name, localize, id, reserved)) return { error: "duplicate" };
  const stock = isBuiltinCategory(tab, id) && localize(`${BUILTIN_LABEL_PREFIX[tab]}.${id}`) === name;
  return { list: list.map(c => (c.id === id ? { id, label: stock ? null : name } : c)) };
}

/**
 * Give a renamed built-in its translated default name back.
 * @param {string} tab
 * @param {Category[]} list
 * @param {string} id
 * @param {(key: string) => string} [localize]
 * @param {string[]} [reserved]  Names no category may take.
 * @returns {{ list?: Category[], error?: CategoryError }}
 */
export function resetCategoryLabel(tab, list, id, localize = k => k, reserved = []) {
  if (!list.some(c => c.id === id) || !isBuiltinCategory(tab, id)) return { error: "missing" };
  const stock = localize(`${BUILTIN_LABEL_PREFIX[tab]}.${id}`);
  if (nameTaken(tab, list, stock, localize, id, reserved)) return { error: "duplicate" };
  return { list: list.map(c => (c.id === id ? { id, label: null } : c)) };
}

/**
 * Move a category one step up or down.
 * @param {Category[]} list
 * @param {string} id
 * @param {"up"|"down"} direction
 * @returns {{ list?: Category[], error?: CategoryError }}
 */
export function moveCategory(list, id, direction) {
  const from = list.findIndex(c => c.id === id);
  if (from < 0) return { error: "missing" };
  const to = from + (direction === "up" ? -1 : 1);
  if (to < 0 || to >= list.length) return { list };
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return { list: next };
}

/**
 * Remove a category; entries still using it must be moved first. The last one may go too.
 * @param {Category[]} list
 * @param {string} id
 * @returns {{ list?: Category[], error?: CategoryError }}
 */
export function removeCategory(list, id) {
  if (!list.some(c => c.id === id)) return { error: "missing" };
  return { list: list.filter(c => c.id !== id) };
}

/**
 * Check a delete-with-reassign request against the current list.
 * @param {Category[]} list
 * @param {string} id
 * @param {string|null} targetId  Required when `inUse`; "" moves the entries to no category.
 * @param {boolean} inUse
 * @returns {CategoryError|null}
 */
export function validateCategoryDeletion(list, id, targetId, inUse) {
  if (!list.some(c => c.id === id)) return "missing";
  if (!inUse || targetId === "") return null;
  if (!targetId) return "missing";
  if (targetId === id) return "sameTarget";
  return list.some(c => c.id === targetId) ? null : "missing";
}
