import {
  CHARACTER_DISPOSITIONS,
  CHARACTER_STATUSES,
  DISCOVERY_CATEGORIES,
  IMAGE_MODES,
  QUEST_PRIORITIES,
  QUEST_STATUSES,
  TABS,
  THREAT_STATUSES,
  THREAT_TYPES
} from "../constants.mjs";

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
        priority: QUEST_PRIORITIES[0],
        questStatus: QUEST_STATUSES[0],
        giverName: "",
        objectives: []
      };
    case "discoveries":
      return { subCategory: DISCOVERY_CATEGORIES[0], isHandout: false };
    case "threats":
      return {
        threatType: THREAT_TYPES[0],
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
  const defaultStatus = tab === "characters"
    ? CHARACTER_STATUSES[0]
    : tab === "threats"
      ? THREAT_STATUSES[0]
      : tab === "quests"
        ? QUEST_STATUSES[0]
        : "";

  const baseTabData = defaultTabData(tab);
  const mergedTabData = { ...baseTabData, ...(raw.tabData ?? {}) };
  if (tab === "quests" && !Array.isArray(mergedTabData.objectives)) mergedTabData.objectives = [];
  if (tab === "threats" && !Array.isArray(mergedTabData.traits)) mergedTabData.traits = [];

  return {
    schemaVersion: 1,
    isCodexEntry: true,
    tab,
    status: String(raw.status ?? defaultStatus),
    subtitle: String(raw.subtitle ?? ""),
    firstImpression: String(raw.firstImpression ?? ""),
    encounterNote: String(raw.encounterNote ?? ""),
    image: String(raw.image ?? ""),
    imageCredit: String(raw.imageCredit ?? ""),
    imageMode,
    tags: parseTagList(raw.tags ?? []),
    prepTags: parseTagList(raw.prepTags ?? []),
    lastRevealedAt: Number(raw.lastRevealedAt ?? 0) || 0,
    tabData: mergedTabData
  };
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

/**
 * Group entries for the minimal Ember-style left index.
 * @param {Array<object>} entries
 * @param {string} tab
 * @param {(key: string) => string} localize
 * @returns {Array<{ key: string, label: string, count: number, items: Array<object> }>}
 */
export function groupEntriesForIndex(entries, tab, localize = k => k) {
  const map = new Map();
  const push = (key, label, item) => {
    if (!map.has(key)) map.set(key, { key, label, items: [] });
    map.get(key).items.push(item);
  };

  for (const item of entries) {
    const td = item.flags?.tabData ?? {};
    if (tab === "characters") {
      const aff = String(td.affiliation ?? "").trim();
      const label = aff || localize("LOREKEEPER.Groups.Unaffiliated");
      push(label.toLowerCase(), label, item);
    } else if (tab === "threats") {
      const type = td.threatType || "antagonist";
      push(type, localize(`LOREKEEPER.ThreatType.${type}`), item);
    } else if (tab === "discoveries") {
      const cat = td.subCategory || "places";
      push(cat, localize(`LOREKEEPER.DiscoveryCategory.${cat}`), item);
    } else if (tab === "quests") {
      const st = td.questStatus || "active";
      if (st === "active") {
        const prio = td.priority || "main";
        push(`active-${prio}`, localize(`LOREKEEPER.QuestPriority.${prio}`), item);
      } else {
        push(st, localize(`LOREKEEPER.QuestStatus.${st}`), item);
      }
    } else {
      const act = String(td.act || td.chapter || "").trim();
      const label = act || localize("LOREKEEPER.Groups.Chronicle");
      push(label.toLowerCase(), label, item);
    }
  }

  return [...map.values()].map(g => ({
    ...g,
    count: g.items.length
  }));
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
 * Determine whether an entry is unread for a given user read-map.
 * @param {number} lastRevealedAt
 * @param {Record<string, number>} userLastRead
 * @param {string} entryId
 * @returns {boolean}
 */
export function isEntryUnread(lastRevealedAt, userLastRead, entryId) {
  const rev = Number(lastRevealedAt ?? 0);
  if (rev <= 0) return false;
  const readAt = Number(userLastRead?.[entryId] ?? 0);
  return rev > readAt;
}

/**
 * Case-insensitive search across entry metadata and visible blocks.
 * @param {object} entryView
 * @param {string} query
 * @returns {boolean}
 */
export function matchesSearch(entryView, query) {
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) return true;

  const haystack = [
    entryView.effectiveName,
    entryView.name,
    entryView.effectiveSubtitle,
    entryView.flags?.firstImpression,
    entryView.flags?.encounterNote,
    ...(entryView.flags?.tags ?? []),
    ...(entryView.flags?.prepTags ?? []),
    entryView.flags?.tabData?.act,
    entryView.flags?.tabData?.chapter,
    entryView.flags?.tabData?.giverName,
    entryView.flags?.tabData?.affiliation,
    entryView.flags?.tabData?.location,
    ...(entryView.blocks ?? []).map(b => `${b.name} ${stripHtml(b.content)}`)
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return haystack.includes(needle);
}
