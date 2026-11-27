import {
  CHARACTER_DISPOSITIONS,
  CHARACTER_STATUSES,
  DEFAULT_THEME_ID,
  DISCOVERY_CATEGORIES,
  IMAGE_MODES,
  MODULE_ID,
  QUEST_PRIORITIES,
  QUEST_STATUSES,
  SETTINGS,
  THREAT_STATUSES,
  THREAT_TYPES
} from "../constants.mjs";
import { createEntry, getEntryById, updateBlock, updateEntry } from "../data/repository.mjs";
import { defaultTabData, parseTagList } from "../data/helpers.mjs";
import { localize } from "../i18n.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class LorekeeperEntryEditor extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["lorekeeper-app", "lorekeeper-editor"],
    tag: "form",
    position: { width: 640, height: "auto" },
    window: {
      title: "LOREKEEPER.Editor.EntryTitle",
      resizable: true
    },
    form: {
      handler: LorekeeperEntryEditor.#onSubmit,
      submitOnChange: false,
      closeOnSubmit: true
    },
    actions: {
      pickImage: LorekeeperEntryEditor.#onPickImage,
      addSubItem: LorekeeperEntryEditor.#onAddSubItem,
      removeSubItem: LorekeeperEntryEditor.#onRemoveSubItem
    }
  };

  static PARTS = {
    form: { template: `modules/${MODULE_ID}/templates/entry-editor.hbs` }
  };

  static #openWindows = new Map();

  static openSingleton(opts = {}) {
    const key = opts.entryId ? `entry:${opts.entryId}` : "entry:new";
    const existing = this.#openWindows.get(key);
    if (existing) {
      if (existing.rendered) existing.bringToFront();
      return existing;
    }
    const id = opts.entryId
      ? `lorekeeper-entry-editor-${opts.entryId}`
      : "lorekeeper-entry-editor-new";
    const app = new this({ ...opts, id, singletonKey: key });
    this.#openWindows.set(key, app);
    app.render({ force: true });
    return app;
  }

  constructor({ entryId = null, tab = "journal", onSaved = null, id, singletonKey = null } = {}) {
    super(id ? { id } : {});
    this._singletonKey = singletonKey;
    this.entryId = entryId;
    this.tab = tab;
    this.onSaved = onSaved;
    const existing = entryId ? getEntryById(entryId) : null;
    if (existing) this.tab = existing.flags.tab;
    this.initialEffectiveImage = existing?.effectiveImage ?? "";
    this.draftSubItems = existing
      ? foundry.utils.deepClone(
          this.tab === "quests"
            ? existing.flags.tabData.objectives ?? []
            : this.tab === "threats"
              ? existing.flags.tabData.traits ?? []
              : []
        )
      : [];
  }

  async _onClose(options) {
    if (this._singletonKey) {
      LorekeeperEntryEditor.#openWindows.delete(this._singletonKey);
    }
    return super._onClose(options);
  }

  get title() {
    return localize(
      this.entryId ? "LOREKEEPER.Editor.EditEntry" : "LOREKEEPER.Editor.CreateEntry"
    );
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const theme = game.settings.get(MODULE_ID, SETTINGS.THEME) || DEFAULT_THEME_ID;
    this.element.dataset.theme = theme;
  }

  async _prepareContext() {
    const existing = this.entryId ? getEntryById(this.entryId) : null;
    const flags = existing?.flags ?? {
      tab: this.tab,
      subtitle: "",
      image: "",
      imageMode: this.tab === "characters" || this.tab === "threats" ? "portrait" : "banner",
      status: this.tab === "characters" ? "alive" : this.tab === "threats" ? "active" : this.tab === "quests" ? "active" : "",
      tags: [],
      prepTags: [],
      tabData: defaultTabData(this.tab)
    };

    return {
      isEdit: Boolean(existing),
      tab: this.tab,
      tabLabel: localize(`LOREKEEPER.Tabs.${this.tab}`),
      name: existing?.name ?? "",
      subtitle: flags.subtitle ?? "",
      firstImpression: flags.firstImpression ?? "",
      encounterNote: flags.encounterNote ?? "",
      image: existing?.effectiveImage || flags.image || "",
      imageCredit: flags.imageCredit ?? "",
      imageMode: flags.imageMode,
      status: flags.status ?? "",
      tags: (flags.tags ?? []).join(", "),
      prepTags: (flags.prepTags ?? []).join(", "),
      tabData: flags.tabData ?? defaultTabData(this.tab),
      subItems: this.draftSubItems,
      isJournal: this.tab === "journal",
      isQuest: this.tab === "quests",
      isDiscovery: this.tab === "discoveries",
      isThreat: this.tab === "threats",
      isCharacter: this.tab === "characters",
      imageModes: IMAGE_MODES.map(id => ({ id, label: localize(`LOREKEEPER.ImageMode.${id}`) })),
      questPriorities: QUEST_PRIORITIES.map(id => ({ id, label: localize(`LOREKEEPER.QuestPriority.${id}`) })),
      questStatuses: QUEST_STATUSES.map(id => ({ id, label: localize(`LOREKEEPER.QuestStatus.${id}`) })),
      discoveryCategories: DISCOVERY_CATEGORIES.map(id => ({ id, label: localize(`LOREKEEPER.DiscoveryCategory.${id}`) })),
      threatTypes: THREAT_TYPES.map(id => ({ id, label: localize(`LOREKEEPER.ThreatType.${id}`) })),
      threatStatuses: THREAT_STATUSES.map(id => ({ id, label: localize(`LOREKEEPER.ThreatStatus.${id}`) })),
      characterStatuses: CHARACTER_STATUSES.map(id => ({ id, label: localize(`LOREKEEPER.CharacterStatus.${id}`) })),
      characterDispositions: CHARACTER_DISPOSITIONS.map(id => ({ id, label: localize(`LOREKEEPER.Disposition.${id}`) }))
    };
  }

  static #onPickImage() {
    const input = this.element.querySelector("input[name='image']");
    const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    new Picker({
      type: "image",
      current: input?.value || "",
      callback: path => {
        if (input) input.value = path;
      }
    }).render(true);
  }

  static #onAddSubItem() {
    this.#syncSubItemsFromDom();
    if (this.tab === "quests") {
      this.draftSubItems.push({
        id: foundry.utils.randomID(),
        text: "",
        status: "active",
        revealed: true
      });
    } else if (this.tab === "threats") {
      this.draftSubItems.push({
        id: foundry.utils.randomID(),
        label: "",
        text: "",
        revealed: true
      });
    }
    this.render({ force: true });
  }

  static #onRemoveSubItem(_ev, target) {
    this.#syncSubItemsFromDom();
    const idx = Number(target.dataset.index);
    if (!Number.isNaN(idx)) this.draftSubItems.splice(idx, 1);
    this.render({ force: true });
  }

  #syncSubItemsFromDom() {
    const rows = this.element?.querySelectorAll(".lk-subitem-row") ?? [];
    if (!rows.length) return;
    this.draftSubItems = [...rows].map(row => {
      const id = row.dataset.itemId || foundry.utils.randomID();
      const text = row.querySelector("[data-field='text']")?.value?.trim() ?? "";
      const revealed = Boolean(row.querySelector("[data-field='revealed']")?.checked);
      if (this.tab === "quests") {
        const status = row.querySelector("[data-field='status']")?.value || "active";
        return { id, text, status, revealed };
      }
      const label = row.querySelector("[data-field='label']")?.value?.trim() ?? "";
      return { id, label, text, revealed };
    });
  }

  static async #onSubmit(_ev, _form, formData) {
    this.#syncSubItemsFromDom();
    const raw = foundry.utils.expandObject(formData.object);

    const tabData = defaultTabData(this.tab);
    if (this.tab === "journal") {
      tabData.act = String(raw.act ?? "").trim();
      tabData.chapter = String(raw.chapter ?? "").trim();
      tabData.sessionNumber = Number(raw.sessionNumber ?? 1) || 1;
      tabData.inGameDate = String(raw.inGameDate ?? "").trim();
    } else if (this.tab === "quests") {
      tabData.priority = raw.priority || "main";
      tabData.questStatus = raw.questStatus || "active";
      tabData.giverName = String(raw.giverName ?? "").trim();
      tabData.objectives = this.draftSubItems.filter(o => o.text);
    } else if (this.tab === "discoveries") {
      tabData.subCategory = raw.subCategory || "places";
      tabData.isHandout = Boolean(raw.isHandout);
    } else if (this.tab === "threats") {
      tabData.threatType = raw.threatType || "antagonist";
      tabData.threatStatus = raw.threatStatus || "active";
      tabData.traits = this.draftSubItems.filter(t => t.text || t.label);
    } else if (this.tab === "characters") {
      tabData.disposition = raw.disposition || "neutral";
      tabData.affiliation = String(raw.affiliation ?? "").trim();
      tabData.location = String(raw.location ?? "").trim();
    }

    const status = this.tab === "quests"
      ? tabData.questStatus
      : this.tab === "threats"
        ? tabData.threatStatus
        : String(raw.status ?? "");

    const newImage = String(raw.image ?? "").trim();
    const payload = {
      name: String(raw.name ?? "").trim(),
      subtitle: String(raw.subtitle ?? "").trim(),
      firstImpression: String(raw.firstImpression ?? "").trim(),
      encounterNote: String(raw.encounterNote ?? "").trim(),
      image: newImage,
      imageCredit: String(raw.imageCredit ?? "").trim(),
      imageMode: raw.imageMode || "portrait",
      status,
      tags: parseTagList(raw.tags),
      prepTags: parseTagList(raw.prepTags),
      tabData
    };

    const doc = this.entryId
      ? await updateEntry(this.entryId, payload)
      : await createEntry(this.tab, payload);

    // If GM changed the displayed image on an entry whose revealed block(s) had an image override,
    // clear those revealed overrides so the newly chosen image takes effect immediately.
    if (this.entryId && newImage !== this.initialEffectiveImage) {
      const updated = getEntryById(this.entryId);
      for (const block of updated?.blocks ?? []) {
        if (block.revealed && block.overrides?.image) {
          await updateBlock(this.entryId, block.id, {
            name: block.name,
            inGameDate: block.inGameDate,
            content: block.content,
            overrides: { ...block.overrides, image: "" }
          });
        }
      }
    }

    if (doc) this.onSaved?.(doc);
  }
}
