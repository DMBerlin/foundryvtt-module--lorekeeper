export const MODULE_ID = "lorekeeper";
export const SOCKET_NAME = `module.${MODULE_ID}`;
export const BLOCK_PAGE_TYPE = `${MODULE_ID}.block`;

export const TABS = Object.freeze([
  "journal",
  "quests",
  "discoveries",
  "threats",
  "characters"
]);

export const DEFAULT_THEME_ID = "clay-ember";

export const DISPLAY_MODES = Object.freeze({
  FULLSCREEN: "fullscreen",
  OVERLAY: "overlay"
});

export const SETTINGS = Object.freeze({
  THEME: "theme",
  DISPLAY_MODE: "displayMode",
  HIDE_FOLDER_GM: "hideFolderGm",
  DISCOVERY_SOUND: "discoverySound"
});
