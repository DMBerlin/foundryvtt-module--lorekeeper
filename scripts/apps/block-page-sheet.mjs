import { MODULE_ID } from "../constants.mjs";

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
      context.enriched = await foundry.applications.ux.TextEditor.implementation.enrichHTML(system.content, {
        relativeTo: this.page,
        secrets: this.page.isOwner
      });
    }
  }
}
