import {
  CHARACTER_DISPOSITIONS,
  OBJECTIVE_STATUSES,
  CHARACTER_STATUSES,
  IMAGE_MODES,
  QUEST_STATUSES,
  TABS,
  THREAT_STATUSES,
} from "../constants.mjs";
import {
  categoryLabel,
  defaultCategories,
  isCategoryId,
  isManagedTab,
  MANAGED_CATEGORY_FIELDS,
  UNCATEGORIZED_KEY
} from "./categories.mjs";

/**
 * Strip HTML tags into plain searchable text.
 * @param {string} html
 * @returns {string}
 */
export function stripHtml(html) {
  return String(html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SECTION_TAG = /<\/?section\b[^>]*>/gi;

/**
 * Remove unrevealed native secret blocks (`<section class="secret">` without
 * `revealed`), including nested sections, mirroring `TextEditor.enrichHTML`
 * with `secrets: false`. Used so player search only sees player-visible text.
 * @param {string} html
 * @returns {string}
 */
export function stripSecretSections(html) {
  const source = String(html ?? "");
  let out = "";
  let cursor = 0;
  let depth = 0;
  let secretStart = -1;
  let secretDepth = 0;
  for (const match of source.matchAll(SECTION_TAG)) {
    const tag = match[0];
    const closing = tag.startsWith("</");
    if (closing) {
      depth = Math.max(0, depth - 1);
      if (secretStart >= 0 && depth === secretDepth) {
        cursor = match.index + tag.length;
        secretStart = -1;
      }
      continue;
    }
    if (secretStart < 0) {
      const classes = (/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag) ?? []).slice(1).join(" ").split(/\s+/);
      if (classes.includes("secret") && !classes.includes("revealed")) {
        out += source.slice(cursor, match.index);
        secretStart = match.index;
        secretDepth = depth;
      }
    }
    depth += 1;
  }
  return secretStart >= 0 ? out : out + source.slice(cursor);
}

/**
 * Parse a comma-separated string or array into clean trimmed tags.
 * @param {string|string[]} raw
 * @returns {string[]}
 */
export function parseTagList(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? "").split(",");
  return [...new Set(list.map(t => String(t).trim()).filter(Boolean))];
}

/**
 * Build default tab-specific data structure.
 * @param {string} tab
 * @returns {object}
 */
export function defaultTabData(tab) {
  switch (tab) {
    case "journal":
      return { act: "", chapter: "", sessionNumber: 1, inGameDate: "" };
    case "quests":
      return {
        // Managed categories (Trunk 6.6) start unassigned; creation files them under the first live one.
        priority: "",
        questStatus: QUEST_STATUSES[0],
        giverName: "",
        objectives: []
      };
    case "discoveries":
      return { subCategory: "" };
    case "threats":
      return {
        threatType: "",
        threatStatus: THREAT_STATUSES[0],
        traits: []
      };
    case "characters":
      return {
        disposition: CHARACTER_DISPOSITIONS[1],
        affiliation: "",
        location: ""
      };
    default:
      return {};
  }
}

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const text = value => String(value ?? "").trim();
/**
 * A managed category id is kept as stored, even when the tab's list no longer has it:
 * the index files it under Uncategorized instead of silently re-filing it (Trunk 6.6).
 * A missing or malformed value (including a non-string) is "", also Uncategorized.
 */
const categoryValue = value => (typeof value === "string" && isCategoryId(value.trim()) ? value.trim() : "");

/**
 * Normalize quest objectives or threat traits into a clean, deduplicated list.
 * Items without visible text are dropped. Missing or duplicate ids are replaced
 * deterministically, so reads and writes of the same data agree on every id.
 * @param {unknown} list
 * @param {"objectives"|"traits"} kind
 * @returns {Array<object>}
 */
export function normalizeSubItems(list, kind) {
  if (!Array.isArray(list)) return [];
  const prefix = kind === "objectives" ? "obj" : "trait";
  const items = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const revealed = raw.revealed !== false;
    if (kind === "objectives") {
      const body = text(raw.text);
      if (!body) continue;
      items.push({ id: text(raw.id), text: body, status: pick(raw.status, OBJECTIVE_STATUSES, OBJECTIVE_STATUSES[0]), revealed });
    } else {
      const label = text(raw.label);
      const body = text(raw.text);
      if (!label && !body) continue;
      items.push({ id: text(raw.id), label, text: body, revealed });
    }
  }

  const used = new Set();
  const needsId = [];
  for (const item of items) {
    if (item.id && !used.has(item.id)) used.add(item.id);
    else needsId.push(item);
  }
  let n = 0;
  for (const item of needsId) {
    do n += 1; while (used.has(`${prefix}-${n}`));
    item.id = `${prefix}-${n}`;
    used.add(item.id);
  }
  return items;
}

/**
 * Validate tab-specific data against the allowed enums for that tab.
 * Unknown keys are dropped so stale or malformed flags cannot leak into views.
 * Managed categories are only checked for shape, never against the live list.
 * @param {string} tab
 * @param {object} raw
 * @returns {object}
 */
export function normalizeTabData(tab, raw = {}) {
  const base = defaultTabData(tab);
  const src = raw && typeof raw === "object" ? raw : {};
  switch (tab) {
    case "journal": {
      const session = Math.trunc(Number(src.sessionNumber));
      return {
        act: categoryValue(src.act),
        chapter: text(src.chapter),
        sessionNumber: Number.isFinite(session) && session > 0 ? session : base.sessionNumber,
        inGameDate: text(src.inGameDate)
      };
    }
    case "quests":
      return {
        priority: categoryValue(src.priority),
        questStatus: pick(src.questStatus, QUEST_STATUSES, base.questStatus),
        giverName: text(src.giverName),
        objectives: normalizeSubItems(src.objectives, "objectives")
      };
    case "discoveries":
      return { subCategory: categoryValue(src.subCategory) };
    case "threats":
      return {
        threatType: categoryValue(src.threatType),
        threatStatus: pick(src.threatStatus, THREAT_STATUSES, base.threatStatus),
        traits: normalizeSubItems(src.traits, "traits")
      };
    case "characters":
      return {
        disposition: pick(src.disposition, CHARACTER_DISPOSITIONS, base.disposition),
        affiliation: categoryValue(src.affiliation),
        location: text(src.location)
      };
    default:
      return base;
  }
}

/**
 * Normalize entry flags with safe defaults.
 * @param {object} raw
 * @param {string} [fallbackTab]
 * @returns {object}
 */
export function normalizeEntryFlags(raw = {}, fallbackTab = "journal") {
  const tab = TABS.includes(raw.tab) ? raw.tab : fallbackTab;
  const imageMode = IMAGE_MODES.includes(raw.imageMode)
    ? raw.imageMode
    : (tab === "characters" || tab === "threats" ? "portrait" : "banner");
  const tabData = normalizeTabData(tab, raw.tabData);

  let status;
  if (tab === "quests") status = tabData.questStatus;
  else if (tab === "threats") status = tabData.threatStatus;
  else if (tab === "characters") status = pick(raw.status, CHARACTER_STATUSES, CHARACTER_STATUSES[0]);
  else status = text(raw.status);

  return {
    schemaVersion: 1,
    isCodexEntry: true,
    tab,
    status,
    subtitle: text(raw.subtitle),
    firstImpression: text(raw.firstImpression),
    encounterNote: text(raw.encounterNote),
    image: text(raw.image),
    imageCredit: text(raw.imageCredit),
    imageMode,
    tags: parseTagList(raw.tags ?? []),
    prepTags: parseTagList(raw.prepTags ?? []),
    lastRevealedAt: Number(raw.lastRevealedAt ?? 0) || 0,
    // Older worlds only stored the shared counter, which then also marked the entry reveal.
    entryRevealedAt: Number(raw.entryRevealedAt ?? raw.lastRevealedAt ?? 0) || 0,
    tabData
  };
}

/**
 * Produce the next monotonic reveal revision for an entry.
 * Never goes backwards, even if a different GM client has a skewed clock.
 * @param {number} previous
 * @param {number} [now]
 * @returns {number}
 */
export function nextRevision(previous, now = Date.now()) {
  const prev = Number(previous) || 0;
  return Math.max(Number(now) || 0, prev + 1);
}

/**
 * Toggle the revealed state of the native secret `id` in stored HTML, deciding from the
 * stored markup (not a possibly stale rendered element). Mirrors core's rewritten tag.
 * @param {string} content
 * @param {string} id
 * @returns {string} The content unchanged when no secret section has that id.
 */
export function toggleSecretSection(content, id) {
  const html = String(content ?? "");
  if (!id) return html;
  const escaped = String(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tag = new RegExp(`<section\\b[^>]*\\sid\\s*=\\s*["']${escaped}["'][^>]*>`, "i");
  return html.replace(tag, match => {
    const classes = /\sclass\s*=\s*["']([^"']*)["']/i.exec(match)?.[1].split(/\s+/) ?? [];
    if (!classes.includes("secret")) return match;
    const revealed = classes.includes("revealed");
    return `<section class="secret${revealed ? "" : " revealed"}" id="${id}">`;
  });
}

const SECRET_TAG_WITH_ID = /<section\b[^>]*>/gi;

/**
 * Map every `<section class="secret..." id="...">` in `html` to its revealed boolean.
 * @param {string} html
 * @returns {Map<string, boolean>}
 */
function secretStatesById(html) {
  const map = new Map();
  for (const match of String(html ?? "").matchAll(SECRET_TAG_WITH_ID)) {
    const tag = match[0];
    const classes = (/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag) ?? []).slice(1).join(" ").split(/\s+/);
    if (!classes.includes("secret")) continue;
    const id = (/\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag) ?? []).slice(1).find(Boolean);
    if (id) map.set(id, classes.includes("revealed"));
  }
  return map;
}

/**
 * Preserve secret-section visibility toggles made outside the editor while a draft was open.
 * If a secret's revealed state changed between `baseHtml` and `currentHtml` and `draftHtml`
 * still has `baseHtml`'s state for that id, apply `currentHtml`'s state to `draftHtml`.
 * @param {string} draftHtml
 * @param {string} baseHtml
 * @param {string} currentHtml
 * @returns {string}
 */
export function preserveSecretStates(draftHtml, baseHtml, currentHtml) {
  const baseStates = secretStatesById(baseHtml);
  const currentStates = secretStatesById(currentHtml);
  if (!currentStates.size) return String(draftHtml ?? "");
  const draftStates = secretStatesById(draftHtml);
  let out = String(draftHtml ?? "");
  for (const [id, currentRevealed] of currentStates) {
    if (!baseStates.has(id) || !draftStates.has(id)) continue;
    const baseRevealed = baseStates.get(id);
    if (currentRevealed !== baseRevealed && draftStates.get(id) === baseRevealed) {
      out = toggleSecretSection(out, id);
    }
  }
  return out;
}

const EMBED_ENRICHER = /@Embed\[([^\]]+)\](?:\{([^}]*)\})?/gi;
const UUID_ENRICHER = /@UUID\[([^\]]+)\](?:\{([^}]*)\})?/gi;

/**
 * Sanitize Foundry `@Embed` and `@UUID` enrichers for player-facing HTML so locked
 * documents cannot be embedded or have their base names disclosed by Foundry's enricher.
 * @param {string} html
 * @param {(uuid: string) => { visible: boolean, label?: string }|null} resolveTarget
 * @param {{ lockedLabel?: string }} [opts]
 * @returns {string}
 */
export function sanitizePlayerEnrichers(html, resolveTarget, { lockedLabel = "???" } = {}) {
  if (typeof resolveTarget !== "function") return String(html ?? "");
  let out = String(html ?? "");
  out = out.replace(EMBED_ENRICHER, (match, body, label) => {
    const trimmed = String(body ?? "").trim();
    const firstSpace = trimmed.search(/\s/);
    const uuid = firstSpace >= 0 ? trimmed.slice(0, firstSpace) : trimmed;
    const rest = firstSpace >= 0 ? trimmed.slice(firstSpace) : "";
    const target = uuid ? resolveTarget(uuid) : null;
    if (!target || !target.visible) return "";
    // Never let an embed option re-enable secret rendering for players.
    const cleanRest = rest.replace(/\s+secrets(?:=\S+)?(?=\s|$)/gi, "");
    const suffix = label !== undefined ? `{${label}}` : "";
    return `@Embed[${uuid}${cleanRest}]${suffix}`;
  });
  out = out.replace(UUID_ENRICHER, (match, rawUuid, label) => {
    const uuid = String(rawUuid ?? "").trim();
    const target = uuid ? resolveTarget(uuid) : null;
    if (target && !target.visible) {
      return label !== undefined && label.trim() ? label : lockedLabel;
    }
    if (target && target.visible && target.label && !label) {
      return `@UUID[${uuid}]{${target.label}}`;
    }
    return match;
  });
  return out;
}

/**
 * Entry revision to commit for a block revealed with `candidate`, never moving
 * backwards past `current` (another reveal may have committed in between).
 * @param {number} candidate
 * @param {number} current
 * @returns {number}
 */
export function advanceRevision(candidate, current) {
  const cand = Number(candidate) || 0;
  const cur = Number(current) || 0;
  return cand > cur ? cand : nextRevision(cur, cand);
}

const isPlainObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isKeyedList = value => Array.isArray(value) && value.every(item => isPlainObject(item) && typeof item.id === "string");
const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Three-way merge of an editor draft into the current stored data.
 * Only what the user changed since the editor opened (`base`) overrides `current`,
 * so concurrent edits to other fields survive a stale save. Objects merge per key,
 * lists of `{ id }` items merge per item and field (keeping concurrent additions and
 * honoring concurrent deletions of untouched items), and other values are atomic.
 * Without a `base` (nothing to compare with) the draft wins.
 * @param {*} base     Value when the editor opened.
 * @param {*} draft    Value submitted by the editor.
 * @param {*} current  Value stored now.
 * @returns {*}
 */
export function mergeEdit(base, draft, current) {
  if (base === undefined) return draft;
  if (isPlainObject(draft) && isPlainObject(current)) {
    const result = { ...current };
    for (const key of Object.keys(draft)) {
      result[key] = mergeEdit(isPlainObject(base) ? base[key] : undefined, draft[key], current[key]);
    }
    return result;
  }
  if (isKeyedList(draft) && isKeyedList(base) && isKeyedList(current)) {
    return mergeKeyedList(base, draft, current);
  }
  return sameValue(draft, base) ? current : draft;
}

/** @see mergeEdit */
function mergeKeyedList(base, draft, current) {
  const baseById = new Map(base.map(item => [item.id, item]));
  const currentById = new Map(current.map(item => [item.id, item]));
  const draftIds = new Set(draft.map(item => item.id));
  const merged = [];
  for (const item of draft) {
    const before = baseById.get(item.id);
    const now = currentById.get(item.id);
    if (!before) merged.push(item);
    else if (!now) { if (!sameValue(item, before)) merged.push(item); }
    else merged.push(mergeEdit(before, item, now));
  }
  // Items added elsewhere while the editor was open.
  for (const item of current) {
    if (!baseById.has(item.id) && !draftIds.has(item.id)) merged.push(item);
  }
  return merged;
}

/**
 * Resolve a document's effective default ownership level, following
 * `INHERIT` (-1) on embedded pages up to the parent entry.
 * @param {number|undefined} level
 * @param {number|undefined} parentLevel
 * @returns {number}
 */
export function resolveDefaultOwnership(level, parentLevel = 0) {
  const own = Number(level ?? 0);
  return own < 0 ? Number(parentLevel ?? 0) : own;
}

/**
 * Sort progressive blocks in ascending `sort` order (oldest -> newest).
 * @param {Array<{ sort?: number, name?: string }>} blocks
 */
export function sortBlocks(blocks) {
  return [...blocks].sort((a, b) => {
    const diff = Number(a.sort ?? 0) - Number(b.sort ?? 0);
    if (diff !== 0) return diff;
    return String(a.name ?? "").localeCompare(String(b.name ?? ""));
  });
}

/**
 * Sort entries honoring manual `sort` first, then hybrid chronological defaults.
 * - Journal: newest-first by `sessionNumber` when `sort` is equal.
 * - Other tabs: alphabetical by effective name when `sort` is equal.
 * @param {Array<object>} entries
 * @param {string} tab
 */
export function sortEntries(entries, tab) {
  return [...entries].sort((a, b) => {
    const sortDiff = Number(a.sort ?? 0) - Number(b.sort ?? 0);
    if (sortDiff !== 0) return sortDiff;
    if (tab === "journal") {
      const sesA = Number(a.flags?.tabData?.sessionNumber ?? 0);
      const sesB = Number(b.flags?.tabData?.sessionNumber ?? 0);
      if (sesA !== sesB) return sesB - sesA;
    }
    return String(a.effectiveName ?? a.name ?? "").localeCompare(
      String(b.effectiveName ?? b.name ?? "")
    );
  });
}

/** Quest groups that close a quest: moving into them asks for confirmation, creating in them is not offered. */
export const CLOSED_QUEST_GROUPS = Object.freeze(["completed", "failed"]);
export { UNCATEGORIZED_KEY };

const ACTIVE_PREFIX = "active:";

/**
 * Group keys of a tab, in display order: its categories (quests: as active groups),
 * then the "No category" group, then closed quests.
 * @param {string} tab
 * @param {Array<{ id: string }>} categories
 * @returns {string[]}
 */
function fixedGroupKeys(tab, categories) {
  if (!isManagedTab(tab)) return [];
  const keys = [...categories.map(c => c.id), UNCATEGORIZED_KEY].map(id => categoryGroupKey(tab, id));
  return tab === "quests" ? [...keys, ...CLOSED_QUEST_GROUPS] : keys;
}

/**
 * The category id behind a group key, or `null` ("No category", closed quests).
 * @param {string} tab
 * @param {string} key
 * @returns {string|null}
 */
export function groupCategoryId(tab, key) {
  if (!isManagedTab(tab)) return null;
  const id = tab === "quests"
    ? (String(key).startsWith(ACTIVE_PREFIX) ? String(key).slice(ACTIVE_PREFIX.length) : null)
    : String(key);
  return id && id !== UNCATEGORIZED_KEY ? id : null;
}

/**
 * Index group key filing an entry under a category (or `UNCATEGORIZED_KEY`).
 * @param {string} tab
 * @param {string} id
 */
export function categoryGroupKey(tab, id) {
  return tab === "quests" ? `${ACTIVE_PREFIX}${id}` : id;
}

/**
 * Whether a group key is the "No category" group of a tab (quests: active ones only).
 * @param {string} tab
 * @param {string} key
 */
export function isUncategorizedKey(tab, key) {
  return key === categoryGroupKey(tab, UNCATEGORIZED_KEY);
}

/**
 * Stable key of the index group an entry belongs to. Keys never come from rendered
 * labels. An entry without a category, or with one missing from the tab's list, files
 * under "No category".
 * @param {{ flags?: { tabData?: object } }} entry
 * @param {string} tab
 * @param {Array<{ id: string }>} [categories]  The tab's live categories.
 * @returns {string}
 */
export function indexGroupKey(entry, tab, categories = defaultCategories(tab)) {
  const td = entry?.flags?.tabData ?? {};
  if (tab === "quests") {
    const status = pick(entry?.effectiveStatus || td.questStatus, QUEST_STATUSES, QUEST_STATUSES[0]);
    if (status !== "active") return status;
  }
  const id = categoryValue(td[MANAGED_CATEGORY_FIELDS[tab]]);
  return categoryGroupKey(tab, id && categories.some(c => c.id === id) ? id : UNCATEGORIZED_KEY);
}

/**
 * `tabData` fields that file an entry under the group `key`, checked against the tab's
 * live categories. "No category" clears the field; quests reopen as active.
 * @param {string} tab
 * @param {string} key
 * @param {Array<{ id: string }>} [categories]  The tab's live categories.
 * @returns {object|null}  `null` when the key is not a valid destination.
 */
export function indexGroupPatch(tab, key, categories = defaultCategories(tab)) {
  if (!isManagedTab(tab)) return null;
  if (tab === "quests" && CLOSED_QUEST_GROUPS.includes(key)) return { questStatus: key };
  const id = groupCategoryId(tab, key);
  if (id ? !categories.some(c => c.id === id) : !isUncategorizedKey(tab, key)) return null;
  const patch = { [MANAGED_CATEGORY_FIELDS[tab]]: id ?? "" };
  return tab === "quests" ? { questStatus: "active", ...patch } : patch;
}

/**
 * New manual order of a tab after placing `entryId` before or after `anchorId`.
 * Positions are resolved by ID against the full (unfiltered) list, so moves made in a
 * filtered or grouped view land next to the sibling the GM saw. With `keyOf`, a move
 * inside one group only permutes that group's own slots, so other groups (and the
 * heading order, which follows each group's first entry) stay where they were.
 * @param {Array<{ id: string }>} list  Entries of the tab in current display order.
 * @param {string} entryId
 * @param {{ anchorId?: string|null, position?: "before"|"after", keyOf?: (entry: object) => string }} [placement]
 * @returns {string[]|null}  Ordered IDs, or `null` when nothing would change.
 */
export function planEntryOrder(list, entryId, { anchorId = null, position = "after", keyOf = null } = {}) {
  const ids = list.map(e => e.id);
  const from = ids.indexOf(entryId);
  if (from < 0 || !anchorId || anchorId === entryId || !ids.includes(anchorId)) return null;
  const placeIn = members => {
    const rest = members.filter(id => id !== entryId);
    rest.splice(rest.indexOf(anchorId) + (position === "before" ? 0 : 1), 0, entryId);
    return rest;
  };

  let next;
  const key = keyOf?.(list[from]);
  if (keyOf && key === keyOf(list.find(e => e.id === anchorId))) {
    const slots = [];
    list.forEach((e, i) => { if (keyOf(e) === key) slots.push(i); });
    const members = placeIn(slots.map(i => ids[i]));
    next = [...ids];
    slots.forEach((slot, i) => { next[slot] = members[i]; });
  } else {
    next = placeIn(ids);
  }
  return next.every((id, i) => id === ids[i]) ? null : next;
}

/**
 * Group entries for the minimal Ember-style left index, in the order of the tab's
 * categories (quests: active groups, then completed and failed), with "No category"
 * after the categories.
 * @param {Array<object>} entries  Entries already filtered for the viewer and sorted.
 * @param {string} tab
 * @param {(key: string) => string} localize
 * @param {{ includeEmpty?: boolean, categories?: Array<{ id: string, label: string|null }>, noneLabel?: string }} [opts]
 *   `includeEmpty` adds empty categories as GM creation targets (never closed quests), and
 *   "No category" when the tab has no categories at all. `categories` is the tab's live list;
 *   `noneLabel` names the "No category" group.
 * @returns {Array<{ key: string, label: string, count: number, items: Array<object>,
 *   closed: boolean, uncategorized: boolean, categoryId: string|null }>}
 */
export function groupEntriesForIndex(entries, tab, localize = k => k, {
  includeEmpty = false, categories = defaultCategories(tab), noneLabel = UNCATEGORIZED_KEY
} = {}) {
  const map = new Map();
  for (const item of entries) {
    const key = indexGroupKey(item, tab, categories);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }

  return fixedGroupKeys(tab, categories)
    .filter(key => map.has(key) || (includeEmpty && (groupCategoryId(tab, key)
      || (isUncategorizedKey(tab, key) && !categories.length))))
    .map(key => {
      const items = map.get(key) ?? [];
      return {
        key,
        label: groupLabel(tab, key, localize, categories, noneLabel),
        count: items.length,
        items,
        closed: tab === "quests" && CLOSED_QUEST_GROUPS.includes(key),
        uncategorized: isUncategorizedKey(tab, key),
        categoryId: groupCategoryId(tab, key)
      };
    });
}

/**
 * Every group an entry of the tab can be moved to, in display order: every category,
 * "No category" (quests: then completed and failed).
 * @param {string} tab
 * @param {(key: string) => string} localize
 * @param {Array<{ id: string, label: string|null }>} [categories]  The tab's live categories.
 * @param {string} [noneLabel]  Name of the "No category" group.
 * @returns {Array<{ key: string, label: string }>}
 */
export function indexGroupDestinations(tab, localize = k => k, categories = defaultCategories(tab), noneLabel = UNCATEGORIZED_KEY) {
  return fixedGroupKeys(tab, categories)
    .map(key => ({ key, label: groupLabel(tab, key, localize, categories, noneLabel) }));
}

function groupLabel(tab, key, localize, categories, noneLabel) {
  if (tab === "quests" && CLOSED_QUEST_GROUPS.includes(key)) return localize(`LOREKEEPER.QuestStatus.${key}`);
  const id = groupCategoryId(tab, key);
  // Active quests need no prefix: closed ones have their own Completed/Failed headings.
  return (id && categoryLabel(tab, id, categories, localize)) ?? noneLabel;
}

/**
 * Resolve effective identity (name, subtitle, image, status) from base metadata
 * plus overrides on REVEALED blocks only (Branch 2.3).
 *
 * @param {{ name: string, flags: object }} entry
 * @param {Array<{ revealed: boolean, sort?: number, overrides?: object }>} blocks
 */
export function resolveEffectiveIdentity(entry, blocks = []) {
  const ordered = sortBlocks(blocks);
  const flags = entry.flags ?? {};
  const result = {
    name: String(entry.name ?? ""),
    subtitle: String(flags.subtitle ?? ""),
    image: String(flags.image ?? ""),
    status: String(flags.status ?? ""),
    hasFutureOverrides: false
  };

  for (const block of ordered) {
    const ov = block.overrides ?? {};
    const hasAny = Boolean(ov.name || ov.subtitle || ov.image || ov.status);
    if (!hasAny) continue;

    if (block.revealed) {
      if (ov.name) result.name = ov.name;
      if (ov.subtitle) result.subtitle = ov.subtitle;
      if (ov.image) result.image = ov.image;
      if (ov.status) result.status = ov.status;
    } else {
      result.hasFutureOverrides = true;
    }
  }

  return result;
}

/**
 * @typedef {{ entry: number, blocks: Array<[string, number]> }} ReadMarker
 *   What a user saw of an entry: the entry reveal revision and, per block page,
 *   the block reveal revision. Both come from the GM clock.
 */

/**
 * The reveal revision a viewer sees: the shared reveal, or a later grant made only to them
 * (Foundry's ownership dialog), so a grant does not show as new to existing readers.
 * @param {unknown} shared              Shared reveal revision.
 * @param {Record<string, number>|undefined} grants  Grant revision per user ID.
 * @param {string} [userId]
 * @returns {number}
 */
export function viewerRevision(shared, grants, userId) {
  const base = Number(shared ?? 0) || 0;
  if (!userId || !grants || typeof grants !== "object") return base;
  return Math.max(base, Number(grants[userId]) || 0);
}

/**
 * Normalize a stored per-entry read value. Older worlds stored a single revision N,
 * read as "entry N and every block revealed up to N".
 * @param {ReadMarker|number|undefined} stored
 * @returns {{ entry: number, blocks: Map<string, number>, fallback: number }}
 */
export function normalizeReadState(stored) {
  if (stored && typeof stored === "object") {
    const blocks = new Map();
    for (const pair of Array.isArray(stored.blocks) ? stored.blocks : []) {
      if (Array.isArray(pair) && pair[0]) blocks.set(String(pair[0]), Number(pair[1]) || 0);
    }
    return { entry: Number(stored.entry) || 0, blocks, fallback: 0 };
  }
  const legacy = Number(stored) || 0;
  return { entry: legacy, blocks: new Map(), fallback: legacy };
}

/**
 * Combine a stored read value with a newly seen marker, keeping the highest revision
 * per part so reads never go backwards.
 * @param {ReadMarker|number|undefined} stored
 * @param {ReadMarker} seen
 * @returns {{ marker: ReadMarker, changed: boolean }}
 */
export function mergeReadMarker(stored, seen) {
  const state = normalizeReadState(stored);
  let changed = typeof stored !== "object" || stored === null;
  const entry = Math.max(state.entry, Number(seen?.entry) || 0);
  if (entry !== state.entry) changed = true;
  const blocks = new Map(state.blocks);
  for (const [id, rev] of seen?.blocks ?? []) {
    const value = Number(rev) || 0;
    const prior = blocks.get(id) ?? state.fallback;
    if (value > prior || !blocks.has(id)) {
      blocks.set(id, Math.max(value, prior));
      changed = true;
    }
  }
  return { marker: { entry, blocks: [...blocks] }, changed };
}

/**
 * Case-insensitive search across entry metadata and visible blocks.
 * @param {object} entryView
 * @param {string} query
 * @param {{ extra?: string[] }} [opts]  Resolved labels shown for the entry (e.g. its category).
 * @returns {boolean}
 */
export function matchesSearch(entryView, query, { extra = [] } = {}) {
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) return true;

  const haystack = [
    entryView.effectiveName,
    entryView.isGM !== false ? entryView.name : null,
    entryView.effectiveSubtitle,
    entryView.flags?.firstImpression,
    entryView.flags?.encounterNote,
    ...(entryView.flags?.tags ?? []),
    ...(entryView.flags?.prepTags ?? []),
    entryView.flags?.tabData?.chapter,
    entryView.flags?.tabData?.giverName,
    entryView.flags?.tabData?.location,
    ...(entryView.blocks ?? []).map(b => `${b.name} ${stripHtml(b.content)}`),
    ...extra
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return haystack.includes(needle);
}

/**
 * Project raw entry data into the view model shown to a given viewer.
 * This is the single place where GM-only data is stripped for players, so it is
 * kept pure and covered by tests.
 *
 * NOTE: this is a presentation filter, not a confidentiality boundary. Foundry
 * sends every JournalEntry (and its pages) to every connected client.
 *
 * @param {{
 *   id: string, uuid?: string, name: string, sort?: number,
 *   revealed: boolean, visible: boolean, flags: object,
 *   grants?: Record<string, number>,
 *   pages: Array<{
 *     id: string, name: string, sort?: number, revealed: boolean, visible: boolean,
 *     system?: object, grants?: Record<string, number>
 *   }>
 * }} raw
 *   `grants` maps user IDs to the revision at which a native ownership grant reached them.
 * @param {{ isGM: boolean, userId?: string, readState?: ReadMarker|number, stripSecrets?: (html: string) => string }} viewer
 *   `readState` is what this viewer last saw of the entry (see `normalizeReadState`); `userId`
 *   picks this viewer's grants.
 *   `stripSecrets` removes unrevealed secrets from player content; the client passes a DOM-based
 *   version with Foundry's own selector, the default is a dependency-free fallback for Node.
 */
export function projectEntryView(raw, {
  isGM,
  userId,
  readState,
  stripSecrets = stripSecretSections,
  sanitizeEnrichers = null
}) {
  const flags = normalizeEntryFlags(raw.flags ?? {}, raw.flags?.tab);
  const entryRevealedAt = viewerRevision(flags.entryRevealedAt, raw.grants, userId);
  const read = normalizeReadState(readState);

  const blocks = sortBlocks(
    (raw.pages ?? [])
      .filter(p => isGM || p.visible)
      .map(p => {
        const sys = p.system ?? {};
        const revealedAt = viewerRevision(sys.revealedAt, p.grants, userId);
        const rawContent = String(sys.content ?? "");
        const playerContent = sanitizeEnrichers
          ? String(sanitizeEnrichers(String(stripSecrets(rawContent))))
          : String(stripSecrets(rawContent));
        return {
          id: p.id,
          name: String(p.name ?? ""),
          sort: Number(p.sort ?? 0),
          // A player only gets blocks they can see, including ones shared with them alone.
          revealed: isGM ? Boolean(p.revealed) : true,
          sharedWith: isGM && !p.revealed ? [...(p.sharedWith ?? [])] : [],
          isNew: Boolean(isGM ? p.revealed : p.visible) && revealedAt > (read.blocks.get(p.id) ?? read.fallback),
          inGameDate: String(sys.inGameDate ?? ""),
          revealedAt,
          content: isGM ? rawContent : playerContent,
          overrides: {
            name: text(sys.overrides?.name),
            subtitle: text(sys.overrides?.subtitle),
            image: text(sys.overrides?.image),
            status: text(sys.overrides?.status)
          }
        };
      })
  );

  // Players only resolve identity from blocks they can see.
  const identity = resolveEffectiveIdentity(
    { name: raw.name, flags },
    blocks
  );

  // Unread follows what this viewer can see: the entry reveal plus each visible block's
  // reveal, tracked per block so a block shown only to someone else does not flag the
  // entry for everyone, and an older block granted later still counts as new.
  const seenBlocks = blocks.filter(b => b.revealed && b.revealedAt > 0);
  const readMarker = { entry: entryRevealedAt, blocks: seenBlocks.map(b => [b.id, b.revealedAt]) };
  const revision = seenBlocks.reduce((max, b) => Math.max(max, b.revealedAt), entryRevealedAt);
  const entryVisible = Boolean(isGM ? raw.revealed : raw.visible);

  const tabData = structuredClone(flags.tabData);
  if (!isGM && Array.isArray(tabData.objectives)) {
    tabData.objectives = tabData.objectives.filter(o => o.revealed);
  }
  if (!isGM && Array.isArray(tabData.traits)) {
    tabData.traits = tabData.traits.filter(t => t.revealed);
  }

  return {
    id: raw.id,
    uuid: raw.uuid ?? "",
    isGM: Boolean(isGM),
    name: String(raw.name ?? ""),
    sort: Number(raw.sort ?? 0),
    revealed: Boolean(isGM ? raw.revealed : raw.visible),
    sharedWith: isGM && !raw.revealed ? [...(raw.sharedWith ?? [])] : [],
    revision,
    readMarker,
    unread: entryVisible && (entryRevealedAt > read.entry || blocks.some(b => b.isNew)),
    flags: { ...flags, prepTags: isGM ? flags.prepTags : [], tabData },
    effectiveName: identity.name,
    effectiveSubtitle: identity.subtitle,
    effectiveImage: identity.image,
    effectiveStatus: identity.status,
    hasFutureOverrides: isGM && identity.hasFutureOverrides,
    blocks
  };
}
