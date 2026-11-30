import { MODULE_ID } from "../constants.mjs";
import { CATEGORY_DIALOG_CLASS, describeCategories, distinctLabels, isManagedTab } from "../data/categories.mjs";
import {
  countCategoryUsage,
  countUncategorized,
  createCategory,
  deleteCategoryOf,
  getCategories,
  getCategoryAxis,
  moveCategoryOf,
  renameCategoryAxis,
  renameCategoryOf,
  resetCategoryOf
} from "../data/repository.mjs";
import { format, hasKey, localize } from "../i18n.mjs";
import { LorekeeperEditorBase } from "./editor-base.mjs";

/**
 * Warn about a failed category operation. Returns whether `result` failed.
 * @param {{ error?: string, moved?: number, remaining?: number }} result
 * @returns {boolean}
 */
export function notifyCategoryError(result) {
  if (!result?.error) return false;
  if (result.error === "partial") {
    ui.notifications.warn(format("LOREKEEPER.Categories.Errors.partial", { count: result.remaining }));
    return true;
  }
  const key = `LOREKEEPER.Categories.Errors.${result.error}`;
  ui.notifications.warn(localize(hasKey(key) ? key : "LOREKEEPER.Categories.Errors.failed"));
  return true;
}

/**
 * Ask for a name in a small dialog; `null` when cancelled (or blank, when `required`).
 * With `required: false`, a blank answer comes back as "".
 */
export async function promptCategoryName({ title, value = "", label, hint = "", required = true, maxLength = 80 }) {
  const escape = foundry.utils.escapeHTML;
  const name = await foundry.applications.api.DialogV2.prompt({
    classes: [CATEGORY_DIALOG_CLASS],
    window: { title },
    content: `<div class="form-group">
      <label for="lorekeeper-category-name">${escape(label)}</label>
      <input id="lorekeeper-category-name" type="text" name="label" value="${escape(value)}" maxlength="${maxLength}"${required ? " required" : ""} autofocus />
    </div>${hint ? `<p class="hint">${escape(hint)}</p>` : ""}`,
    ok: {
      label: localize("LOREKEEPER.Categories.Save"),
      callback: (_event, button) => button.form.elements.label.value.trim()
    },
    rejectClose: false
  });
  return required ? (name || null) : name;
}

/**
 * GM window listing a tab's categories (Trunk 6.6): name what the tab groups by, add,
 * rename, reset a renamed built-in, reorder, and delete (moving entries that use it to
 * another category, or to none, first).
 */
export class LorekeeperCategoryManager extends LorekeeperEditorBase {
  static DEFAULT_OPTIONS = {
    classes: ["lorekeeper-app", "lorekeeper-editor", "lorekeeper-category-manager"],
    tag: "div",
    position: { width: 460, height: "auto" },
    window: { resizable: true },
    actions: {
      addCategory: LorekeeperCategoryManager.#onAdd,
      renameCategory: LorekeeperCategoryManager.#onRename,
      resetCategory: LorekeeperCategoryManager.#onReset,
      moveCategoryUp: LorekeeperCategoryManager.#onMoveUp,
      moveCategoryDown: LorekeeperCategoryManager.#onMoveDown,
      deleteCategory: LorekeeperCategoryManager.#onDelete,
      renameAxis: LorekeeperCategoryManager.#onRenameAxis,
      resetAxis: LorekeeperCategoryManager.#onResetAxis
    }
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/templates/category-manager.hbs` }
  };

  /**
   * Open (or focus) the manager of a tab.
   * @param {{ tab: string }} opts
   */
  static open({ tab }) {
    if (!game.user?.isGM || !isManagedTab(tab)) return null;
    return this.openSingleton(`categories:${tab}`, () => new this({ tab, id: `lorekeeper-categories-${tab}` }));
  }

  /** @inheritDoc */
  _onRender(context, options) {
    super._onRender(context, options);
    // The title names the axis, which the GM can rename while this window is open.
    const title = this.window?.title;
    if (title && title.textContent !== this.title) title.textContent = this.title;
    // Preview may have started while this window was still loading, before closeAll could see it.
    if (foundry.applications.instances.get("lorekeeper-codex")?.playerPreview) this.close();
  }

  /** Close every manager window and category dialog (entering the player preview). */
  static closeAll() {
    for (const app of [...foundry.applications.instances.values()]) {
      if (app instanceof LorekeeperCategoryManager || app.options.classes?.includes(CATEGORY_DIALOG_CLASS)) app.close();
    }
  }

  /** Re-render every open manager (categories or entries changed). */
  static refreshAll() {
    for (const app of foundry.applications.instances.values()) {
      if (app instanceof LorekeeperCategoryManager && app.rendered) app.render();
    }
  }

  /** An operation is in flight; further clicks are ignored until it lands. */
  #busy = false;

  constructor({ tab, id } = {}) {
    super({ id });
    this.tab = tab;
  }

  get title() {
    return format("LOREKEEPER.Categories.Title", {
      axis: getCategoryAxis(this.tab).name,
      tab: localize(`LOREKEEPER.Tabs.${this.tab}`)
    });
  }

  async _prepareContext() {
    const counts = countCategoryUsage(this.tab);
    const rows = describeCategories(this.tab, getCategories(this.tab), localize);
    const axis = getCategoryAxis(this.tab);
    const uncategorized = countUncategorized(this.tab);
    const tabName = localize(`LOREKEEPER.Tabs.${this.tab}`);
    return {
      tab: this.tab,
      intro: format(this.tab === "quests" ? "LOREKEEPER.Categories.IntroQuests" : "LOREKEEPER.Categories.Intro", { tab: tabName }),
      axisName: axis.name,
      axisCustom: Boolean(axis.custom),
      axisRenameLabel: format("LOREKEEPER.Categories.RenameAxisOf", { tab: tabName }),
      axisResetLabel: localize("LOREKEEPER.Categories.ResetAxis"),
      busy: this.#busy,
      empty: !rows.length,
      uncategorized,
      uncategorizedLabel: format("LOREKEEPER.Categories.UncategorizedCount", { count: uncategorized, group: axis.none }),
      rows: rows.map((c, i) => ({
        ...c,
        count: counts.get(c.id) ?? 0,
        countLabel: format("LOREKEEPER.Categories.EntryCount", { count: counts.get(c.id) ?? 0 }),
        isFirst: i === 0,
        isLast: i === rows.length - 1,
        renameLabel: format("LOREKEEPER.Categories.RenameOf", { name: c.name }),
        resetLabel: format("LOREKEEPER.Categories.ResetOf", { name: c.name }),
        deleteLabel: format("LOREKEEPER.Categories.DeleteOf", { name: c.name }),
        upLabel: format("LOREKEEPER.Categories.MoveUpOf", { name: c.name }),
        downLabel: format("LOREKEEPER.Categories.MoveDownOf", { name: c.name })
      }))
    };
  }

  /** Run one operation at a time and re-render with the result. */
  async #run(task) {
    // A prompt answered after the manager closed (player preview) must not write.
    if (this.#busy || !this.rendered) return;
    this.#busy = true;
    try {
      notifyCategoryError(await task());
    } catch (err) {
      console.error(`${MODULE_ID} | Category operation failed`, err);
      ui.notifications.error(localize("LOREKEEPER.Categories.Errors.failed"));
    } finally {
      this.#busy = false;
      if (this.rendered) await this.render();
    }
  }

  #name(id) {
    return describeCategories(this.tab, getCategories(this.tab), localize).find(c => c.id === id)?.name ?? "";
  }

  static async #onRenameAxis() {
    const axis = getCategoryAxis(this.tab);
    const name = await promptCategoryName({
      title: format("LOREKEEPER.Categories.RenameAxisOf", { tab: localize(`LOREKEEPER.Tabs.${this.tab}`) }),
      label: localize("LOREKEEPER.Categories.AxisName"),
      value: axis.name,
      hint: format("LOREKEEPER.Categories.AxisHint", { default: localize(`LOREKEEPER.Index.GroupName.${this.tab}`) }),
      required: false,
      maxLength: 40
    });
    if (name === null || name === axis.name) return;
    await this.#run(() => renameCategoryAxis(this.tab, name));
  }

  static async #onResetAxis() {
    await this.#run(() => renameCategoryAxis(this.tab, ""));
  }

  static async #onAdd() {
    const label = await promptCategoryName({
      title: localize("LOREKEEPER.Categories.Add"),
      label: getCategoryAxis(this.tab).name,
      hint: localize("LOREKEEPER.Categories.VisibleHint")
    });
    if (label) await this.#run(() => createCategory(this.tab, label));
  }

  static async #onRename(_ev, target) {
    const id = target.dataset.categoryId;
    const current = this.#name(id);
    if (!current) return;
    const label = await promptCategoryName({
      title: format("LOREKEEPER.Categories.RenameOf", { name: current }),
      label: getCategoryAxis(this.tab).name,
      value: current,
      hint: localize("LOREKEEPER.Categories.RenameHint")
    });
    if (label && label !== current) await this.#run(() => renameCategoryOf(this.tab, id, label, { expected: current }));
  }

  static async #onReset(_ev, target) {
    const id = target.dataset.categoryId;
    await this.#run(() => resetCategoryOf(this.tab, id));
  }

  static async #onMoveUp(_ev, target) {
    const id = target.dataset.categoryId;
    await this.#run(() => moveCategoryOf(this.tab, id, "up"));
  }

  static async #onMoveDown(_ev, target) {
    const id = target.dataset.categoryId;
    await this.#run(() => moveCategoryOf(this.tab, id, "down"));
  }

  static async #onDelete(_ev, target) {
    const id = target.dataset.categoryId;
    const targetId = await LorekeeperCategoryManager.confirmDelete(this.tab, id);
    if (targetId === undefined) return;
    await this.#run(async () => {
      const result = await deleteCategoryOf(this.tab, id, targetId);
      if (!result.error && result.moved) {
        ui.notifications.info(format("LOREKEEPER.Categories.Deleted", { count: result.moved }));
      }
      return result;
    });
  }

  /**
   * Confirm deleting a category. An unused one asks for a plain confirmation; one in use
   * asks where its entries go: another category, or none ("").
   * @param {string} tab
   * @param {string} id
   * @returns {Promise<string|null|undefined>}  The destination id ("" for none), `null` when
   *   unused, `undefined` when cancelled.
   */
  static async confirmDelete(tab, id) {
    const escape = foundry.utils.escapeHTML;
    const list = describeCategories(tab, getCategories(tab), localize);
    const category = list.find(c => c.id === id);
    if (!category) return undefined;
    const count = countCategoryUsage(tab).get(id) ?? 0;
    const title = format("LOREKEEPER.Categories.DeleteOf", { name: category.name });
    if (!count) {
      const ok = await foundry.applications.api.DialogV2.confirm({
        classes: [CATEGORY_DIALOG_CLASS],
        window: { title },
        content: `<p>${format("LOREKEEPER.Categories.ConfirmDelete", { name: escape(category.name) })}</p>`,
        rejectClose: false
      });
      return ok ? null : undefined;
    }
    const choices = [...list.filter(c => c.id !== id).map(c => ({ id: c.id, label: c.name })),
      { id: "", label: getCategoryAxis(tab).none }];
    const options = distinctLabels(choices)
      .map(c => `<option value="${escape(c.id)}">${escape(c.label)}</option>`).join("");
    const targetId = await foundry.applications.api.DialogV2.prompt({
      classes: [CATEGORY_DIALOG_CLASS],
      window: { title },
      content: `<p>${format("LOREKEEPER.Categories.ConfirmDeleteInUse", { name: escape(category.name), count })}</p>
      <div class="form-group">
        <label for="lorekeeper-category-target">${escape(localize("LOREKEEPER.Categories.MoveEntriesTo"))}</label>
        <select id="lorekeeper-category-target" name="target" autofocus>${options}</select>
      </div>`,
      ok: {
        label: localize("LOREKEEPER.Categories.Delete"),
        callback: (_event, button) => button.form.elements.target.value
      },
      rejectClose: false
    });
    return typeof targetId === "string" ? targetId : undefined;
  }
}
