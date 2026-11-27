import {
  CHARACTER_STATUSES,
  DEFAULT_THEME_ID,
  DISCOVERY_CATEGORIES,
  DISPLAY_MODES,
  MODULE_ID,
  QUEST_PRIORITIES,
  QUEST_STATUSES,
  SETTINGS,
  TABS,
  TAB_ICONS,
  THREAT_TYPES
} from "../constants.mjs";
import {
  cycleQuestObjective,
  deleteBlock,
  deleteEntry,
  getAllPrepTags,
  getEntries,
  getEntryById,
  getUnreadCounts,
  markEntryRead,
  reorderBlock,
  reorderEntry,
  setBlockRevealed,
  setEntryRevealed,
  toggleSubItemRevealed
} from "../data/repository.mjs";
import { LorekeeperEntryEditor } from "./entry-editor.mjs";
import { LorekeeperBlockEditor } from "./block-editor.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

function enrichHtml(html) {
  const impl = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  return impl.enrichHTML(String(html ?? ""), { async: true });
}

function getFiltersForTab(tab) {
  switch (tab) {
    case "quests":
      return [
        { id: "all", label: "LOREKEEPER.Filters.all" },
        ...QUEST_PRIORITIES.map(p => ({ id: p, label: `LOREKEEPER.QuestPriority.${p}` })),
        ...QUEST_STATUSES.filter(s => s !== "active").map(s => ({
          id: s,
          label: `LOREKEEPER.QuestStatus.${s}`
        }))
      ];
    case "discoveries":
      return [
        { id: "all", label: "LOREKEEPER.Filters.all" },
        ...DISCOVERY_CATEGORIES.map(c => ({ id: c, label: `LOREKEEPER.DiscoveryCategory.${c}` }))
      ];
    case "threats":
      return [
        { id: "all", label: "LOREKEEPER.Filters.all" },
        ...THREAT_TYPES.map(t => ({ id: t, label: `LOREKEEPER.ThreatType.${t}` }))
      ];
    case "characters":
      return [
        { id: "all", label: "LOREKEEPER.Filters.all" },
        ...CHARACTER_STATUSES.map(s => ({ id: s, label: `LOREKEEPER.CharacterStatus.${s}` }))
      ];
    default:
      return [];
  }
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
      setFilter: LorekeeperApp.#onSetFilter,
      toggleViewMode: LorekeeperApp.#onToggleViewMode,
      toggleSilentMode: LorekeeperApp.#onToggleSilentMode,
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
      scrollable: [".lk-entry-list"]
    },
    detail: {
      template: `modules/${MODULE_ID}/templates/codex-detail.hbs`,
      scrollable: [".lk-detail-scroll"]
    }
  };

  activeTab = "journal";
  selectedEntryId = null;
  searchQuery = "";
  activeFilter = "all";
  activePrepTag = "";
  characterViewMode = "list";
  silentMode = false;

  #escHandler = null;
  #searchTimer = null;

  /** Open directly to a specific tab and entry. */
  async openEntry(tab, entryId) {
    if (TABS.includes(tab)) {
      this.activeTab = tab;
      this.activeFilter = "all";
    }
    this.selectedEntryId = entryId ?? null;
    if (entryId) await markEntryRead(entryId);
    await this.render({ force: true });
  }

  /** Refresh open UI when underlying JournalEntry / Page documents change. */
  refreshFromHook() {
    if (!this.rendered) return;
    this.render({ parts: ["header", "sidebar", "detail"] });
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const theme = game.settings.get(MODULE_ID, SETTINGS.THEME) || DEFAULT_THEME_ID;
    const displayMode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.FULLSCREEN;
    this.element.dataset.theme = theme;
    this.element.dataset.displayMode = displayMode;

    // Bind search & prepTag inputs in header
    const searchInput = this.element.querySelector("input[name='lk-search']");
    if (searchInput) {
      searchInput.addEventListener("input", ev => {
        window.clearTimeout(this.#searchTimer);
        this.#searchTimer = window.setTimeout(() => {
          this.searchQuery = ev.target.value;
          this.render({ parts: ["sidebar", "detail"] });
        }, 180);
      });
    }

    const prepSelect = this.element.querySelector("select[name='lk-prep-tag']");
    if (prepSelect) {
      prepSelect.addEventListener("change", ev => {
        this.activePrepTag = ev.target.value;
        this.render({ parts: ["sidebar", "detail"] });
      });
    }

    // Bind ESC to close
    if (!this.#escHandler) {
      this.#escHandler = ev => {
        if (ev.key === "Escape" && this.rendered) {
          const openDialogs = document.querySelectorAll(".lorekeeper-editor");
          if (openDialogs.length === 0) this.close();
        }
      };
      window.addEventListener("keydown", this.#escHandler);
    }
  }

  async _onClose(options) {
    if (this.#escHandler) {
      window.removeEventListener("keydown", this.#escHandler);
      this.#escHandler = null;
    }
    return super._onClose(options);
  }

  async _preparePartContext(partId, context) {
    const isGM = Boolean(game.user?.isGM);

    if (partId === "header") {
      const unread = getUnreadCounts();
      return {
        isGM,
        worldTitle: game.world?.title ?? game.i18n.localize("LOREKEEPER.Title"),
        activeTab: this.activeTab,
        searchQuery: this.searchQuery,
        activePrepTag: this.activePrepTag,
        prepTags: isGM ? getAllPrepTags() : [],
        silentMode: this.silentMode,
        tabs: TABS.map(id => ({
          id,
          icon: TAB_ICONS[id],
          label: game.i18n.localize(`LOREKEEPER.Tabs.${id}`),
          active: id === this.activeTab,
          unreadCount: unread.byTab[id] ?? 0
        }))
      };
    }

    if (partId === "sidebar") {
      const entries = getEntries({
        tab: this.activeTab,
        search: this.searchQuery,
        filter: this.activeFilter,
        prepTag: this.activePrepTag
      });

      // Keep selection valid
      if (this.selectedEntryId && !entries.some(e => e.id === this.selectedEntryId)) {
        this.selectedEntryId = entries[0]?.id ?? null;
      } else if (!this.selectedEntryId && entries.length > 0) {
        this.selectedEntryId = entries[0].id;
      }

      const filters = getFiltersForTab(this.activeTab).map(f => ({
        ...f,
        label: game.i18n.localize(f.label),
        active: f.id === this.activeFilter
      }));

      return {
        isGM,
        activeTab: this.activeTab,
        isCharacters: this.activeTab === "characters",
        characterViewMode: this.characterViewMode,
        filters,
        hasFilters: filters.length > 0,
        entries: entries.map((e, index) => ({
          ...e,
          selected: e.id === this.selectedEntryId,
          isFirst: index === 0,
          isLast: index === entries.length - 1,
          statusLabel: this.#localizeStatus(e.flags.tab, e.effectiveStatus)
        }))
      };
    }

    if (partId === "detail") {
      const entry = getEntryById(this.selectedEntryId);
      if (!entry || entry.flags.tab !== this.activeTab) {
        return { isGM, entry: null, activeTab: this.activeTab };
      }

      const enrichedBlocks = await Promise.all(
        entry.blocks.map(async (block, idx) => ({
          ...block,
          isFirst: idx === 0,
          isLast: idx === entry.blocks.length - 1,
          enrichedContent: await enrichHtml(block.content),
          hasOverrides: Boolean(
            block.overrides.name ||
            block.overrides.subtitle ||
            block.overrides.image ||
            block.overrides.status
          )
        }))
      );

      return {
        isGM,
        activeTab: this.activeTab,
        entry: {
          ...entry,
          statusLabel: this.#localizeStatus(entry.flags.tab, entry.effectiveStatus),
          tabLabel: game.i18n.localize(`LOREKEEPER.Tabs.${entry.flags.tab}`),
          isJournal: entry.flags.tab === "journal",
          isQuest: entry.flags.tab === "quests",
          isDiscovery: entry.flags.tab === "discoveries",
          isThreat: entry.flags.tab === "threats",
          isCharacter: entry.flags.tab === "characters",
          priorityLabel: entry.flags.tab === "quests"
            ? game.i18n.localize(`LOREKEEPER.QuestPriority.${entry.flags.tabData.priority}`)
            : "",
          subCategoryLabel: entry.flags.tab === "discoveries"
            ? game.i18n.localize(`LOREKEEPER.DiscoveryCategory.${entry.flags.tabData.subCategory}`)
            : "",
          threatTypeLabel: entry.flags.tab === "threats"
            ? game.i18n.localize(`LOREKEEPER.ThreatType.${entry.flags.tabData.threatType}`)
            : "",
          dispositionLabel: entry.flags.tab === "characters"
            ? game.i18n.localize(`LOREKEEPER.Disposition.${entry.flags.tabData.disposition}`)
            : "",
          blocks: enrichedBlocks
        }
      };
    }

    return context;
  }

  #localizeStatus(tab, status) {
    if (!status) return "";
    const keyMap = {
      quests: `LOREKEEPER.QuestStatus.${status}`,
      threats: `LOREKEEPER.ThreatStatus.${status}`,
      characters: `LOREKEEPER.CharacterStatus.${status}`
    };
    const key = keyMap[tab];
    return key && game.i18n.has(key) ? game.i18n.localize(key) : status;
  }

  /* ---- Actions ---- */

  static #onClose() {
    this.close();
  }

  static async #onSelectTab(_ev, target) {
    const tab = target.dataset.tab;
    if (!TABS.includes(tab) || tab === this.activeTab) return;
    this.activeTab = tab;
    this.activeFilter = "all";
    this.selectedEntryId = null;
    await this.render({ parts: ["header", "sidebar", "detail"] });
  }

  static async #onSelectEntry(_ev, target) {
    const entryId = target.dataset.entryId;
    if (!entryId) return;
    this.selectedEntryId = entryId;
    await markEntryRead(entryId);
    await this.render({ parts: ["header", "sidebar", "detail"] });
  }

  static #onSetFilter(_ev, target) {
    this.activeFilter = target.dataset.filter || "all";
    this.render({ parts: ["sidebar", "detail"] });
  }

  static #onToggleViewMode() {
    this.characterViewMode = this.characterViewMode === "list" ? "grid" : "list";
    this.render({ parts: ["sidebar"] });
  }

  static #onToggleSilentMode() {
    this.silentMode = !this.silentMode;
    this.render({ parts: ["header"] });
  }

  static #onNewEntry() {
    if (!game.user?.isGM) return;
    new LorekeeperEntryEditor({
      tab: this.activeTab,
      onSaved: entry => {
        this.selectedEntryId = entry.id;
        this.render({ parts: ["header", "sidebar", "detail"] });
      }
    }).render({ force: true });
  }

  static #onEditEntry(_ev, target) {
    if (!game.user?.isGM) return;
    const entryId = target.dataset.entryId || this.selectedEntryId;
    if (!entryId) return;
    new LorekeeperEntryEditor({
      entryId,
      tab: this.activeTab,
      onSaved: () => this.render({ parts: ["header", "sidebar", "detail"] })
    }).render({ force: true });
  }

  static async #onDeleteEntry(_ev, target) {
    if (!game.user?.isGM) return;
    const entryId = target.dataset.entryId || this.selectedEntryId;
    const entry = getEntryById(entryId);
    if (!entry) return;

    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("LOREKEEPER.Actions.DeleteEntry") },
      content: `<p>${game.i18n.format("LOREKEEPER.Confirm.DeleteEntry", {
        name: foundry.utils.escapeHTML(entry.effectiveName)
      })}</p>`
    });
    if (!confirmed) return;

    await deleteEntry(entryId);
    if (this.selectedEntryId === entryId) this.selectedEntryId = null;
    await this.render({ parts: ["header", "sidebar", "detail"] });
  }

  static async #onToggleRevealEntry(_ev, target) {
    if (!game.user?.isGM) return;
    const entryId = target.dataset.entryId || this.selectedEntryId;
    const entry = getEntryById(entryId);
    if (!entry) return;
    await setEntryRevealed(entryId, !entry.revealed, { silent: this.silentMode });
    await this.render({ parts: ["header", "sidebar", "detail"] });
  }

  static async #onMoveEntryUp(_ev, target) {
    await reorderEntry(target.dataset.entryId, "up");
    await this.render({ parts: ["sidebar"] });
  }

  static async #onMoveEntryDown(_ev, target) {
    await reorderEntry(target.dataset.entryId, "down");
    await this.render({ parts: ["sidebar"] });
  }

  static #onNewBlock() {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    new LorekeeperBlockEditor({
      entryId: this.selectedEntryId,
      onSaved: () => this.render({ parts: ["sidebar", "detail"] })
    }).render({ force: true });
  }

  static #onEditBlock(_ev, target) {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    const blockId = target.dataset.blockId;
    if (!blockId) return;
    new LorekeeperBlockEditor({
      entryId: this.selectedEntryId,
      blockId,
      onSaved: () => this.render({ parts: ["sidebar", "detail"] })
    }).render({ force: true });
  }

  static async #onDeleteBlock(_ev, target) {
    if (!game.user?.isGM || !this.selectedEntryId) return;
    const blockId = target.dataset.blockId;
    if (!blockId) return;

    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("LOREKEEPER.Actions.DeleteBlock") },
      content: `<p>${game.i18n.localize("LOREKEEPER.Confirm.DeleteBlock")}</p>`
    });
    if (!confirmed) return;

    await deleteBlock(this.selectedEntryId, blockId);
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
    await this.render({ parts: ["header", "sidebar", "detail"] });
  }

  static async #onMoveBlockUp(_ev, target) {
    await reorderBlock(this.selectedEntryId, target.dataset.blockId, "up");
    await this.render({ parts: ["sidebar", "detail"] });
  }

  static async #onMoveBlockDown(_ev, target) {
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
