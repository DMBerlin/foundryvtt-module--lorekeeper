import {
  DISPLAY_MODES,
  MODULE_ID,
  SETTINGS,
  TABS,
  TAB_ICONS
} from "../constants.mjs";
import { groupEntriesForIndex } from "../data/helpers.mjs";
import {
  cycleQuestObjective,
  deleteBlock,
  deleteEntry,
  getEntries,
  getEntryById,
  getUnreadCounts,
  markEntryRead,
  reorderBlock,
  reorderEntry,
  setBlockRevealed,
  setEntryRevealed,
  toggleBlockSecret,
  toggleSubItemRevealed
} from "../data/repository.mjs";
import { LorekeeperEntryEditor } from "./entry-editor.mjs";
import { LorekeeperBlockEditor } from "./block-editor.mjs";
import { format, hasKey, localize } from "../i18n.mjs";
import { applyTheme } from "../themes/registry.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const ART_PILLAR_TABS = new Set(["discoveries", "threats", "characters"]);
/** Workspace regions covered by the fullscreen codex; windows and notifications stay usable. */
const COVERED_REGIONS = ["interface", "hud", "board", "camera-views", "pause"];

/** `data-*` keys that, with `data-action`, identify a control across re-renders. */
const FOCUS_KEYS = [["blockId", "block-id"], ["itemId", "item-id"], ["entryId", "entry-id"], ["tab", "tab"]];

/** Module keybindings that must still reach the KeyboardManager while the workspace is shielded. */
const CODEX_KEYBINDINGS = ["toggleCodex", "closeCodex"];

const ALL_PARTS = ["header", "sidebar", "detail"];
const REFRESH_DEBOUNCE_MS = 50;

/**
 * Enrich block HTML relative to its page so relative links and secrets resolve natively.
 * @param {string} html
 * @param {JournalEntryPage|null} page
 * @param {boolean} showSecrets
 */
/**
 * Whether a keydown matches one of the codex keybindings, mirroring core matching
 * (physical code, or the logical key in universal mode) with exact modifiers.
 * @param {KeyboardEvent} event
 */
function matchesCodexBinding(event) {
  const { KeyboardManager } = foundry.helpers.interaction;
  const context = KeyboardManager.getKeyboardEventContext(event);
  const keys = new Set([context.key]);
  const logical = String(context.logicalKey ?? "");
  if (logical.length === 1) keys.add(/\d/.test(logical) ? `Digit${logical}` : `Key${logical.toUpperCase()}`);
  const modifiers = [...context.modifiers].sort().join("+");
  return CODEX_KEYBINDINGS.some(action => (game.keybindings.get(MODULE_ID, action) ?? []).some(binding =>
    keys.has(binding.key) && [...(binding.modifiers ?? [])].sort().join("+") === modifiers));
}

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
      moveEntryUp: LorekeeperApp.#onMoveEntryUp,
      moveEntryDown: LorekeeperApp.#onMoveEntryDown,
      newBlock: LorekeeperApp.#onNewBlock,
      editBlock: LorekeeperApp.#onEditBlock,
      deleteBlock: LorekeeperApp.#onDeleteBlock,
      toggleRevealBlock: LorekeeperApp.#onToggleRevealBlock,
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
   * while letting ESC, typing, other windows and the codex keybindings through.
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
    const target = event.target;
    const inOtherWindow = target instanceof Element && !this.element?.contains(target)
      && Boolean(target.closest(".application, .app"));
    if (inOtherWindow || matchesCodexBinding(event)) return;
    this.#shieldedKeys.add(event.code);
    event.stopPropagation();
  };

  /**
   * A failed render removes the element without calling `_onClose`, so release the
   * workspace here as well.
   * @inheritDoc
   */
  async render(options, _options) {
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
    if (options.parts?.includes("detail")) this.#markDisplayedEntryRead();
    if (this.#refreshQueued) {
      this.#refreshQueued = false;
      this.#debouncedRefresh();
    }
  }

  /**
   * Mark the entry currently on screen as read. Runs after the detail renders so
   * the "new" markers stay visible for this viewing; only header and sidebar refresh.
   */
  #markDisplayedEntryRead() {
    const pending = this.#pendingRead;
    this.#pendingRead = null;
    if (!pending) return;
    markEntryRead(pending.entryId, pending.revision)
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

  _onClose(options) {
    this.#clearSearch();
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
      const entries = getEntries({
        tab: this.activeTab,
        search: this.searchQuery,
        asPlayer: isPlayerPreview
      });

      if (this.selectedEntryId && !entries.some(e => e.id === this.selectedEntryId)) {
        this.selectedEntryId = entries[0]?.id ?? null;
      } else if (!this.selectedEntryId && entries.length > 0) {
        this.selectedEntryId = entries[0].id;
      }

      const decorated = entries.map((e, index) => ({
        ...e,
        selected: e.id === this.selectedEntryId,
        isFirst: index === 0,
        isLast: index === entries.length - 1,
        rightMeta: this.activeTab === "threats"
          ? this.#localizeStatus("threats", e.effectiveStatus)
          : (this.activeTab === "journal" || this.activeTab === "quests") && e.blocks.length > 0
            ? String(e.blocks.length)
            : ""
      }));

      const groups = groupEntriesForIndex(
        decorated,
        this.activeTab,
        key => localize(key)
      );

      return {
        isGM,
        activeTab: this.activeTab,
        groups,
        hasEntries: entries.length > 0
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
        ? { entryId: entry.id, revision: entry.flags.lastRevealedAt }
        : null;

      const doc = game.journal.get(entry.id);
      const enrichedBlocks = await Promise.all(
        entry.blocks.map(async (block, idx) => ({
          ...block,
          isFirst: idx === 0,
          isLast: idx === entry.blocks.length - 1,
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
      if (td.affiliation) parts.push(td.affiliation);
      if (td.location) parts.push(td.location);
      if (td.disposition && td.disposition !== "neutral") {
        parts.push(localize(`LOREKEEPER.Disposition.${td.disposition}`));
      }
      if (entry.effectiveStatus) parts.push(this.#localizeStatus("characters", entry.effectiveStatus));
    } else if (entry.flags.tab === "threats") {
      if (td.threatType) parts.push(localize(`LOREKEEPER.ThreatType.${td.threatType}`));
      if (entry.effectiveStatus) parts.push(this.#localizeStatus("threats", entry.effectiveStatus));
    } else if (entry.flags.tab === "discoveries") {
      if (td.subCategory) parts.push(localize(`LOREKEEPER.DiscoveryCategory.${td.subCategory}`));
    } else if (entry.flags.tab === "quests") {
      if (td.priority) parts.push(localize(`LOREKEEPER.QuestPriority.${td.priority}`));
      if (entry.effectiveStatus) parts.push(this.#localizeStatus("quests", entry.effectiveStatus));
      if (td.giverName) parts.push(td.giverName);
    } else if (entry.flags.tab === "journal") {
      if (td.act) parts.push(td.act);
      if (td.chapter) parts.push(td.chapter);
      if (td.inGameDate) parts.push(td.inGameDate);
    }

    return parts;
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

  static async #onMoveEntryUp(_ev, target) {
    if (!game.user?.isGM) return;
    await reorderEntry(target.dataset.entryId, "up");
    await this.render({ parts: ["sidebar"] });
  }

  static async #onMoveEntryDown(_ev, target) {
    if (!game.user?.isGM) return;
    await reorderEntry(target.dataset.entryId, "down");
    await this.render({ parts: ["sidebar"] });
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
