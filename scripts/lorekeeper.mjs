import {
  BLOCK_PAGE_TYPE,
  DEFAULT_THEME_ID,
  DISPLAY_MODES,
  LANGUAGE_MODES,
  MODULE_ID,
  SETTINGS
} from "./constants.mjs";
import { LorekeeperBlockModel } from "./data/block-model.mjs";
import {
  getRootFolderId,
  getUnreadCounts,
  isCodexJournal
} from "./data/repository.mjs";
import { localize, syncWorldLanguage } from "./i18n.mjs";
import { themeRegistry } from "./themes/registry.mjs";
import { registerSocket } from "./socket.mjs";
import { LorekeeperApp } from "./apps/codex-app.mjs";
import { LorekeeperBlockPageSheet } from "./apps/block-page-sheet.mjs";
import { clearDemoData, seedDemoData } from "./data/demo-seed.mjs";

let appInstance = null;

function getApp() {
  appInstance ??= new LorekeeperApp();
  return appInstance;
}

export function toggleLorekeeper() {
  const app = getApp();
  if (app.rendered) app.close();
  else app.render({ force: true });
}

function updateControlBadge() {
  const btn = document.querySelector("[data-tool='lorekeeper']");
  if (!btn) return;
  const { total } = getUnreadCounts();
  btn.classList.toggle("has-unread", total > 0);
  btn.dataset.unreadCount = total > 0 ? String(total) : "";
}

Hooks.once("init", () => {
  // Register custom JournalEntryPage subtype DataModel and its native journal sheet
  CONFIG.JournalEntryPage.dataModels[BLOCK_PAGE_TYPE] = LorekeeperBlockModel;
  foundry.applications.apps.DocumentSheetConfig.registerSheet(
    JournalEntryPage,
    MODULE_ID,
    LorekeeperBlockPageSheet,
    { types: [BLOCK_PAGE_TYPE], makeDefault: true, label: "LOREKEEPER.Sheets.Block" }
  );

  // Register Handlebars helper that honors the GM's world language setting
  Handlebars.registerHelper("lkLocalize", key => localize(key));

  // Allow third-party modules to register additional Lorekeeper themes
  Hooks.callAll("lorekeeper.registerThemes", themeRegistry);

  // Module settings
  game.settings.register(MODULE_ID, SETTINGS.LANGUAGE, {
    name: "LOREKEEPER.Settings.LanguageName",
    hint: "LOREKEEPER.Settings.LanguageHint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      [LANGUAGE_MODES.AUTO]: "LOREKEEPER.Settings.LanguageAuto",
      [LANGUAGE_MODES.PT_BR]: "LOREKEEPER.Settings.LanguagePtBr",
      [LANGUAGE_MODES.EN]: "LOREKEEPER.Settings.LanguageEn"
    },
    default: LANGUAGE_MODES.AUTO,
    onChange: async () => {
      await syncWorldLanguage();
      if (appInstance?.rendered) appInstance.render({ force: true });
    }
  });

  game.settings.register(MODULE_ID, SETTINGS.THEME, {
    name: "LOREKEEPER.Settings.ThemeName",
    hint: "LOREKEEPER.Settings.ThemeHint",
    scope: "world",
    config: true,
    type: String,
    choices: themeRegistry.getChoices(),
    default: DEFAULT_THEME_ID,
    onChange: () => appInstance?.rendered && appInstance.render({ force: true })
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
    default: DISPLAY_MODES.FULLSCREEN,
    onChange: () => appInstance?.rendered && appInstance.render({ force: true })
  });

  game.settings.register(MODULE_ID, SETTINGS.HIDE_FOLDER_GM, {
    name: "LOREKEEPER.Settings.HideFolderGmName",
    hint: "LOREKEEPER.Settings.HideFolderGmHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => ui.journal?.render()
  });

  game.settings.register(MODULE_ID, SETTINGS.DISCOVERY_SOUND, {
    name: "LOREKEEPER.Settings.DiscoverySoundName",
    hint: "LOREKEEPER.Settings.DiscoverySoundHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });

  // Keybinding: Shift + C
  game.keybindings.register(MODULE_ID, "toggleCodex", {
    name: "LOREKEEPER.Controls.Open",
    editable: [{ key: "KeyC", modifiers: ["Shift"] }],
    onDown: () => {
      toggleLorekeeper();
      return true;
    }
  });

  // Expose public module API
  const mod = game.modules.get(MODULE_ID);
  if (mod) {
    mod.api = {
      themes: themeRegistry,
      open: () => getApp().render({ force: true }),
      openEntry: (tab, entryId) => getApp().openEntry(tab, entryId),
      toggle: toggleLorekeeper,
      seedDemoData,
      clearDemoData
    };
  }
});

// Add Scene Control button under Notes (Foundry v13/v14 object format + array fallback)
Hooks.on("getSceneControlButtons", controls => {
  const toolDef = {
    name: "lorekeeper",
    title: "LOREKEEPER.Controls.Open",
    icon: "fa-solid fa-book-atlas",
    order: 99,
    button: true,
    visible: true,
    onChange: () => toggleLorekeeper(),
    onClick: () => toggleLorekeeper()
  };

  if (Array.isArray(controls)) {
    const notes = controls.find(c => c.name === "notes");
    if (notes) notes.tools.push(toolDef);
  } else if (controls?.notes?.tools) {
    controls.notes.tools.lorekeeper = toolDef;
  }
});

Hooks.on("renderSceneControls", () => {
  updateControlBadge();
});

// Hide managed Lorekeeper folder from native Journal sidebar for players (and optionally GM)
Hooks.on("renderJournalDirectory", (_app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;
  const shouldHide = !game.user?.isGM || game.settings.get(MODULE_ID, SETTINGS.HIDE_FOLDER_GM);
  if (!shouldHide) return;

  const folderId = getRootFolderId();
  if (!folderId) return;
  const el = root.querySelector(`.folder[data-folder-id="${folderId}"]`);
  if (el) el.style.display = "none";
});

// Live refresh on document mutations
for (const hookName of ["createJournalEntry", "updateJournalEntry", "deleteJournalEntry"]) {
  Hooks.on(hookName, doc => {
    if (!isCodexJournal(doc)) return;
    appInstance?.refreshFromHook();
    updateControlBadge();
  });
}

for (const hookName of ["createJournalEntryPage", "updateJournalEntryPage", "deleteJournalEntryPage"]) {
  Hooks.on(hookName, page => {
    if (page.type !== BLOCK_PAGE_TYPE) return;
    appInstance?.refreshFromHook();
    updateControlBadge();
  });
}

Hooks.on("updateUser", user => {
  if (user.id === game.user?.id) updateControlBadge();
});

Hooks.once("ready", async () => {
  await syncWorldLanguage();
  registerSocket((tab, entryId) => getApp().openEntry(tab, entryId));
  updateControlBadge();
  console.log(`${MODULE_ID} | Lorekeeper v0.1 ready.`);
});
