import { MODULE_ID } from "../constants.mjs";
import { sanitizeBlockContentForPlayer, toggleBlockSecret } from "../data/repository.mjs";

const { JournalEntryPageHandlebarsSheet } = foundry.applications.sheets.journal;

/**
 * Native journal sheet for `lorekeeper.block` pages, so blocks read and edit
 * correctly when opened from Foundry's own journal instead of the codex.
 */
export class LorekeeperBlockPageSheet extends JournalEntryPageHandlebarsSheet {
  static DEFAULT_OPTIONS = {
    classes: ["text", "lorekeeper-block-page"],
    window: { icon: "fa-solid fa-book-atlas" }
  };

  static EDIT_PARTS = {
    header: super.EDIT_PARTS.header,
    content: { template: `modules/${MODULE_ID}/templates/block-page-edit.hbs` },
    footer: super.EDIT_PARTS.footer
  };

  static VIEW_PARTS = {
    content: { template: `modules/${MODULE_ID}/templates/block-page-view.hbs`, root: true }
  };

  /** @inheritDoc */
  async _prepareContentContext(context, options) {
    await super._prepareContentContext(context, options);
    const system = this.page.system;
    context.system = system;
    context.systemFields = system.schema.fields;
    if (this.isView) {
      const isGM = Boolean(game.user?.isGM);
      const html = isGM
        ? system.content
        : sanitizeBlockContentForPlayer(system.content, { relativeTo: this.page });
      context.enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(html, {
        relativeTo: this.page,
        secrets: isGM
      });
    }
  }

  /**
   * Persist native secret reveals to `system.content`. In view mode the page renders
   * as a plain element inside the parent JournalEntrySheet form, whose own handler
   * would write `text.content`; intercept the event here and stop it bubbling up.
   * @inheritDoc
   */
  _attachFrameListeners() {
    super._attachFrameListeners();
    if (this.element.tagName === "FORM") return;
    this.element.addEventListener("change", event => this.#onSecretChange(event));
  }

  /** @inheritDoc */
  _onChangeForm(formConfig, event) {
    if (this.#onSecretChange(event)) return;
    super._onChangeForm(formConfig, event);
  }

  /**
   * @param {Event} event
   * @returns {boolean} Whether the event was a secret toggle handled here.
   */
  #onSecretChange(event) {
    if (!this.isView || !foundry.utils.isElementInstanceOf(event.target, foundry.applications.elements.HTMLSecretBlockElement)) return false;
    event.stopPropagation();
    toggleBlockSecret(this.page, event.target.secret?.id)
      .catch(err => console.error(`${MODULE_ID} | Failed to toggle secret`, err));
    return true;
  }
}
