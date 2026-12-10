import {
  DISPLAY_MODES,
  MODULE_ID,
  SETTINGS,
  TABS,
  TAB_ICONS
} from "../constants.mjs";
import {
  categoryGroupKey,
  CLOSED_QUEST_GROUPS,
  groupEntriesForIndex,
  indexGroupDestinations,
  indexGroupKey
} from "../data/helpers.mjs";
import { CATEGORY_DIALOG_CLASS, categoryLabel, distinctLabels, isManagedTab } from "../data/categories.mjs";
import {
  CategoryGoneError,
  createCategory,
  createEntry,
  cycleQuestObjective,
  deleteBlock,
  deleteEntry,
  getCategories,
  getCategoryAxis,
  getEntries,
  getEntryById,
  getUnreadCounts,
  hideBlockFromAll,
  hideEntryFromAll,
  markEntryRead,
  moveEntry,
  renameCategoryOf,
  reorderBlock,
  resolveGroupPatch,
  setBlockRevealed,
  setEntryRevealed,
  toggleBlockSecret,
  toggleSubItemRevealed
} from "../data/repository.mjs";
import { LorekeeperEditorBase } from "./editor-base.mjs";
import { LorekeeperEntryEditor } from "./entry-editor.mjs";
import { LorekeeperBlockEditor } from "./block-editor.mjs";
import { LorekeeperCategoryManager, notifyCategoryError, promptCategoryName } from "./category-manager.mjs";
import { format, hasKey, localize } from "../i18n.mjs";
import { holdKeyUntilRelease, runModuleBinding } from "../keyboard.mjs";
import { applyTheme } from "../themes/registry.mjs";
import { isChimeSounding, playOpenSound } from "../audio.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const ART_PILLAR_TABS = new Set(["discoveries", "threats", "characters"]);
/** Workspace regions covered by the fullscreen codex; windows and notifications stay usable. */
const COVERED_REGIONS = ["interface", "hud", "board", "camera-views", "pause"];

/** `data-*` keys that, with `data-action`, identify a control across re-renders. */
const FOCUS_KEYS = [["blockId", "block-id"], ["itemId", "item-id"], ["entryId", "entry-id"], ["groupKey", "group-key"], ["tab", "tab"]];
/** Id of the inline quick-create field, so core restores its focus across re-renders. */
const QUICK_CREATE_ID = "lorekeeper-codex-quick-create";

const ALL_PARTS = ["header", "sidebar", "detail"];
/** Body parts that play the tab entrance (Trunk 7.2); the header never animates. */
const BODY_PARTS = ["sidebar", "detail"];
/** Body entrances; each class is also the name of its keyframes. */
const PAGE_ENTER_CLASS = "lk-page-enter";
const CODEX_RISE_CLASS = "lk-codex-rise";
const BODY_ENTRANCES = [PAGE_ENTER_CLASS, CODEX_RISE_CLASS];
/** Whole-codex fade on opening (Trunk 7.3); also the name of its keyframes. */
const CODEX_OPEN_CLASS = "lk-codex-open";
const REFRESH_DEBOUNCE_MS = 50;

/**
 * Enrich block HTML relative to its page so relative links and secrets resolve natively.
 * @param {string} html
 * @param {JournalEntryPage|null} page
 * @param {boolean} showSecrets
 */
function enrichHtml(html, page, showSecrets) {
  return foundry.applications.ux.TextEditor.implementation.enrichHTML(String(html ?? ""), {
    relativeTo: page ?? undefined,
    secrets: showSecrets
  });
}

export class LorekeeperApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "lorekeeper-codex",
    classes: ["lorekeeper-app"],
    tag: "div",
    window: {
      frame: false,
      positioned: false
    },
    actions: {
      closeCodex: LorekeeperApp.#onClose,
      selectTab: LorekeeperApp.#onSelectTab,
      selectEntry: LorekeeperApp.#onSelectEntry,
      toggleSearch: LorekeeperApp.#onToggleSearch,
      toggleSilentMode: LorekeeperApp.#onToggleSilentMode,
      togglePlayerPreview: LorekeeperApp.#onTogglePlayerPreview,
      newEntry: LorekeeperApp.#onNewEntry,
      editEntry: LorekeeperApp.#onEditEntry,
      deleteEntry: LorekeeperApp.#onDeleteEntry,
      toggleRevealEntry: LorekeeperApp.#onToggleRevealEntry,
      hideEntryFromAll: LorekeeperApp.#onHideEntryFromAll,
      moveEntryUp: LorekeeperApp.#onMoveEntryUp,
      moveEntryDown: LorekeeperApp.#onMoveEntryDown,
      moveEntryTo: LorekeeperApp.#onMoveEntryTo,
      addToGroup: LorekeeperApp.#onAddToGroup,
      newGroup: LorekeeperApp.#onNewGroup,
      renameGroup: LorekeeperApp.#onRenameGroup,
      manageCategories: LorekeeperApp.#onManageCategories,
      newBlock: LorekeeperApp.#onNewBlock,
      editBlock: LorekeeperApp.#onEditBlock,
      deleteBlock: LorekeeperApp.#onDeleteBlock,
      toggleRevealBlock: LorekeeperApp.#onToggleRevealBlock,
      hideBlockFromAll: LorekeeperApp.#onHideBlockFromAll,
      moveBlockUp: LorekeeperApp.#onMoveBlockUp,
      moveBlockDown: LorekeeperApp.#onMoveBlockDown,
      cycleObjective: LorekeeperApp.#onCycleObjective,
      toggleObjectiveReveal: LorekeeperApp.#onToggleObjectiveReveal,
      toggleTraitReveal: LorekeeperApp.#onToggleTraitReveal
    }
  };

  static PARTS = {
    header: { template: `modules/${MODULE_ID}/templates/codex-header.hbs` },
    sidebar: {
      template: `modules/${MODULE_ID}/templates/codex-sidebar.hbs`,
      scrollable: [".lk-index-scroll"]
    },
    detail: {
      template: `modules/${MODULE_ID}/templates/codex-detail.hbs`,
      scrollable: [".lk-detail-scroll"]
    }
  };

  activeTab = "journal";
  selectedEntryId = null;
  searchQuery = "";
  searchOpen = false;
  silentMode = false;
  playerPreview = false;

  #searchTimer = null;
  /** Element focused before the codex opened, restored on close. */
  #opener = null;
  /** Workspace regions this app made inert while fullscreen. */
  #inertRegions = [];
  /** Whether the fullscreen keyboard shield is listening. */
  #shielding = false;
  /** Key codes whose keydown was shielded, so their keyup is shielded too. */
  #shieldedKeys = new Set();
  #hasArtPillar = false;
  #gmSelectedEntryId = null;
  /** Entry revision shown in the detail pane, marked read once rendered: `{ entryId, revision }`. */
  #pendingRead = null;
  /** A document changed while a render was in flight; refresh again afterwards. */
  #refreshQueued = false;
  /** Inline quick-create draft in the index: `{ tab, groupKey, value, focus }`. */
  #quickCreate = null;
  /** A quick-create is being saved; further submits are ignored until it lands. */
  #quickCreating = false;
  /** Entry dragged within the index (drag data cannot be read during dragover). */
  #dragEntryId = null;
  /** Group the dragged entry came from. */
  /** Message for the index live region, announced after the next sidebar render. */
  #announcement = "";
  /** Advanced synchronously by every close request; an opening cue only plays while it holds. */
  #closeGeneration = 0;
  /** Tab clicked in the header whose body entrance has not played yet (Trunk 7.2). */
  #tabEntrance = null;
  /** Progress (ms) of entrances cut by this render's part replacement, resumed in `_onRender`. */
  #entranceCarry = new Map();

  #indexDragDrop = new foundry.applications.ux.DragDrop.implementation({
    dragSelector: ".lk-index-item[data-entry-id]",
    dropSelector: ".lk-index-group",
    permissions: {
      dragstart: () => this.#canEditContent,
      drop: () => this.#canEditContent
    },
    callbacks: {
      dragstart: event => this.#onIndexDragStart(event),
      dragover: event => this.#onIndexDragOver(event),
      dragleave: event => this.#onIndexDragLeave(event),
      drop: event => this.#onIndexDrop(event),
      dragend: () => this.#endIndexDrag()
    }
  });

  /** Coalesce bursts of document hooks (batch updates, reveals) into one render. */
  #debouncedRefresh = foundry.utils.debounce(() => this.#refresh(), REFRESH_DEBOUNCE_MS);

  #refresh() {
    if (this.state === ApplicationV2.RENDER_STATES.RENDERING) {
      this.#refreshQueued = true;
      return;
    }
    if (this.rendered) this.render({ parts: ALL_PARTS });
  }

  /** Open directly to a specific tab and entry. */
  async openEntry(tab, entryId) {
    // A direct jump is never a tab switch, even to the tab a pending click chose.
    this.#tabEntrance = null;
    if (TABS.includes(tab)) this.activeTab = tab;
    // A direct jump must land on its target, so drop any filter that could hide it.
    this.#clearSearch();
    const visible = entryId ? getEntryById(entryId, { asPlayer: this.playerPreview }) : null;
    this.selectedEntryId = visible?.id ?? null;
    await this.render({ force: true });
  }

  /** Refresh open UI when underlying JournalEntry / Page documents change. */
  refreshFromHook() {
    if (this.rendered) this.#debouncedRefresh();
    else if (this.state === ApplicationV2.RENDER_STATES.RENDERING) this.#refreshQueued = true;
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    // Opening the codex is never a tab switch; it has its own entrance (Trunk 7.3).
    this.#tabEntrance = null;
    this.#playOpeningEntrance();
    const stamp = options.lkOpenStamp;
    if (stamp) {
      playOpenSound({
        isCurrent: () => stamp.generation === this.#closeGeneration,
        chimeAtRequest: stamp.chime
      });
    }
    const active = document.activeElement;
    this.#opener = active && active !== document.body ? active : null;
    // Native secret reveal buttons dispatch "change"; persist them to the block's system.content.
    this.element.addEventListener("change", event => {
      if (!foundry.utils.isElementInstanceOf(event.target, foundry.applications.elements.HTMLSecretBlockElement)) return;
      event.stopPropagation();
      if (!this.#canEditContent) return;
      const blockId = event.target.closest("article[data-block-id]")?.dataset.blockId;
      const page = game.journal.get(this.selectedEntryId)?.pages.get(blockId);
      toggleBlockSecret(page, event.target.secret?.id)
        .catch(err => console.error(`${MODULE_ID} | Failed to toggle secret`, err));
    });
  }

  /** Never let enriched block HTML invoke privileged Codex `data-action` handlers. */
  _onClickAction(event, target) {
    if (target?.closest?.(".lk-block-content")) return;
    return super._onClickAction(event, target);
  }

  /** Whether the viewer edits content here: a real GM outside the player preview. */
  get #canEditContent() {
    return Boolean(game.user?.isGM) && !this.playerPreview;
  }

  #clearSearch() {
    window.clearTimeout(this.#searchTimer);
    this.#searchTimer = null;
    this.searchQuery = "";
    this.searchOpen = false;
  }

  /**
   * Fullscreen covers the whole workspace, so keep keyboard navigation and canvas
   * shortcuts out of it. Overlay mode stays non-modal.
   * @returns {boolean} Whether the workspace was covered by this call.
   */
  #coverWorkspace() {
    if (this.#shielding) return false;
    for (const id of COVERED_REGIONS) {
      const el = document.getElementById(id);
      if (!el || el.inert) continue;
      el.inert = true;
      this.#inertRegions.push(el);
    }
    document.addEventListener("keydown", this.#onShieldedKey);
    document.addEventListener("keyup", this.#onShieldedKey);
    this.#shielding = true;
    return true;
  }

  /** Undo {@link #coverWorkspace}. Idempotent, so every exit path can call it. */
  #releaseWorkspace() {
    for (const el of this.#inertRegions) el.inert = false;
    this.#inertRegions = [];
    document.removeEventListener("keydown", this.#onShieldedKey);
    document.removeEventListener("keyup", this.#onShieldedKey);
    this.#shieldedKeys.clear();
    this.#shielding = false;
  }

  /**
   * Leave the workspace usable once the codex element is gone: release the shield and
   * return focus to the opener, unless the user already moved focus elsewhere.
   */
  #teardownSession() {
    this.#releaseWorkspace();
    const opener = this.#opener;
    this.#opener = null;
    const active = document.activeElement;
    const focusLost = !active || active === document.body || !active.isConnected;
    if (focusLost && opener?.isConnected && !opener.inert) opener.focus({ preventScroll: true });
  }

  /**
   * Core's KeyboardManager listens on `window`, and buttons outside a form do not count as
   * focused inputs, so canvas shortcuts (Delete, undo, arrows...) would act on hidden
   * placeables. Stopping propagation at `document` keeps native key behavior (Tab, Enter)
   * and element-level handlers of any window, while only ESC and typing in fields reach
   * core. Lorekeeper keybindings are run here instead, so a shared key never also triggers
   * a core action. Fullscreen is modal over the workspace.
   * @param {KeyboardEvent} event
   */
  #onShieldedKey = event => {
    if (event.type === "keyup") {
      if (this.#shieldedKeys.delete(event.code)) event.stopPropagation();
      return;
    }
    if (event.key === "Escape" || event.isComposing || game.keyboard?.hasFocus) return;
    const { KeyboardManager } = foundry.helpers.interaction;
    if (Object.values(KeyboardManager.MODIFIER_CODES).some(codes => codes.includes(event.code))) return;
    this.#shieldedKeys.add(event.code);
    event.stopPropagation();
    if (!runModuleBinding(event)) return;
    event.preventDefault();
    holdKeyUntilRelease(event.code);
  };

  /**
   * A failed render removes the element without calling `_onClose`, so release the
   * workspace here as well.
   * @inheritDoc
   */
  async render(options = {}, _options = {}) {
    options = typeof options === "boolean" ? { ..._options, force: options } : { ...options };
    // Foundry decides inside its render queue which request opens the codex, so stamp each
    // request with what was true when it was made (Trunk 7.1).
    options.lkOpenStamp ??= { generation: this.#closeGeneration, chime: isChimeSounding() };
    try {
      return await super.render(options, _options);
    } catch (err) {
      if (!this.element?.isConnected) this.#teardownSession();
      throw err;
    }
  }

  /**
   * Core restores focus by `id` or `name`. Action buttons have neither, so also
   * identify them by `data-action` plus their target id.
   * @inheritDoc
   */
  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);
    const focus = priorElement.querySelector(":focus");
    state.hadFocus = Boolean(focus);
    if (state.focus || !focus?.dataset.action) return;
    state.focus = `[data-action="${CSS.escape(focus.dataset.action)}"]`
      + FOCUS_KEYS.filter(([key]) => focus.dataset[key])
        .map(([key, attr]) => `[data-${attr}="${CSS.escape(focus.dataset[key])}"]`)
        .join("");
  }

  /**
   * When the focused control no longer exists (e.g. a moved or deleted block), keep
   * keyboard focus inside the re-rendered part instead of dropping it to the body.
   * @inheritDoc
   */
  _syncPartState(partId, newElement, priorElement, state) {
    super._syncPartState(partId, newElement, priorElement, state);
    if (!state.hadFocus || newElement.contains(document.activeElement)) return;
    newElement.tabIndex = -1;
    newElement.focus({ preventScroll: true });
  }

  _onRender(context, options) {
    super._onRender(context, options);
    applyTheme(this.element);
    const displayMode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.FULLSCREEN;
    this.element.dataset.displayMode = displayMode;
    this.element.dataset.hasArt = String(this.#hasArtPillar);
    this.element.dataset.playerPreview = String(this.playerPreview && Boolean(game.user?.isGM));
    if (displayMode === DISPLAY_MODES.FULLSCREEN) {
      // Entering fullscreen (first render or a switch from overlay) moves focus inside.
      if (this.#coverWorkspace() && !this.element.contains(document.activeElement)) {
        this.element.querySelector(`#lorekeeper-codex-tab-${this.activeTab}`)?.focus();
      }
    } else {
      this.#releaseWorkspace();
    }
    // Core hides reveal buttons on read-only sheets; do the same for players and the preview.
    const revealable = this.#canEditContent;
    this.element.querySelectorAll("secret-block").forEach(block => block.revealable = revealable);

    if (options.parts?.includes("header")) this.#bindSearchInput();
    if (options.parts?.includes("sidebar")) this.#bindIndex();
    if (options.parts?.includes("detail")) this.#markDisplayedEntryRead();
    if (!options.isFirstRender) this.#playTabEntrance(options.parts ?? []);
    if (this.#refreshQueued) {
      this.#refreshQueued = false;
      this.#debouncedRefresh();
    }
  }

  /**
   * Note how far each body part being replaced had entered, so the new root resumes there:
   * a data refresh mid-entrance (e.g. the read-marker refresh of the index) must not snap it in.
   * @inheritDoc
   */
  _replaceHTML(result, content, options) {
    this.#entranceCarry.clear();
    for (const id of BODY_PARTS) {
      if (!(id in result)) continue;
      const root = content.querySelector(`[data-application-part="${id}"]`);
      const name = BODY_ENTRANCES.find(cls => root?.classList.contains(cls));
      if (!name) continue;
      const animation = root.getAnimations().find(a => a.animationName === name);
      if (animation?.playState === "finished") continue;
      this.#entranceCarry.set(id, { name, tab: root.dataset.lkTab, at: Number(animation?.currentTime) || 0 });
    }
    return super._replaceHTML(result, content, options);
  }

  /**
   * Play the body entrance of a clicked tab in the first render whose detail shows it,
   * on each body part showing that tab (Trunk 7.2). Data refreshes never create an entrance;
   * they only resume one they cut.
   * @param {string[]} parts  Parts this render replaced.
   */
  #playTabEntrance(parts) {
    const rootOf = id => this.element.querySelector(`[data-application-part="${id}"]`);
    const tab = this.#tabEntrance;
    if (tab && parts.includes("detail") && rootOf("detail")?.dataset.lkTab === tab) {
      this.#tabEntrance = null;
      this.#entranceCarry.clear();
      for (const id of BODY_PARTS) this.#animateEntrance(rootOf(id), PAGE_ENTER_CLASS, tab, 0);
      return;
    }
    for (const [id, { name, tab: carried, at }] of this.#entranceCarry) {
      this.#animateEntrance(rootOf(id), name, carried, at);
    }
    this.#entranceCarry.clear();
  }

  /**
   * Fade the whole codex in and raise its body, with the tab entrance's timing (Trunk 7.3).
   * The app root is never replaced by renders, so only the body parts can need a resume.
   */
  #playOpeningEntrance() {
    const el = this.element;
    for (const id of BODY_PARTS) {
      const root = el.querySelector(`[data-application-part="${id}"]`);
      this.#animateEntrance(root, CODEX_RISE_CLASS, this.activeTab, 0);
    }
    this.#runAnimation(el, CODEX_OPEN_CLASS);
  }

  /**
   * Run one body entrance on a part root that shows `tab`, starting `elapsed` ms in.
   * A root holds one entrance at a time: a new one replaces any other still running.
   * @param {HTMLElement|null} root
   * @param {string} name  Entrance class, also its keyframes name.
   * @param {string} tab
   * @param {number} elapsed
   */
  #animateEntrance(root, name, tab, elapsed) {
    if (root?.dataset.lkTab !== tab) return;
    const running = BODY_ENTRANCES.filter(cls => root.classList.contains(cls));
    if (running.length) {
      root.classList.remove(...running);
      root.style.removeProperty("animation-delay");
      // Flush styles so the new entrance starts from scratch even if it reuses the removed class.
      void root.offsetWidth;
    }
    this.#runAnimation(root, name, elapsed);
  }

  /**
   * Add an animation class and remove it when that animation ends or is cancelled.
   * @param {HTMLElement} el
   * @param {string} name  Class, also its keyframes name.
   * @param {number} [elapsed=0]  Start this many ms into the animation.
   */
  #runAnimation(el, name, elapsed = 0) {
    const done = event => {
      // Animation events bubble from descendants, and a replaced entrance cancels with its own name.
      if (event.target !== el || event.animationName !== name) return;
      el.classList.remove(name);
      if (elapsed > 0) el.style.removeProperty("animation-delay");
      el.removeEventListener("animationend", done);
      el.removeEventListener("animationcancel", done);
    };
    el.addEventListener("animationend", done);
    el.addEventListener("animationcancel", done);
    if (elapsed > 0) el.style.animationDelay = `-${Math.round(elapsed)}ms`;
    el.classList.add(name);
  }

  /**
   * Mark the entry currently on screen as read. Runs after the detail renders so
   * the "new" markers stay visible for this viewing; only header and sidebar refresh.
   */
  #markDisplayedEntryRead() {
    const pending = this.#pendingRead;
    this.#pendingRead = null;
    if (!pending) return;
    markEntryRead(pending.entryId, pending.marker)
      .then(changed => {
        if (changed && this.rendered) this.render({ parts: ["header", "sidebar"] });
      })
      .catch(err => console.error(`${MODULE_ID} | Failed to mark entry read`, err));
  }

  #bindSearchInput() {
    const input = this.element.querySelector("input[name='lk-search']");
    if (!input) return;
    input.addEventListener("input", ev => {
      window.clearTimeout(this.#searchTimer);
      this.#searchTimer = window.setTimeout(() => {
        this.#searchTimer = null;
        this.searchQuery = ev.target.value;
        this.render({ parts: ["sidebar", "detail"] });
      }, 180);
    });
    // Foundry skips keybindings while an input has focus, so ESC is handled here.
    input.addEventListener("keydown", ev => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      this.#clearSearch();
      this.render({ parts: ALL_PARTS })
        .then(() => this.element?.querySelector("#lorekeeper-codex-search-toggle")?.focus());
    });
  }

  /* ---- Index organization (quick-create, drag & drop, announcements) ---- */

  #bindIndex() {
    const nav = this.element.querySelector(".lk-sidebar");
    if (!nav) return;
    const message = this.#announcement;
    this.#announcement = "";
    // GM announcements name hidden entries: never voice them in player preview.
    if (message && this.#canEditContent) this.#announce(message);
    this.#bindQuickCreate(nav);
    if (this.#canOrganizeIndex) this.#indexDragDrop.bind(nav);
  }

  /**
   * Voice a message through a polite live region that lives outside the template parts,
   * so the debounced refresh that follows every write does not wipe it.
   * @param {string} message
   */
  #announce(message) {
    let live = this.element?.querySelector(":scope > [data-lk-announce]");
    if (!live && this.element) {
      live = document.createElement("div");
      live.className = "lk-sr-only";
      live.setAttribute("aria-live", "polite");
      live.dataset.lkAnnounce = "";
      this.element.append(live);
    }
    if (!live) return;
    live.textContent = "";
    // Set on the next frame so a repeated message is announced again.
    window.requestAnimationFrame(() => { if (this.#canEditContent) live.textContent = message; });
  }

  /** Group-level organization (drag targets, create, rename) works on the whole tab only. */
  /**
   * Index groups of the whole tab (every entry, hidden ones included) for GM actions.
   * @param {string} tab
   */
  #indexGroups(tab, { includeEmpty = false } = {}) {
    return groupEntriesForIndex(getEntries({ tab }), tab, key => localize(key), {
      includeEmpty,
      categories: getCategories(tab),
      noneLabel: getCategoryAxis(tab).none
    });
  }

  get #canOrganizeIndex() {
    return this.#canEditContent && !this.searchQuery;
  }

  #bindQuickCreate(nav) {
    const draft = this.#quickCreate;
    const input = nav.querySelector(`#${QUICK_CREATE_ID}`);
    if (!draft || !input) return;
    // The rendered value can be older than what was typed while a render was in flight.
    if (input.value !== draft.value) input.value = draft.value;
    input.addEventListener("input", () => { draft.value = input.value; });
    // Foundry skips keybindings while an input has focus, so Enter and ESC are handled here.
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.#closeQuickCreate();
      } else if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        this.#submitQuickCreate(input.value);
      }
    });
    // An untouched draft closes when focus leaves it (re-renders restore focus to the new field).
    input.addEventListener("blur", event => {
      if (event.relatedTarget?.closest?.(".lk-index-quick")) return;
      window.setTimeout(() => {
        if (this.#quickCreate !== draft || draft.value.trim() || this.#quickCreating) return;
        if (document.activeElement?.id === QUICK_CREATE_ID) return;
        this.#quickCreate = null;
        if (this.rendered) this.render({ parts: ["sidebar"] });
      }, 0);
    });
    if (draft.focus) {
      draft.focus = false;
      input.focus();
    }
    if (document.activeElement === input) input.scrollIntoView({ block: "nearest" });
  }

  async #closeQuickCreate() {
    const groupKey = this.#quickCreate?.groupKey;
    this.#quickCreate = null;
    await this.render({ parts: ["sidebar"] });
    if (groupKey === undefined) return;
    this.element?.querySelector(`[data-action="addToGroup"][data-group-key="${CSS.escape(groupKey)}"]`)
      ?.focus({ preventScroll: true });
  }

  async #submitQuickCreate(rawName) {
    const draft = this.#quickCreate;
    const name = String(rawName ?? "").trim();
    if (!draft || !name || this.#quickCreating || !this.#canEditContent) return;
    this.#quickCreating = true;
    try {
      const patch = resolveGroupPatch(draft.tab, draft.groupKey);
      if (!patch) {
        ui.notifications.warn(localize("LOREKEEPER.Index.GroupGone"));
        this.#quickCreate = null;
        await this.render({ parts: ["sidebar"] });
        return;
      }
      const doc = await createEntry(draft.tab, { name, tabData: patch });
      // The field stays open (and focused) for the next entry of the same group; text
      // typed while this one was saving is kept.
      if (draft.value.trim() === name) draft.value = "";
      if (this.activeTab === draft.tab) this.selectedEntryId = doc.id;
      this.#announcement = format("LOREKEEPER.Index.Created", { name: doc.name });
      await this.render({ parts: ALL_PARTS });
    } catch (err) {
      if (err instanceof CategoryGoneError) {
        ui.notifications.warn(localize("LOREKEEPER.Index.GroupGone"));
        this.#quickCreate = null;
        await this.render({ parts: ["sidebar"] });
        return;
      }
      console.error(`${MODULE_ID} | Failed to create entry`, err);
      ui.notifications.error(localize("LOREKEEPER.Index.CreateFailed"));
    } finally {
      this.#quickCreating = false;
    }
  }

  #onIndexDragStart(event) {
    const item = event.currentTarget;
    const entryId = item?.dataset.entryId;
    if (!entryId) return;
    this.#dragEntryId = entryId;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", JSON.stringify({
      type: "JournalEntry",
      uuid: item.dataset.uuid,
      lorekeeperEntryId: entryId
    }));
    item.classList.add("is-dragging");
  }

  /**
   * Where a drop over an index group would land: next to the hovered sibling (upper half
   * = before), else at the end of the group.
   * @param {DragEvent} event
   */
  #dropPlacement(event) {
    const group = event.currentTarget;
    const hovered = event.target?.closest?.(".lk-index-item[data-entry-id]");
    if (hovered && group.contains(hovered)) {
      if (hovered.dataset.entryId === this.#dragEntryId) return { group, item: null, self: true };
      const rect = hovered.getBoundingClientRect();
      const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
      return { group, item: hovered, anchorId: hovered.dataset.entryId, position };
    }
    const siblings = [...group.querySelectorAll(".lk-index-item[data-entry-id]")]
      .filter(el => el.dataset.entryId !== this.#dragEntryId);
    const last = siblings.at(-1) ?? null;
    return { group, item: last, anchorId: last?.dataset.entryId ?? null, position: "after" };
  }

  #clearDropMarks() {
    this.element?.querySelectorAll(".is-drop-target, .is-drop-before, .is-drop-after")
      .forEach(el => el.classList.remove("is-drop-target", "is-drop-before", "is-drop-after"));
  }

  #onIndexDragOver(event) {
    if (!this.#dragEntryId) return;
    this.#clearDropMarks();
    event.dataTransfer.dropEffect = "move";
    const placement = this.#dropPlacement(event);
    placement.group.classList.add("is-drop-target");
    if (placement.item) placement.item.classList.add(placement.position === "before" ? "is-drop-before" : "is-drop-after");
  }

  #onIndexDragLeave(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) this.#clearDropMarks();
  }

  #endIndexDrag() {
    this.#dragEntryId = null;
    this.#clearDropMarks();
    this.element?.querySelectorAll(".lk-index-item.is-dragging").forEach(el => el.classList.remove("is-dragging"));
  }

  async #onIndexDrop(event) {
    const entryId = this.#dragEntryId;
    const placement = entryId ? this.#dropPlacement(event) : null;
    this.#endIndexDrag();
    if (!placement || placement.self || !this.#canOrganizeIndex) return;
    await this.#relocateEntry(entryId, {
      groupKey: placement.group.dataset.groupKey,
      anchorId: placement.anchorId,
      position: placement.position
    });
  }

  /**
   * File an entry under a group and/or place it next to a sibling, confirming moves
   * that close a quest. Shared by drag & drop and the "Move to..." dialog.
   * @param {string} entryId
   * @param {{ groupKey?: string, anchorId?: string|null, position?: "before"|"after", focus?: boolean }} move
   */
  async #relocateEntry(entryId, { groupKey, anchorId = null, position = "after", focus = false }) {
    const tab = this.activeTab;
    const entry = getEntryById(entryId);
    if (!entry || entry.flags.tab !== tab) return;
    const categories = getCategories(tab);
    const toKey = groupKey && groupKey !== indexGroupKey(entry, tab, categories) ? groupKey : undefined;
    const destination = toKey
      ? indexGroupDestinations(tab, key => localize(key), categories, getCategoryAxis(tab).none).find(d => d.key === toKey)
      : null;
    if (toKey && !destination) {
      ui.notifications.warn(localize("LOREKEEPER.Index.GroupGone"));
      return;
    }

    if (tab === "quests" && CLOSED_QUEST_GROUPS.includes(toKey)) {
      const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: localize("LOREKEEPER.Index.CloseQuestTitle") },
        content: `<p>${format("LOREKEEPER.Confirm.CloseQuest", {
          name: foundry.utils.escapeHTML(entry.effectiveName),
          status: foundry.utils.escapeHTML(destination.label)
        })}</p>`
      });
      if (!confirmed) return;
    }

    // Always send the destination: an earlier queued move may have refiled the entry.
    const moved = await moveEntry(entryId, { groupKey: groupKey ?? undefined, anchorId, position });
    if (!moved) {
      if (toKey) ui.notifications.warn(localize("LOREKEEPER.Index.GroupGone"));
      return;
    }
    if (destination) {
      this.#announcement = format("LOREKEEPER.Index.Moved", { name: entry.effectiveName, group: destination.label });
    }
    await this.render({ parts: ALL_PARTS });
    if (focus) {
      this.element?.querySelector(`#lorekeeper-codex-entry-${CSS.escape(entryId)}`)?.focus({ preventScroll: false });
    }
  }

  /**
   * Cancel any pending opening cue before core queues the close (Trunk 7.1).
   * @inheritDoc
   */
  async close(options) {
    this.#closeGeneration += 1;
    this.#tabEntrance = null;
    return super.close(options);
  }

  _onClose(options) {
    this.#tabEntrance = null;
    this.#clearSearch();
    this.#quickCreate = null;
    this.#endIndexDrag();
    this.#pendingRead = null;
    this.#refreshQueued = false;
    this.#teardownSession();
    super._onClose(options);
  }

  async _preparePartContext(partId, context) {
    const isRealGM = Boolean(game.user?.isGM);
    const isPlayerPreview = isRealGM && this.playerPreview;
    const isGM = isRealGM && !isPlayerPreview;

    if (partId === "header") {
      const unread = getUnreadCounts({ asPlayer: isPlayerPreview });
      return {
        isGM,
        isRealGM,
        playerPreview: isPlayerPreview,
        searchOpen: this.searchOpen || Boolean(this.searchQuery),
        searchQuery: this.searchQuery,
        silentMode: this.silentMode,
        tabs: TABS.map(id => ({
          id,
          icon: TAB_ICONS[id],
          label: localize(`LOREKEEPER.Tabs.${id}`),
          active: id === this.activeTab,
          unreadCount: unread.byTab[id] ?? 0
        }))
      };
    }

    if (partId === "sidebar") {
      const tab = this.activeTab;
      const entries = getEntries({
        tab,
        search: this.searchQuery,
        asPlayer: isPlayerPreview
      });

      if (this.selectedEntryId && !entries.some(e => e.id === this.selectedEntryId)) {
        this.selectedEntryId = entries[0]?.id ?? null;
      } else if (!this.selectedEntryId && entries.length > 0) {
        this.selectedEntryId = entries[0].id;
      }

      // Group-level controls (create, rename, empty targets) only make sense on the whole tab.
      const canOrganize = isGM && !this.searchQuery;
      if (this.#quickCreate && (this.#quickCreate.tab !== tab || !canOrganize)) this.#quickCreate = null;
      const axis = getCategoryAxis(tab);

      const groups = groupEntriesForIndex(entries, tab, key => localize(key), {
        includeEmpty: canOrganize,
        categories: getCategories(tab),
        noneLabel: axis.none
      })
        .map(group => {
          // Arrows move within the group the GM sees, anchored to the visible neighbor.
          const items = group.items.map((e, index, list) => ({
            ...e,
            groupKey: group.key,
            selected: e.id === this.selectedEntryId,
            prevId: list[index - 1]?.id ?? "",
            nextId: list[index + 1]?.id ?? "",
            sharedWithHint: e.sharedWith?.length
              ? format("LOREKEEPER.Labels.SharedWithHint", { names: e.sharedWith.join(", ") })
              : "",
            rightMeta: tab === "threats"
              ? this.#localizeStatus("threats", e.effectiveStatus)
              : (tab === "journal" || tab === "quests") && e.blocks.length > 0
                ? String(e.blocks.length)
                : ""
          }));
          const quickCreate = this.#quickCreate?.groupKey === group.key ? this.#quickCreate : null;
          return {
            ...group,
            items,
            canCreate: canOrganize && !group.closed,
            renamable: canOrganize && Boolean(group.categoryId),
            addLabel: format("LOREKEEPER.Index.AddToGroup", { group: group.label }),
            renameLabel: format("LOREKEEPER.Index.RenameGroupOf", { group: group.label }),
            quickCreate,
            quickCreateId: QUICK_CREATE_ID
          };
        });

      return {
        isGM,
        activeTab: tab,
        groups,
        hasGroups: groups.length > 0,
        ruleLabel: axis.custom
          ? format(tab === "quests" ? "LOREKEEPER.Index.GroupedByStatusAnd" : "LOREKEEPER.Index.GroupedByAxis", { axis: axis.custom })
          : localize(`LOREKEEPER.Index.GroupedBy.${tab}`),
        canNewGroup: canOrganize,
        newGroupLabel: localize("LOREKEEPER.Index.NewCategory"),
        canManageCategories: canOrganize,
        canDrag: isGM
      };
    }

    if (partId === "detail") {
      const rawEntry = getEntryById(this.selectedEntryId, { asPlayer: isPlayerPreview });
      const entry = rawEntry && rawEntry.flags.tab === this.activeTab ? rawEntry : null;
      const hasArtPillar = ART_PILLAR_TABS.has(this.activeTab) || Boolean(entry?.effectiveImage);
      this.#hasArtPillar = hasArtPillar;
      const base = {
        isGM,
        activeTab: this.activeTab,
        hasArtPillar,
        tabTitle: localize(`LOREKEEPER.Tabs.${this.activeTab}`)
      };

      if (!entry) {
        this.#pendingRead = null;
        return { ...base, entry: null };
      }

      const hasNews = entry.unread || entry.blocks.some(b => b.isNew);
      this.#pendingRead = !isPlayerPreview && hasNews
        ? { entryId: entry.id, marker: entry.readMarker }
        : null;

      const doc = game.journal.get(entry.id);
      const enrichedBlocks = await Promise.all(
        entry.blocks.map(async (block, idx) => ({
          ...block,
          isFirst: idx === 0,
          isLast: idx === entry.blocks.length - 1,
          sharedWithLabel: block.sharedWith?.length
            ? format("LOREKEEPER.Labels.SharedWith", { count: block.sharedWith.length })
            : "",
          sharedWithHint: block.sharedWith?.length
            ? format("LOREKEEPER.Labels.SharedWithHint", { names: block.sharedWith.join(", ") })
            : "",
          enrichedContent: await enrichHtml(block.content, doc?.pages.get(block.id), isGM),
          hasOverrides: Boolean(
            block.overrides.name ||
            block.overrides.subtitle ||
            block.overrides.image ||
            block.overrides.status
          )
        }))
      );

      const metaParts = this.#buildCapsMetaLine(entry);
      const tabData = entry.flags.tabData;
      const objectives = (tabData.objectives ?? []).map(o => ({
        ...o,
        statusLabel: this.#localizeStatus("quests", o.status)
      }));

      return {
        ...base,
        entry: {
          ...entry,
          sharedWithLabel: entry.sharedWith?.length
            ? format("LOREKEEPER.Labels.SharedWith", { count: entry.sharedWith.length })
            : "",
          sharedWithHint: entry.sharedWith?.length
            ? format("LOREKEEPER.Labels.SharedWithHint", { names: entry.sharedWith.join(", ") })
            : "",
          flags: { ...entry.flags, tabData: { ...tabData, objectives } },
          metaLine: metaParts.join(" · "),
          statusLabel: this.#localizeStatus(entry.flags.tab, entry.effectiveStatus),
          isJournal: entry.flags.tab === "journal",
          isQuest: entry.flags.tab === "quests",
          isDiscovery: entry.flags.tab === "discoveries",
          isThreat: entry.flags.tab === "threats",
          isCharacter: entry.flags.tab === "characters",
          blocks: enrichedBlocks
        }
      };
    }

    return context;
  }

  #buildCapsMetaLine(entry) {
    const td = entry.flags.tabData ?? {};
    const parts = [];
    if (entry.effectiveSubtitle) parts.push(entry.effectiveSubtitle);

    if (entry.flags.tab === "characters") {
      const category = this.#categoryName("characters", td.affiliation);
      if (category) parts.push(category);
      if (td.location) parts.push(td.location);
      if (td.disposition && td.disposition !== "neutral") {
        parts.push(localize(`LOREKEEPER.Disposition.${td.disposition}`));
      }
      if (entry.effectiveStatus) parts.push(this.#localizeStatus("characters", entry.effectiveStatus));
    } else if (entry.flags.tab === "threats") {
      const category = this.#categoryName("threats", td.threatType);
      if (category) parts.push(category);
      if (entry.effectiveStatus) parts.push(this.#localizeStatus("threats", entry.effectiveStatus));
    } else if (entry.flags.tab === "discoveries") {
      const category = this.#categoryName("discoveries", td.subCategory);
      if (category) parts.push(category);
    } else if (entry.flags.tab === "quests") {
      const category = this.#categoryName("quests", td.priority);
      if (category) parts.push(category);
      if (entry.effectiveStatus) parts.push(this.#localizeStatus("quests", entry.effectiveStatus));
      if (td.giverName) parts.push(td.giverName);
    } else if (entry.flags.tab === "journal") {
      const category = this.#categoryName("journal", td.act);
      if (category) parts.push(category);
      if (td.chapter) parts.push(td.chapter);
      if (td.inGameDate) parts.push(td.inGameDate);
    }

    return parts;
  }

  /** Display name of a category, or nothing when it is not in the tab's list. */
  #categoryName(tab, id) {
    return id ? categoryLabel(tab, id, getCategories(tab), localize) : null;
  }

  #localizeStatus(tab, status) {
    if (!status) return "";
    const keyMap = {
      quests: `LOREKEEPER.QuestStatus.${status}`,
      threats: `LOREKEEPER.ThreatStatus.${status}`,
      characters: `LOREKEEPER.CharacterStatus.${status}`
    };
    const key = keyMap[tab];
    return key && hasKey(key) ? localize(key) : status;
  }

  /* ---- Actions ---- */

  static #onClose() {
    this.close();
  }

  static async #onSelectTab(_ev, target) {
    const tab = target.dataset.tab;
    if (!TABS.includes(tab) || tab === this.activeTab) return;
    this.activeTab = tab;
    this.#tabEntrance = tab;
    this.selectedEntryId = null;
    await this.render({ parts: ALL_PARTS });
  }

  static async #onSelectEntry(_ev, target) {
    const entryId = target.dataset.entryId;
    if (!entryId) return;
    this.selectedEntryId = entryId;
    await this.render({ parts: ALL_PARTS });
  }

  static async #onToggleSearch() {
    if (this.searchOpen || this.searchQuery) {
      // Cancel a pending query too, so no filter applies after the field is gone.
      const filtered = Boolean(this.searchQuery || this.#searchTimer);
      this.#clearSearch();
      await this.render({ parts: filtered ? ALL_PARTS : ["header"] });
      return;
    }
    this.searchOpen = true;
    await this.render({ parts: ["header"] });
    if (this.searchOpen) {
      this.element.querySelector("input[name='lk-search']")?.focus();
    }
  }

  static #onToggleSilentMode() {
    this.silentMode = !this.silentMode;
    this.render({ parts: ["header"] });
  }

  static async #onTogglePlayerPreview() {
    if (!game.user?.isGM) return;
    if (!this.playerPreview) {
      this.#gmSelectedEntryId = this.selectedEntryId;
      this.playerPreview = true;
      this.#quickCreate = null;
      this.#announcement = "";
      LorekeeperEditorBase.closeAll();
      LorekeeperCategoryManager.closeAll();
      for (const app of [...foundry.applications.instances.values()]) {
        if (app.options.classes?.includes("lorekeeper-move-dialog")) app.close();
      }
      const live = this.element?.querySelector(":scope > [data-lk-announce]");
      if (live) live.textContent = "";
    } else {
      this.playerPreview = false;
      if (this.#gmSelectedEntryId) {
        const restored = getEntryById(this.#gmSelectedEntryId);
        if (restored && restored.flags.tab === this.activeTab) {
          this.selectedEntryId = restored.id;
        }
        this.#gmSelectedEntryId = null;
      }
    }
    await this.render({ parts: ALL_PARTS });
  }

  static #onNewEntry() {
    if (!game.user?.isGM) return;
    LorekeeperEntryEditor.open({
      tab: this.activeTab,
      onSaved: entry => {
        this.selectedEntryId = entry.id;
        this.render({ parts: ALL_PARTS });
      }
    });
  }

  static #onEditEntry(_ev, target) {
    if (!game.user?.isGM) return;
    const entryId = target.dataset.entryId || this.selectedEntryId;
    if (!entryId) return;
    LorekeeperEntryEditor.open({
      entryId,
      tab: this.activeTab,
      onSaved: () => this.render({ parts: ALL_PARTS })
    });
  }

  static async #onDeleteEntry(_ev, target) {
    if (!game.user?.isGM) return;
    const entryId = target.dataset.entryId || this.selectedEntryId;
    const entry = getEntryById(entryId);
    if (!entry) return;

    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: localize("LOREKEEPER.Actions.DeleteEntry") },
      content: `<p>${format("LOREKEEPER.Confirm.DeleteEntry", {
        name: foundry.utils.escapeHTML(entry.effectiveName)
      })}</p>`
    });
    if (!confirmed) return;

    await deleteEntry(entryId);
    if (this.selectedEntryId === entryId) this.selectedEntryId = null;
    await this.render({ parts: ALL_PARTS });
  }

  static async #onToggleRevealEntry(_ev, target) {
    if (!game.user?.isGM) return;
    const entryId = target.dataset.entryId || this.selectedEntryId;
    const entry = getEntryById(entryId);
    if (!entry) return;
    await setEntryRevealed(entryId, !entry.revealed, { silent: this.silentMode });
    await this.render({ parts: ALL_PARTS });
  }

  static async #onHideEntryFromAll(_ev, target) {
    if (!this.#canEditContent) return;
    const entryId = target.dataset.entryId || this.selectedEntryId;
    if (!entryId) return;
    await hideEntryFromAll(entryId);
    await this.render({ parts: ALL_PARTS });
  }

  static async #onMoveEntryUp(_ev, target) {
    await this.#nudgeEntry(target, "before");
  }

  static async #onMoveEntryDown(_ev, target) {
    await this.#nudgeEntry(target, "after");
  }

  async #nudgeEntry(target, position) {
    if (!this.#canEditContent) return;
    const entryId = target.dataset.entryId;
    await moveEntry(entryId, { anchorId: target.dataset.anchorId, position });
    await this.render({ parts: ["sidebar"] });
    // At the edge of its group the pressed arrow is gone (core then focuses the sidebar);
    // keep focus on the entry instead.
    if (document.activeElement?.dataset?.entryId !== entryId) {
      this.element?.querySelector(`#lorekeeper-codex-entry-${CSS.escape(entryId)}`)?.focus({ preventScroll: true });
    }
  }

  /** Keyboard equivalent of dragging an entry to another group. */
  static async #onMoveEntryTo(_ev, target) {
    if (!this.#canEditContent) return;
    const tab = this.activeTab;
    const entryId = target.dataset.entryId;
    const entry = getEntryById(entryId);
    if (!entry || entry.flags.tab !== tab) return;
    const escape = foundry.utils.escapeHTML;
    const categories = getCategories(tab);
    const current = indexGroupKey(entry, tab, categories);
    const destinations = distinctLabels(indexGroupDestinations(tab, key => localize(key), categories, getCategoryAxis(tab).none));
    // From a group deleted meanwhile, nothing is preselected.
    const placeholder = destinations.some(d => d.key === current) ? ""
      : `<option value="" disabled selected>${escape(localize("LOREKEEPER.Index.ChooseDestination"))}</option>`;
    const options = placeholder + destinations
      .map(d => `<option value="${escape(d.key)}"${d.key === current ? " selected" : ""}>${escape(d.label)}</option>`)
      .join("");
    const groupKey = await foundry.applications.api.DialogV2.prompt({
      classes: ["lorekeeper-move-dialog"],
      window: { title: format("LOREKEEPER.Index.MoveToTitle", { name: entry.effectiveName }) },
      content: `<div class="form-group">
        <label for="lorekeeper-move-destination">${escape(localize("LOREKEEPER.Index.Destination"))}</label>
        <select id="lorekeeper-move-destination" name="groupKey" autofocus>${options}</select>
      </div>`,
      ok: {
        label: localize("LOREKEEPER.Index.Move"),
        callback: (_event, button) => button.form.elements.groupKey.value
      },
      rejectClose: false
    });
    if (!groupKey || groupKey === current) return;
    // Land at the end of the destination group.
    const last = getEntries({ tab }).filter(e => e.id !== entryId && indexGroupKey(e, tab, categories) === groupKey).at(-1);
    await this.#relocateEntry(entryId, { groupKey, anchorId: last?.id ?? null, position: "after", focus: true });
  }

  /**
   * Create inside a group: an inline name field (Enter creates a hidden entry and keeps
   * the field open for the next one), or the full editor prefilled with the group on
   * Shift+click and from the field's expand button.
   */
  static async #onAddToGroup(event, target) {
    if (!this.#canEditContent) return;
    const tab = this.activeTab;
    const groupKey = target.dataset.groupKey;
    const patch = resolveGroupPatch(tab, groupKey);
    if (!patch) return;

    if (event.shiftKey || target.dataset.full === "true") {
      const name = this.#quickCreate?.groupKey === groupKey ? this.#quickCreate.value.trim() : "";
      const defaults = { name, tabData: patch };
      const editor = LorekeeperEntryEditor.open({
        tab,
        defaults,
        onSaved: entry => {
          this.selectedEntryId = entry.id;
          this.render({ parts: ALL_PARTS });
        }
      });
      // An unsaved New Entry editor is reused as is: keep the inline draft for later.
      if (editor.defaults !== defaults) {
        ui.notifications.info(localize("LOREKEEPER.Index.EditorBusy"));
      } else if (this.#quickCreate) {
        this.#quickCreate = null;
        this.render({ parts: ["sidebar"] });
      }
      return;
    }

    if (this.#quickCreate?.tab !== tab || this.#quickCreate.groupKey !== groupKey) {
      this.#quickCreate = { tab, groupKey, value: "" };
    }
    this.#quickCreate.focus = true;
    await this.render({ parts: ["sidebar"] });
  }

  /** A new category, with an optional first entry. */
  static async #onNewGroup() {
    const tab = this.activeTab;
    if (!this.#canEditContent || !isManagedTab(tab)) return;
    return this.#newCategory(tab);
  }

  async #newCategory(tab) {
    const escape = foundry.utils.escapeHTML;
    const result = await foundry.applications.api.DialogV2.prompt({
      classes: [CATEGORY_DIALOG_CLASS],
      window: { title: localize("LOREKEEPER.Index.NewCategory") },
      content: `<div class="form-group">
        <label for="lorekeeper-new-group">${escape(getCategoryAxis(tab).name)}</label>
        <input id="lorekeeper-new-group" type="text" name="group" maxlength="80" required autofocus />
      </div>
      <div class="form-group">
        <label for="lorekeeper-new-group-entry">${escape(localize("LOREKEEPER.Index.FirstEntryOptional"))}</label>
        <input id="lorekeeper-new-group-entry" type="text" name="name" />
      </div>
      <p class="hint">${escape(localize("LOREKEEPER.Categories.VisibleHint"))}</p>`,
      ok: {
        label: localize("LOREKEEPER.Index.Create"),
        callback: (_event, button) => ({
          group: button.form.elements.group.value.trim(),
          name: button.form.elements.name.value.trim()
        })
      },
      rejectClose: false
    });
    if (!result || !this.#canEditContent) return;
    if (!result.group) {
      ui.notifications.warn(localize("LOREKEEPER.Categories.Errors.invalidName"));
      return;
    }
    const created = await createCategory(tab, result.group);
    if (notifyCategoryError(created)) return;
    let doc = null;
    if (result.name) {
      const patch = resolveGroupPatch(tab, categoryGroupKey(tab, created.category.id));
      try {
        if (patch) doc = await createEntry(tab, { name: result.name, tabData: patch });
      } catch (err) {
        if (!(err instanceof CategoryGoneError)) throw err;
      }
      // The category was deleted before its first entry landed: say so instead of failing silently.
      if (!doc) ui.notifications.warn(format("LOREKEEPER.Categories.Errors.firstEntryGone", { name: result.name }));
    }
    if (doc && this.activeTab === tab) this.selectedEntryId = doc.id;
    this.#announcement = format("LOREKEEPER.Categories.Created", { name: created.category.label });
    await this.render({ parts: ALL_PARTS });
  }

  /** Rename a category from its heading; entries keep its id. */
  static async #onRenameGroup(_ev, target) {
    const tab = this.activeTab;
    if (!this.#canEditContent || !isManagedTab(tab)) return;
    return this.#renameCategoryGroup(tab, target.dataset.groupKey);
  }

  async #renameCategoryGroup(tab, groupKey) {
    const group = this.#indexGroups(tab, { includeEmpty: true }).find(g => g.key === groupKey);
    const id = group?.categoryId;
    const current = id ? categoryLabel(tab, id, getCategories(tab), localize) : null;
    if (!current) {
      ui.notifications.warn(localize("LOREKEEPER.Index.GroupGone"));
      return;
    }
    const name = await promptCategoryName({
      title: format("LOREKEEPER.Index.RenameGroupOf", { group: current }),
      label: getCategoryAxis(tab).name,
      value: current,
      hint: localize("LOREKEEPER.Categories.RenameHint")
    });
    if (!name || name === current || !this.#canEditContent) return;
    if (notifyCategoryError(await renameCategoryOf(tab, id, name, { expected: current }))) return;
    this.#announcement = format("LOREKEEPER.Index.Renamed", { group: name });
    await this.render({ parts: ALL_PARTS });
  }

  static #onManageCategories() {
    if (!this.#canEditContent) return;
    LorekeeperCategoryManager.open({ tab: this.activeTab });
  }

  static #onNewBlock() {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    LorekeeperBlockEditor.open({
      entryId: this.selectedEntryId,
      onSaved: () => this.render({ parts: ["sidebar", "detail"] })
    });
  }

  static #onEditBlock(_ev, target) {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    const blockId = target.dataset.blockId;
    if (!blockId) return;
    LorekeeperBlockEditor.open({
      entryId: this.selectedEntryId,
      blockId,
      onSaved: () => this.render({ parts: ["sidebar", "detail"] })
    });
  }

  static async #onDeleteBlock(_ev, target) {
    // Capture the target before the dialog: the selection can change while it is open.
    const entryId = this.selectedEntryId;
    const blockId = target.dataset.blockId;
    if (!game.user?.isGM || !entryId || !blockId) return;

    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: localize("LOREKEEPER.Actions.DeleteBlock") },
      content: `<p>${localize("LOREKEEPER.Confirm.DeleteBlock")}</p>`
    });
    if (!confirmed) return;

    await deleteBlock(entryId, blockId);
    await this.render({ parts: ["sidebar", "detail"] });
  }

  static async #onToggleRevealBlock(_ev, target) {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    const blockId = target.dataset.blockId;
    const entry = getEntryById(this.selectedEntryId);
    const block = entry?.blocks.find(b => b.id === blockId);
    if (!block) return;
    await setBlockRevealed(this.selectedEntryId, blockId, !block.revealed, {
      silent: this.silentMode
    });
    await this.render({ parts: ALL_PARTS });
  }

  static async #onHideBlockFromAll(_ev, target) {
    if (!this.#canEditContent || !this.selectedEntryId) return;
    const blockId = target.dataset.blockId;
    if (!blockId) return;
    await hideBlockFromAll(this.selectedEntryId, blockId);
    await this.render({ parts: ALL_PARTS });
  }

  static async #onMoveBlockUp(_ev, target) {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    await reorderBlock(this.selectedEntryId, target.dataset.blockId, "up");
    await this.render({ parts: ["sidebar", "detail"] });
  }

  static async #onMoveBlockDown(_ev, target) {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    await reorderBlock(this.selectedEntryId, target.dataset.blockId, "down");
    await this.render({ parts: ["sidebar", "detail"] });
  }

  static async #onCycleObjective(_ev, target) {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    await cycleQuestObjective(this.selectedEntryId, target.dataset.itemId);
    await this.render({ parts: ["detail"] });
  }

  static async #onToggleObjectiveReveal(_ev, target) {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    await toggleSubItemRevealed(this.selectedEntryId, "objectives", target.dataset.itemId);
    await this.render({ parts: ["detail"] });
  }

  static async #onToggleTraitReveal(_ev, target) {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    await toggleSubItemRevealed(this.selectedEntryId, "traits", target.dataset.itemId);
    await this.render({ parts: ["detail"] });
  }
}
