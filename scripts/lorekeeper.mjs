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
  dropLegacyReadState,
  getEntryById,
  getRootFolderId,
  getUnreadCounts,
  isCodexJournal,
  forgetViewers,
  noteViewers,
  rememberAllViewers,
  stampNativeGrant
} from "./data/repository.mjs";
import { localize, syncWorldLanguage } from "./i18n.mjs";
import { themeRegistry } from "./themes/registry.mjs";
import { preloadOpenSound } from "./audio.mjs";
import { registerSocket } from "./socket.mjs";
import { LorekeeperApp } from "./apps/codex-app.mjs";
import { LorekeeperBlockPageSheet } from "./apps/block-page-sheet.mjs";
import { LorekeeperCategoryManager } from "./apps/category-manager.mjs";
import { LorekeeperEntryEditor } from "./apps/entry-editor.mjs";
import { defaultCategories, MANAGED_CATEGORY_TABS } from "./data/categories.mjs";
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

/**
 * Whether a framed window in the main browser window is open that the core
 * "dismiss" keybinding would close first. Mirrors ClientKeybindings#closeApplications.
 */
function hasDismissableWindow() {
  // ui.windows is the AppV1 registry; core's own dismiss handler still closes it until v16.
  if (Object.keys(ui.windows ?? {}).length) return true;
  const CameraPopout = foundry.applications.apps.av?.CameraPopout;
  for (const app of foundry.applications.instances.values()) {
    if (!app.hasFrame || !app.rendered) continue;
    if (CameraPopout && app instanceof CameraPopout) continue;
    if (app.window?.windowId === app.id) continue;
    if (app.element?.ownerDocument.defaultView !== window) continue;
    return true;
  }
  return false;
}

/**
 * Whether core's layer dismiss step would consume ESC: a token/region placement or
 * movement plan in progress, or (for GMs) controlled placeables on the active layer
 * (see TokenLayer#_onDismissKey, PlaceablesLayer#_onDismissKey). Checked without side
 * effects. Only relevant in overlay mode: in fullscreen the codex covers the canvas.
 */
function hasCanvasDismissal() {
  if (!canvas?.ready || game.view !== "game") return false;
  const mode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE);
  if (mode !== DISPLAY_MODES.OVERLAY) return false;
  // Core only asks the active layer, so mirror its branches instead of scanning every layer.
  const layer = canvas.activeLayer;
  const { PlaceablesLayer, RegionLayer, TokenLayer } = foundry.canvas.layers;
  if (layer instanceof TokenLayer) {
    if (layer._placementContext || canvas.regions?._placementContext || layer._movementPlanningContext) return true;
  } else if (layer instanceof RegionLayer && layer._placementContext) {
    return true;
  }
  return Boolean(game.user.isGM && layer instanceof PlaceablesLayer && layer.controlled.length > 0);
}

/**
 * ESC closes the codex, but only when the core dismiss handler would otherwise
 * fall through to opening the main menu (no drag, menu, context menu, tour, window
 * or, in overlay mode, canvas object/placement to dismiss).
 * @param {KeyboardEventContext} context
 */
function onDismissCodex(context) {
  if (!appInstance?.rendered) return false;
  if ((context?.event?.view ?? window) !== window) return false;
  if (canvas?.currentMouseManager || ui.menu?.rendered || ui.context?.element) return false;
  if (foundry.nue?.Tour?.tourInProgress || hasDismissableWindow() || hasCanvasDismissal()) return false;
  appInstance.close();
  return true;
}

function renderControlBadge() {
  const btn = document.querySelector("[data-tool='lorekeeper']");
  if (!btn) return;
  const { total } = getUnreadCounts();
  btn.classList.toggle("has-unread", total > 0);
  btn.dataset.unreadCount = total > 0 ? String(total) : "";
}

const updateControlBadge = foundry.utils.debounce(renderControlBadge, 50);

/** Category usage counts follow entry changes. */
const refreshManagers = foundry.utils.debounce(() => LorekeeperCategoryManager.refreshAll(), 100);

/** A tab's categories changed (any client): refresh the codex, its managers and open editors. */
function onCategoriesChanged(tab) {
  appInstance?.refreshFromHook();
  LorekeeperCategoryManager.refreshAll();
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof LorekeeperEntryEditor && app.tab === tab) app.refreshCategories();
  }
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
      // Never forced: a forced refresh queued right after a close would reopen the codex.
      if (appInstance?.rendered) appInstance.render();
      LorekeeperCategoryManager.refreshAll();
      // Built-in category names are localized in the entry editor's select.
      for (const app of foundry.applications.instances.values()) {
        if (app instanceof LorekeeperEntryEditor) app.refreshCategories();
      }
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
    onChange: () => appInstance?.rendered && appInstance.render()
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
    onChange: () => appInstance?.rendered && appInstance.render()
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

  game.settings.register(MODULE_ID, SETTINGS.OPEN_SOUND, {
    name: "LOREKEEPER.Settings.OpenSoundName",
    hint: "LOREKEEPER.Settings.OpenSoundHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: value => value && preloadOpenSound()
  });

  // Managed categories (Trunk 6.6): world-scoped, so only GMs can write them; edited in the codex.
  for (const tab of MANAGED_CATEGORY_TABS) {
    game.settings.register(MODULE_ID, SETTINGS.CATEGORIES[tab], {
      scope: "world",
      config: false,
      type: Object,
      default: { list: defaultCategories(tab), axis: null },
      onChange: () => onCategoriesChanged(tab)
    });
  }

  // Shift+L: Shift+C belongs to core.focusChat (PRIORITY) in v14.
  game.keybindings.register(MODULE_ID, "toggleCodex", {
    name: "LOREKEEPER.Controls.Open",
    editable: [{ key: "KeyL", modifiers: ["Shift"] }],
    onDown: () => {
      toggleLorekeeper();
      return true;
    }
  });

  game.keybindings.register(MODULE_ID, "closeCodex", {
    name: "LOREKEEPER.Controls.Close",
    editable: [{ key: "Escape" }],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    onDown: onDismissCodex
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

// Scene Control button under Notes. Button tools only exist while a scene canvas
// is ready; the Shift+L keybinding works everywhere.
Hooks.on("getSceneControlButtons", controls => {
  const notes = controls.notes;
  if (!notes?.tools) return;
  notes.tools.lorekeeper = {
    name: "lorekeeper",
    title: "LOREKEEPER.Controls.Open",
    icon: "fa-solid fa-book-atlas",
    order: 99,
    button: true,
    visible: true,
    onChange: () => toggleLorekeeper()
  };
});

Hooks.on("renderSceneControls", () => renderControlBadge());

// Hide managed Lorekeeper folder from native Journal sidebar for players (and optionally GM)
Hooks.on("renderJournalDirectory", (_app, root) => {
  const shouldHide = !game.user?.isGM || game.settings.get(MODULE_ID, SETTINGS.HIDE_FOLDER_GM);
  if (!shouldHide) return;

  const folderId = getRootFolderId();
  if (!folderId) return;
  const el = root.querySelector(`.folder[data-folder-id="${folderId}"]`);
  if (el) el.classList.add("lk-hidden-folder");
});

// Blocks created from Foundry's native Journal sheet inherit parent ownership by default;
// lock them so drafts inside an already-revealed entry never leak immediately.
Hooks.on("preCreateJournalEntryPage", (page, data) => {
  if (page.type !== BLOCK_PAGE_TYPE) return;
  const defaultOwn = data?.ownership?.default;
  if (defaultOwn === undefined || defaultOwn === CONST.DOCUMENT_OWNERSHIP_LEVELS.INHERIT) {
    page.updateSource({ "ownership.default": CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE });
  }
});

// Live refresh on document mutations
for (const hookName of ["createJournalEntry", "updateJournalEntry", "deleteJournalEntry"]) {
  Hooks.on(hookName, doc => {
    if (!isCodexJournal(doc)) return;
    appInstance?.refreshFromHook();
    refreshManagers();
    updateControlBadge();
  });
}

// Native ownership grants (Foundry's ownership dialog) get a reveal revision for the users
// who gained access. Every GM client follows who can see what; the GM who made the change stamps it.
for (const documentName of ["JournalEntry", "JournalEntryPage"]) {
  Hooks.on(`create${documentName}`, doc => noteViewers(doc));
  Hooks.on(`delete${documentName}`, doc => forgetViewers(doc));
  Hooks.on(`update${documentName}`, (doc, changes, _options, userId) => {
    const granted = noteViewers(doc);
    if (userId !== game.user?.id) return;
    stampNativeGrant(doc, changes, granted, { silent: appInstance?.silentMode })
      .catch(err => console.error(`${MODULE_ID} | Failed to stamp ownership grant`, err));
  });
}
for (const hookName of ["createUser", "updateUser", "deleteUser"]) Hooks.on(hookName, () => rememberAllViewers());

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
  registerSocket({
    openEntry: (tab, entryId) => getApp().openEntry(tab, entryId),
    resolveEntry: entryId => getEntryById(entryId)
  });
  await syncWorldLanguage();
  rememberAllViewers();
  await dropLegacyReadState().catch(err => console.error(`${MODULE_ID} | Failed to drop legacy read state`, err));
  updateControlBadge();
  preloadOpenSound();
  console.log(`${MODULE_ID} | Lorekeeper v${game.modules.get(MODULE_ID)?.version ?? "?"} ready.`);
});
