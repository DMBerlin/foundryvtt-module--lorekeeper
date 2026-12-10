import {
  CHARACTER_DISPOSITIONS,
  CHARACTER_STATUSES,
  IMAGE_MODES,
  MODULE_ID,
  QUEST_STATUSES,
  THREAT_STATUSES
} from "../constants.mjs";
import { CategoryGoneError, createEntry, getCategories, getCategoryAxis, getEntryById, updateEntry } from "../data/repository.mjs";
import { normalizeEntryFlags, parseTagList } from "../data/helpers.mjs";
import { describeCategories, distinctLabels, isManagedTab, MANAGED_CATEGORY_FIELDS } from "../data/categories.mjs";
import { localize } from "../i18n.mjs";
import { LorekeeperEditorBase } from "./editor-base.mjs";

const options = (ids, prefix) => ids.map(id => ({ id, label: localize(`${prefix}.${id}`) }));

/**
 * Options of a managed category select: the live list, then "No category".
 * @param {string} tab
 * @param {string} stored  The saved entry's value; "" for a new entry.
 */
function categoryOptions(tab, stored) {
  const list = describeCategories(tab, getCategories(tab), localize).map(c => ({ id: c.id, label: c.name }));
  // An unknown id the entry already stores files under "No category" anyway: keep it as that
  // option's value so saving another field does not rewrite it. A draft's pick deleted
  // meanwhile is not kept, so the GM can still save the draft without a category.
  const unknown = stored && !list.some(c => c.id === stored);
  list.push({ id: unknown ? stored : "", label: getCategoryAxis(tab).none });
  return distinctLabels(list);
}

export class LorekeeperEntryEditor extends LorekeeperEditorBase {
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
      // Closed by the handler, so a save rejected for a deleted category keeps the draft open.
      closeOnSubmit: false
    },
    actions: {
      addSubItem: LorekeeperEntryEditor.#onAddSubItem,
      removeSubItem: LorekeeperEntryEditor.#onRemoveSubItem
    }
  };

  static PARTS = {
    form: { template: `modules/${MODULE_ID}/templates/entry-editor.hbs` }
  };

  /**
   * Open the single editor for a new entry or an existing one.
   * An editor that is already open keeps its draft; `defaults` only seed a new one.
   * @param {{ entryId?: string, tab?: string, defaults?: { name?: string, tabData?: object }, onSaved?: Function }} opts
   */
  static open(opts = {}) {
    const target = opts.entryId ?? "new";
    return this.openSingleton(`entry:${target}`, () => new this({ ...opts, id: `lorekeeper-entry-editor-${target}` }));
  }

  /**
   * Unsaved form values, captured before re-rendering for sub-item changes.
   * @type {object|null}
   */
  #draft = null;

  /**
   * Form values when the editor first rendered, so a save only writes what changed.
   * @type {object|undefined}
   */
  #base;

  constructor({ entryId = null, tab = "journal", defaults = null, onSaved = null, id } = {}) {
    super({ id });
    this.entryId = entryId;
    this.tab = tab;
    this.defaults = defaults;
    this.onSaved = onSaved;
    const existing = entryId ? getEntryById(entryId) : null;
    if (existing) this.tab = existing.flags.tab;
    const td = existing?.flags.tabData ?? {};
    this.draftSubItems = foundry.utils.deepClone(
      this.tab === "quests" ? td.objectives ?? [] : this.tab === "threats" ? td.traits ?? [] : []
    );
  }

  get title() {
    return localize(
      this.entryId ? "LOREKEEPER.Editor.EditEntry" : "LOREKEEPER.Editor.CreateEntry"
    );
  }

  async _prepareContext() {
    const existing = this.entryId ? getEntryById(this.entryId) : null;
    const flags = existing?.flags
      ?? normalizeEntryFlags({ tab: this.tab, tabData: this.defaults?.tabData }, this.tab);
    const values = this.#draft ?? { ...flags, name: existing?.name ?? this.defaults?.name ?? "" };
    const field = MANAGED_CATEGORY_FIELDS[this.tab];
    const stored = field ? existing?.flags.tabData[field] ?? "" : "";
    const categories = field ? categoryOptions(this.tab, stored) : [];
    // A draft pick whose category was deleted falls back to the saved category, else "No category".
    const isOption = id => categories.some(c => c.id === id);
    const draftValue = field ? values.tabData[field] ?? "" : "";
    const categoryValue = isOption(draftValue) ? draftValue
      : isOption(stored) ? stored : categories.at(-1)?.id ?? "";
    const imageOverridden = Boolean(existing?.effectiveImage && existing.effectiveImage !== flags.image);

    return {
      idPrefix: this.id,
      isEdit: Boolean(existing),
      tab: this.tab,
      tabLabel: localize(`LOREKEEPER.Tabs.${this.tab}`),
      name: values.name,
      subtitle: values.subtitle,
      firstImpression: values.firstImpression,
      encounterNote: values.encounterNote,
      image: values.image,
      effectiveImage: imageOverridden ? existing.effectiveImage : "",
      imageCredit: values.imageCredit,
      imageMode: values.imageMode,
      status: values.status,
      tags: values.tags.join(", "),
      prepTags: values.prepTags.join(", "),
      tabData: values.tabData,
      subItems: this.draftSubItems,
      isJournal: this.tab === "journal",
      isQuest: this.tab === "quests",
      isDiscovery: this.tab === "discoveries",
      isThreat: this.tab === "threats",
      isCharacter: this.tab === "characters",
      imageModes: options(IMAGE_MODES, "LOREKEEPER.ImageMode"),
      categoryField: field,
      categoryName: getCategoryAxis(this.tab).name,
      categories,
      categoryValue,
      questStatuses: options(QUEST_STATUSES, "LOREKEEPER.QuestStatus"),
      threatStatuses: options(THREAT_STATUSES, "LOREKEEPER.ThreatStatus"),
      characterStatuses: options(CHARACTER_STATUSES, "LOREKEEPER.CharacterStatus"),
      characterDispositions: options(CHARACTER_DISPOSITIONS, "LOREKEEPER.Disposition")
    };
  }

  /** @inheritDoc */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    if (!this.entryId) return;
    this.#syncSubItemsFromDom();
    const formData = new foundry.applications.ux.FormDataExtended(this.element);
    this.#base = foundry.utils.deepClone(this.#readForm(formData.object));
  }

  /** Re-render after the tab's categories changed, keeping every unsaved field. */
  refreshCategories() {
    if (!this.rendered || !isManagedTab(this.tab)) return;
    this.#captureDraft();
    // An untouched select follows the entry (a delete may have moved it to another category).
    const field = MANAGED_CATEGORY_FIELDS[this.tab];
    const stored = this.entryId ? getEntryById(this.entryId)?.flags.tabData[field] : undefined;
    if (stored !== undefined && this.#draft.tabData?.[field] === this.#base?.tabData?.[field]) {
      this.#draft.tabData[field] = stored;
      // A new object: a save already queued keeps the baseline it was submitted with.
      this.#base = { ...this.#base, tabData: { ...this.#base.tabData, [field]: stored } };
    }
    this.render();
  }

  /** Keep every unsaved field when the form re-renders to add or remove a sub-item. */
  #captureDraft() {
    this.#syncSubItemsFromDom();
    const formData = new foundry.applications.ux.FormDataExtended(this.element);
    this.#draft = this.#readForm(formData.object);
  }

  static #onAddSubItem() {
    this.#captureDraft();
    const id = foundry.utils.randomID();
    if (this.tab === "quests") {
      this.draftSubItems.push({ id, text: "", status: "active", revealed: false });
    } else if (this.tab === "threats") {
      this.draftSubItems.push({ id, label: "", text: "", revealed: false });
    }
    this.render();
  }

  static #onRemoveSubItem(_ev, target) {
    this.#captureDraft();
    const idx = Number(target.dataset.index);
    if (Number.isInteger(idx)) this.draftSubItems.splice(idx, 1);
    this.render();
  }

  #syncSubItemsFromDom() {
    const rows = this.element?.querySelectorAll(".lk-subitem-row");
    if (!rows) return;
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

  /**
   * Turn flat form values into the entry payload shape. Validation and
   * dropping of empty sub-items happen in `normalizeEntryFlags`.
   * @param {object} object  Flat form data.
   */
  #readForm(object) {
    const raw = foundry.utils.expandObject(object);
    const str = key => String(raw[key] ?? "").trim();
    const tabData = {};
    if (this.tab === "journal") {
      Object.assign(tabData, {
        act: raw.act,
        chapter: str("chapter"),
        sessionNumber: Number(raw.sessionNumber) || 1,
        inGameDate: str("inGameDate")
      });
    } else if (this.tab === "quests") {
      Object.assign(tabData, {
        priority: raw.priority,
        questStatus: raw.questStatus,
        giverName: str("giverName"),
        objectives: this.draftSubItems
      });
    } else if (this.tab === "discoveries") {
      tabData.subCategory = raw.subCategory;
    } else if (this.tab === "threats") {
      Object.assign(tabData, {
        threatType: raw.threatType,
        threatStatus: raw.threatStatus,
        traits: this.draftSubItems
      });
    } else if (this.tab === "characters") {
      Object.assign(tabData, {
        disposition: raw.disposition,
        affiliation: raw.affiliation,
        location: str("location")
      });
    }

    return {
      name: str("name"),
      subtitle: str("subtitle"),
      firstImpression: str("firstImpression"),
      encounterNote: str("encounterNote"),
      image: str("image"),
      imageCredit: str("imageCredit"),
      imageMode: raw.imageMode,
      status: str("status"),
      tags: parseTagList(raw.tags),
      prepTags: parseTagList(raw.prepTags),
      tabData
    };
  }

  static async #onSubmit(_ev, _form, formData) {
    this.#syncSubItemsFromDom();
    const payload = this.#readForm(formData.object);
    let doc;
    try {
      doc = this.entryId
        ? await updateEntry(this.entryId, payload, { base: this.#base })
        : await createEntry(this.tab, payload);
    } catch (err) {
      if (!(err instanceof CategoryGoneError)) throw err;
      ui.notifications.warn(localize("LOREKEEPER.Categories.Errors.gone"));
      this.refreshCategories();
      return;
    }
    if (doc) this.onSaved?.(doc);
    await this.close();
  }
}
