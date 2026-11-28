import { LANGUAGE_MODES, MODULE_ID, SETTINGS } from "./constants.mjs";

/**
 * The world `language` setting overrides only Lorekeeper strings, so the whole table
 * reads the codex in the GM's chosen language while Foundry's own UI keeps each
 * user's client language.
 */
let overrideDict = null;

function lookup(dict, key) {
  if (!dict || !key) return undefined;
  return String(key).split(".").reduce((acc, part) => acc?.[part], dict);
}

/**
 * Load the GM-configured world language dictionary if not set to "auto".
 */
export async function syncWorldLanguage() {
  const mode = game.settings?.get(MODULE_ID, SETTINGS.LANGUAGE) || LANGUAGE_MODES.AUTO;

  if (mode === LANGUAGE_MODES.AUTO) {
    overrideDict = null;
    return;
  }

  try {
    const res = await fetch(`modules/${MODULE_ID}/lang/${mode}.json`);
    if (res.ok) {
      overrideDict = await res.json();
      return;
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | Failed to load language "${mode}", falling back to Foundry core i18n.`, err);
  }
  overrideDict = null;
}

/**
 * Localize a Lorekeeper key respecting the GM's World language setting (or Foundry core when "auto").
 * @param {string} key
 * @returns {string}
 */
export function localize(key) {
  if (overrideDict) {
    const found = lookup(overrideDict, key);
    if (typeof found === "string") return found;
  }
  return game.i18n?.localize?.(key) ?? String(key);
}

/**
 * Format a Lorekeeper key with `{placeholder}` substitutions.
 * @param {string} key
 * @param {Record<string, string|number>} data
 * @returns {string}
 */
export function format(key, data = {}) {
  if (overrideDict) {
    const found = lookup(overrideDict, key);
    if (typeof found === "string") {
      return found.replace(/\{([^}]+)\}/g, (_m, k) => String(data[k] ?? ""));
    }
  }
  return game.i18n?.format?.(key, data) ?? localize(key);
}

/**
 * Check if a localization key exists.
 * @param {string} key
 * @returns {boolean}
 */
export function hasKey(key) {
  if (overrideDict && typeof lookup(overrideDict, key) === "string") return true;
  return Boolean(game.i18n?.has?.(key));
}
