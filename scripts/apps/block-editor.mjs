import { MODULE_ID } from "../constants.mjs";
import { createBlock, getEntryById, updateBlock } from "../data/repository.mjs";
import { localize } from "../i18n.mjs";
import { LorekeeperEditorBase } from "./editor-base.mjs";

/**
 * The exact values ProseMirror reports for stored HTML that has not been edited: the
 * stored HTML itself, its rich-text serialization and its source-mode serialization.
 * @param {string} stored
 * @returns {string[]}
 */
function pristineValues(stored) {
  const values = [stored];
  try {
    const { dom } = foundry.prosemirror;
    const doc = dom.parseString(stored);
    values.push(dom.serializeString(doc.content), dom.serializeString(doc.content, { spaces: 4 }));
  } catch {
    // Without ProseMirror only the stored HTML counts as unchanged.
  }
  return values;
}

export class LorekeeperBlockEditor extends LorekeeperEditorBase {
  static DEFAULT_OPTIONS = {
    classes: ["lorekeeper-app", "lorekeeper-editor"],
    tag: "form",
    position: { width: 680, height: "auto" },
    window: {
      title: "LOREKEEPER.Editor.BlockTitle",
      resizable: true
    },
    form: {
      handler: LorekeeperBlockEditor.#onSubmit,
      submitOnChange: false,
      closeOnSubmit: true
    }
  };

  static PARTS = {
    form: { template: `modules/${MODULE_ID}/templates/block-editor.hbs` }
  };

  /**
   * Open the single editor for a new or existing block.
   * @param {{ entryId: string, blockId?: string, onSaved?: Function }} opts
   */
  static open(opts) {
    const target = opts.blockId ? `${opts.entryId}-${opts.blockId}` : `new-${opts.entryId}`;
    return this.openSingleton(`block:${target}`, () => new this({ ...opts, id: `lorekeeper-block-editor-${target}` }));
  }

  /**
   * Values when the editor first rendered, so a save only writes what changed.
   * @type {object|undefined}
   */
  #base;

  /** Stored content shown on open; ProseMirror may re-serialize it without user edits. */
  #initialContent = "";

  /**
   * Editor values known to hold the opened content without edits. Switching between rich
   * text and source mode re-serializes the content, so a switch made while the content is
   * pristine adds the new mode's value.
   * @type {Set<string>}
   */
  #pristineContent = new Set();

  constructor({ entryId, blockId = null, onSaved = null, id } = {}) {
    super({ id });
    this.entryId = entryId;
    this.blockId = blockId;
    this.onSaved = onSaved;
  }

  get title() {
    return localize(
      this.blockId ? "LOREKEEPER.Editor.EditBlock" : "LOREKEEPER.Editor.CreateBlock"
    );
  }

  async _prepareContext(options) {
    const entry = getEntryById(this.entryId);
    const block = this.blockId ? entry?.blocks.find(b => b.id === this.blockId) : null;
    if (options.isFirstRender) this.#initialContent = block?.content ?? "";
    return {
      idPrefix: this.id,
      isEdit: Boolean(block),
      name: block?.name ?? "",
      inGameDate: block?.inGameDate ?? "",
      content: block?.content ?? "",
      overrides: block?.overrides ?? { name: "", subtitle: "", image: "", status: "" }
    };
  }

  /** @inheritDoc */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    if (!this.blockId) return;
    this.#pristineContent = new Set(pristineValues(this.#initialContent));
    this.#trackSourceToggle();
    const formData = new foundry.applications.ux.FormDataExtended(this.element);
    this.#base = this.#readPayload(formData.object, this.#initialContent);
  }

  /**
   * Keep {@link #pristineContent} in step with switches between rich text and source
   * mode, however they happen (the source toggle, the menu's Save, Ctrl+S in source).
   * Whether the content was pristine is noted before each click or key reaches the
   * editor; a switch re-serializes the content, and the new value is pristine only if
   * the old one was.
   */
  #trackSourceToggle() {
    const pm = this.element.querySelector("prose-mirror[name='content']");
    if (!pm) return;
    let pristine = false;
    const note = () => { pristine = this.#pristineContent.has(pm.value); };
    for (const type of ["pointerdown", "click", "keydown"]) pm.addEventListener(type, note, { capture: true });
    const isSourceEditor = node => node instanceof Element && node.classList.contains("source-editor");
    new MutationObserver(records => {
      const switched = records.some(r => [...r.addedNodes, ...r.removedNodes].some(isSourceEditor));
      if (switched && pristine) this.#pristineContent.add(pm.value);
    }).observe(pm, { childList: true, subtree: true });
  }

  /**
   * Current editor content. Content equivalent to what was opened reports the stored HTML,
   * so a save that only changed metadata does not rewrite (or revert) the content.
   * @param {object} raw  Expanded form data.
   */
  #readContent(raw) {
    const pm = this.element.querySelector("prose-mirror[name='content']");
    const value = pm ? pm.value : String(raw.content ?? "");
    return this.#pristineContent.has(value) ? this.#initialContent : value;
  }

  /**
   * @param {object} object   Flat form data.
   * @param {string} content
   */
  #readPayload(object, content) {
    const raw = foundry.utils.expandObject(object);
    return {
      name: String(raw.name ?? "").trim(),
      inGameDate: String(raw.inGameDate ?? "").trim(),
      content,
      overrides: {
        name: String(raw.overrides?.name ?? "").trim(),
        subtitle: String(raw.overrides?.subtitle ?? "").trim(),
        image: String(raw.overrides?.image ?? "").trim(),
        status: String(raw.overrides?.status ?? "").trim()
      }
    };
  }

  static async #onSubmit(_ev, _form, formData) {
    const content = this.#readContent(foundry.utils.expandObject(formData.object));
    const payload = this.#readPayload(formData.object, content);
    const result = this.blockId
      ? await updateBlock(this.entryId, this.blockId, payload, { base: this.#base })
      : await createBlock(this.entryId, payload);

    if (result) this.onSaved?.(result);
  }
}
