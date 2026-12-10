import { MODULE_ID } from "../constants.mjs";
import { applyTheme } from "../themes/registry.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Shared base for Lorekeeper editor windows.
 *
 * Editors are singletons per edited target. The registry is filled synchronously
 * before the first render, because `foundry.applications.instances` only receives
 * the app after its first render resolves, which would allow duplicate windows on
 * fast double-clicks.
 */
export class LorekeeperEditorBase extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {Map<string, LorekeeperEditorBase>} */
  static #open = new Map();

  /** Key in the shared singleton registry, set by {@link openSingleton}. */
  singletonKey = null;

  /**
   * Open (or focus) the single editor for a given key.
   * @param {string} key   Unique key for the edited target.
   * @param {() => LorekeeperEditorBase} create
   * @returns {LorekeeperEditorBase}
   */
  static openSingleton(key, create) {
    const existing = LorekeeperEditorBase.#open.get(key);
    if (existing) {
      if (existing.rendered) existing.bringToFront();
      return existing;
    }
    const app = create();
    app.singletonKey = key;
    LorekeeperEditorBase.#open.set(key, app);
    app.render({ force: true })
      .then(() => {
        if (!app.rendered) app.#release();
      })
      .catch(err => {
        app.#release();
        console.error(`${MODULE_ID} | Failed to open editor "${key}"`, err);
      });
    return app;
  }

  #release() {
    if (LorekeeperEditorBase.#open.get(this.singletonKey) === this) {
      LorekeeperEditorBase.#open.delete(this.singletonKey);
    }
  }

  /** Close every open Lorekeeper editor window (entering Player Preview). */
  static closeAll() {
    for (const app of [...LorekeeperEditorBase.#open.values()]) {
      app.close();
    }
  }

  /** @inheritDoc */
  _onRender(context, options) {
    super._onRender(context, options);
    applyTheme(this.element);
    if (foundry.applications.instances.get("lorekeeper-codex")?.playerPreview) this.close();
  }

  /** @inheritDoc */
  _onClose(options) {
    this.#release();
    super._onClose(options);
  }
}
