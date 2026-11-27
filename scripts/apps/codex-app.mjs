import {
  DEFAULT_THEME_ID,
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
const ART_PILLAR_TABS = new Set(["discoveries", "threats", "characters"]);

function enrichHtml(html) {
  const impl = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  return impl.enrichHTML(String(html ?? ""), { async: true });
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
  activePrepTag = "";
  silentMode = false;

  #escHandler = null;
  #searchTimer = null;

  /** Open directly to a specific tab and entry. */
  async openEntry(tab, entryId) {
    if (TABS.includes(tab)) this.activeTab = tab;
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
    this.element.dataset.hasArt = String(ART_PILLAR_TABS.has(this.activeTab));

    const searchInput = this.element.querySelector("input[name='lk-search']");
    if (searchInput && !searchInput.dataset.bound) {
      searchInput.dataset.bound = "1";
      searchInput.addEventListener("input", ev => {
        window.clearTimeout(this.#searchTimer);
        this.#searchTimer = window.setTimeout(() => {
          this.searchQuery = ev.target.value;
          this.render({ parts: ["sidebar", "detail"] });
        }, 180);
      });
    }

    const prepSelect = this.element.querySelector("select[name='lk-prep-tag']");
    if (prepSelect && !prepSelect.dataset.bound) {
      prepSelect.dataset.bound = "1";
      prepSelect.addEventListener("change", ev => {
        this.activePrepTag = ev.target.value;
        this.render({ parts: ["sidebar", "detail"] });
      });
    }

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
        searchOpen: this.searchOpen || Boolean(this.searchQuery),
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
        prepTag: this.activePrepTag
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
        key => game.i18n.localize(key)
      );

      return {
        isGM,
        activeTab: this.activeTab,
        groups,
        hasEntries: entries.length > 0
      };
    }

    if (partId === "detail") {
      const entry = getEntryById(this.selectedEntryId);
      const hasArtPillar = ART_PILLAR_TABS.has(this.activeTab);
      const base = {
        isGM,
        activeTab: this.activeTab,
        hasArtPillar,
        tabTitle: game.i18n.localize(`LOREKEEPER.Tabs.${this.activeTab}`),
        tabIcon: TAB_ICONS[this.activeTab]
      };

      if (!entry || entry.flags.tab !== this.activeTab) {
        return { ...base, entry: null };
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

      const metaParts = this.#buildCapsMetaLine(entry);

      return {
        ...base,
        entry: {
          ...entry,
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
        parts.push(game.i18n.localize(`LOREKEEPER.Disposition.${td.disposition}`));
      }
      if (entry.effectiveStatus) parts.push(this.#localizeStatus("characters", entry.effectiveStatus));
    } else if (entry.flags.tab === "threats") {
      if (td.threatType) parts.push(game.i18n.localize(`LOREKEEPER.ThreatType.${td.threatType}`));
      if (entry.effectiveStatus) parts.push(this.#localizeStatus("threats", entry.effectiveStatus));
    } else if (entry.flags.tab === "discoveries") {
      if (td.subCategory) parts.push(game.i18n.localize(`LOREKEEPER.DiscoveryCategory.${td.subCategory}`));
    } else if (entry.flags.tab === "quests") {
      if (td.priority) parts.push(game.i18n.localize(`LOREKEEPER.QuestPriority.${td.priority}`));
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

  static async #onToggleSearch() {
    this.searchOpen = !this.searchOpen;
    if (!this.searchOpen && this.searchQuery) {
      this.searchQuery = "";
      await this.render({ parts: ["header", "sidebar", "detail"] });
      return;
    }
    await this.render({ parts: ["header"] });
    if (this.searchOpen) {
      this.element.querySelector("input[name='lk-search']")?.focus();
    }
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
