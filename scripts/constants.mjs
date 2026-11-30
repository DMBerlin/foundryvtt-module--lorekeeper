export const MODULE_ID = "lorekeeper";
export const SOCKET_NAME = `module.${MODULE_ID}`;
export const BLOCK_PAGE_TYPE = `${MODULE_ID}.block`;
/** User flag holding `{ [entryId]: revision }` of what each player has seen. */
export const READ_FLAG = "readRevisions";
/** Pre-revision read map (player clock timestamps); dropped on load, see `dropLegacyReadState`. */
export const LEGACY_READ_FLAG = "lastRead";
export const ROOT_FOLDER_NAME = "Lorekeeper";

export const TABS = Object.freeze([
  "journal",
  "quests",
  "discoveries",
  "threats",
  "characters"
]);

export const TAB_ICONS = Object.freeze({
  journal: "fa-solid fa-book",
  quests: "fa-solid fa-exclamation",
  discoveries: "fa-solid fa-map",
  threats: "fa-solid fa-skull",
  characters: "fa-solid fa-crown"
});

export const IMAGE_MODES = Object.freeze(["portrait", "medallion", "banner"]);

export const QUEST_PRIORITIES = Object.freeze(["main", "side"]);
export const QUEST_STATUSES = Object.freeze(["active", "completed", "failed"]);
export const OBJECTIVE_STATUSES = Object.freeze(["active", "completed", "failed"]);

export const DISCOVERY_CATEGORIES = Object.freeze([
  "places",
  "factions",
  "lore",
  "relics",
  "documents"
]);

export const THREAT_TYPES = Object.freeze([
  "antagonist",
  "creature",
  "faction",
  "phenomenon"
]);

export const THREAT_STATUSES = Object.freeze([
  "active",
  "defeated",
  "fled",
  "unknown"
]);

export const CHARACTER_STATUSES = Object.freeze([
  "alive",
  "missing",
  "deceased",
  "unknown"
]);

export const CHARACTER_DISPOSITIONS = Object.freeze([
  "ally",
  "neutral",
  "wary",
  "hostile",
  "unknown"
]);

export const DEFAULT_THEME_ID = "clay-ember";

export const DISPLAY_MODES = Object.freeze({
  FULLSCREEN: "fullscreen",
  OVERLAY: "overlay"
});

export const SETTINGS = Object.freeze({
  LANGUAGE: "language",
  THEME: "theme",
  DISPLAY_MODE: "displayMode",
  HIDE_FOLDER_GM: "hideFolderGm",
  DISCOVERY_SOUND: "discoverySound",
  OPEN_SOUND: "openSound",
  /** Hidden world settings holding each managed tab's categories (Trunk 6.6). */
  CATEGORIES: Object.freeze({
    journal: "categoriesJournal",
    quests: "categoriesQuests",
    discoveries: "categoriesDiscoveries",
    threats: "categoriesThreats",
    characters: "categoriesCharacters"
  })
});

export const LANGUAGE_MODES = Object.freeze({
  AUTO: "auto",
  PT_BR: "pt-BR",
  EN: "en"
});
