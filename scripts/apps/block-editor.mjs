import { DEFAULT_THEME_ID, MODULE_ID, SETTINGS } from "../constants.mjs";
import { createBlock, getEntryById, updateBlock } from "../data/repository.mjs";
import { localize } from "../i18n.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class LorekeeperBlockEditor extends HandlebarsApplicationMixin(ApplicationV2) {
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
    },
    actions: {
      pickOverrideImage: LorekeeperBlockEditor.#onPickOverrideImage
    }
  };

  static PARTS = {
    form: { template: `modules/${MODULE_ID}/templates/block-editor.hbs` }
  };

  static openSingleton(opts = {}) {
    const id = opts.blockId
      ? `lorekeeper-block-editor-${opts.entryId}-${opts.blockId}`
      : `lorekeeper-block-editor-new-${opts.entryId}`;
    const existing = foundry.applications.instances.get(id);
    if (existing) {
      existing.bringToFront();
      return existing;
    }
    const app = new this({ ...opts, id });
    app.render({ force: true });
    return app;
  }

  constructor({ entryId, blockId = null, onSaved = null, id } = {}) {
    super(id ? { id } : {});
    this.entryId = entryId;
    this.blockId = blockId;
    this.onSaved = onSaved;
  }

  get title() {
    return localize(
      this.blockId ? "LOREKEEPER.Editor.EditBlock" : "LOREKEEPER.Editor.CreateBlock"
    );
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const theme = game.settings.get(MODULE_ID, SETTINGS.THEME) || DEFAULT_THEME_ID;
    this.element.dataset.theme = theme;
  }

  async _prepareContext() {
    const entry = getEntryById(this.entryId);
    const block = this.blockId ? entry?.blocks.find(b => b.id === this.blockId) : null;
    return {
      isEdit: Boolean(block),
      name: block?.name ?? "",
      inGameDate: block?.inGameDate ?? "",
      content: block?.content ?? "",
      overrides: block?.overrides ?? { name: "", subtitle: "", image: "", status: "" }
    };
  }

  static #onPickOverrideImage() {
    const input = this.element.querySelector("input[name='overrides.image']");
    const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    new Picker({
      type: "image",
      current: input?.value || "",
      callback: path => {
        if (input) input.value = path;
      }
    }).render(true);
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
