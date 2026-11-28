import { DEFAULT_THEME_ID, MODULE_ID, SETTINGS } from "../constants.mjs";

const VARIABLE_PATTERN = /^--lk-[a-z0-9-]+$/;

/**
 * @typedef {object} LorekeeperTheme
 * @property {string} id                              Unique theme ID, used in `data-theme`.
 * @property {string} label                           Localization key or plain label for the settings menu.
 * @property {Record<string, string>|null} variables  Optional `--lk-*` CSS custom properties applied inline.
 */

class ThemeRegistry {
  /** @type {Map<string, LorekeeperTheme>} */
  #themes = new Map();

  constructor() {
    this.register({
      id: DEFAULT_THEME_ID,
      label: "LOREKEEPER.Themes.clay-ember"
    });
  }

  /**
   * Register a theme. Themes can be styled with CSS scoped to
   * `.lorekeeper-app[data-theme="<id>"]`, with `variables`, or both.
   * Must be called during the `lorekeeper.registerThemes` hook (fired in `init`)
   * for the theme to appear in the settings menu. IDs are first-come: re-registering
   * an existing ID (including the built-in `clay-ember` fallback) is rejected.
   * @param {{ id: string, label?: string, variables?: Record<string, string> }} theme
   * @returns {boolean} Whether the theme was registered.
   */
  register(theme) {
    if (typeof theme?.id !== "string" || !theme.id.trim()) {
      throw new Error("Lorekeeper theme registration requires a string `id`.");
    }
    if (this.#themes.has(theme.id)) {
      console.warn(`${MODULE_ID} | Theme "${theme.id}" is already registered; registration ignored.`);
      return false;
    }
    let variables = null;
    if (theme.variables) {
      variables = {};
      for (const [key, value] of Object.entries(theme.variables)) {
        if (!VARIABLE_PATTERN.test(key)) {
          console.warn(`${MODULE_ID} | Theme "${theme.id}" ignored variable "${key}" (must match --lk-*).`);
          continue;
        }
        variables[key] = String(value);
      }
    }
    this.#themes.set(theme.id, Object.freeze({
      id: theme.id,
      label: theme.label ?? theme.id,
      variables: variables && Object.freeze(variables)
    }));
    return true;
  }

  /**
   * @param {string} id
   * @returns {LorekeeperTheme}
   */
  get(id) {
    return this.#themes.get(id) ?? this.#themes.get(DEFAULT_THEME_ID);
  }

  getChoices() {
    const choices = {};
    for (const [id, theme] of this.#themes.entries()) {
      choices[id] = theme.label;
    }
    return choices;
  }
}

export const themeRegistry = new ThemeRegistry();

/**
 * Apply the active world theme to a Lorekeeper application element.
 * @param {HTMLElement} element
 */
export function applyTheme(element) {
  if (!element) return;
  const theme = themeRegistry.get(game.settings.get(MODULE_ID, SETTINGS.THEME));
  element.dataset.theme = theme.id;
  const previous = element.dataset.lkThemeVars ? element.dataset.lkThemeVars.split(",") : [];
  for (const key of previous) element.style.removeProperty(key);
  const keys = Object.keys(theme.variables ?? {});
  for (const key of keys) element.style.setProperty(key, theme.variables[key]);
  element.dataset.lkThemeVars = keys.join(",");
}
