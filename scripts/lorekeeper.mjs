import {
  BLOCK_PAGE_TYPE,
  DEFAULT_THEME_ID,
  DISPLAY_MODES,
  MODULE_ID,
  SETTINGS
} from "./constants.mjs";
import { LorekeeperBlockModel } from "./data/block-model.mjs";
import { themeRegistry } from "./themes/registry.mjs";

Hooks.once("init", () => {
  // Register custom JournalEntryPage subtype DataModel
  CONFIG.JournalEntryPage.dataModels[BLOCK_PAGE_TYPE] = LorekeeperBlockModel;

  // Allow third-party modules to register additional Lorekeeper themes
  Hooks.callAll("lorekeeper.registerThemes", themeRegistry);

  // Module settings
  game.settings.register(MODULE_ID, SETTINGS.THEME, {
    name: "LOREKEEPER.Settings.ThemeName",
    hint: "LOREKEEPER.Settings.ThemeHint",
    scope: "world",
    config: true,
    type: String,
    choices: themeRegistry.getChoices(),
    default: DEFAULT_THEME_ID
  });

  game.settings.register(MODULE_ID, SETTINGS.DISPLAY_MODE, {
    name: "LOREKEEPER.Settings.DisplayModeName",
    hint: "LOREKEEPER.Settings.DisplayModeHint",
    scope: "client",
    config: true,
    type: String,
    choices: {
      [DISPLAY_MODES.FULLSCREEN]: "LOREKEEPER.Settings.DisplayModeFullscreen",
      [DISPLAY_MODES.OVERLAY]: "LOREKEEPER.Settings.DisplayModeOverlay"
    },
    default: DISPLAY_MODES.FULLSCREEN
  });

  game.settings.register(MODULE_ID, SETTINGS.HIDE_FOLDER_GM, {
    name: "LOREKEEPER.Settings.HideFolderGmName",
    hint: "LOREKEEPER.Settings.HideFolderGmHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  game.settings.register(MODULE_ID, SETTINGS.DISCOVERY_SOUND, {
    name: "LOREKEEPER.Settings.DiscoverySoundName",
    hint: "LOREKEEPER.Settings.DiscoverySoundHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });

  // Expose public module API
  const mod = game.modules.get(MODULE_ID);
  if (mod) {
    mod.api = {
      themes: themeRegistry
    };
  }
});

Hooks.once("ready", () => {
  console.log(`${MODULE_ID} | Lorekeeper initialized.`);
});
