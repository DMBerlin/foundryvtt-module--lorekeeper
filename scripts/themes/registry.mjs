import { DEFAULT_THEME_ID } from "../constants.mjs";

class ThemeRegistry {
  #themes = new Map();

  constructor() {
    this.register({
      id: DEFAULT_THEME_ID,
      label: "LOREKEEPER.Themes.clay-ember"
    });
  }

  /**
   * Register a theme definition.
   * @param {{ id: string, label: string, variables?: Record<string, string> }} theme
   */
  register(theme) {
    if (!theme?.id) throw new Error("Lorekeeper theme registration requires an `id`.");
    this.#themes.set(theme.id, {
      id: theme.id,
      label: theme.label ?? theme.id,
      variables: theme.variables ?? null
    });
  }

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
