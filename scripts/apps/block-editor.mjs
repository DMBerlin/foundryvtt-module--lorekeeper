import { MODULE_ID } from "../constants.mjs";
import { createBlock, getEntryById, updateBlock } from "../data/repository.mjs";
import { localize } from "../i18n.mjs";
import { LorekeeperEditorBase } from "./editor-base.mjs";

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

  async _prepareContext() {
    const entry = getEntryById(this.entryId);
    const block = this.blockId ? entry?.blocks.find(b => b.id === this.blockId) : null;
    return {
      idPrefix: this.id,
      isEdit: Boolean(block),
      name: block?.name ?? "",
      inGameDate: block?.inGameDate ?? "",
      content: block?.content ?? "",
      overrides: block?.overrides ?? { name: "", subtitle: "", image: "", status: "" }
    };
  }

  static async #onSubmit(_ev, _form, formData) {
    const raw = foundry.utils.expandObject(formData.object);
    const pm = this.element.querySelector("prose-mirror[name='content']");
    const content = pm ? pm.value : String(raw.content ?? "");

    const payload = {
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

    const result = this.blockId
      ? await updateBlock(this.entryId, this.blockId, payload)
      : await createBlock(this.entryId, payload);

    if (result) this.onSaved?.(result);
  }
}
