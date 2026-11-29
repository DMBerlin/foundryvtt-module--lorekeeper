import { MODULE_ID } from "./constants.mjs";

/**
 * Keys core looks up for a keyboard context, in order: in universal mode the logical
 * character (as `Digit*` then `Key*`), then the physical code. Mirrors
 * `KeyboardManager._getMatchingActions`, which is internal.
 * @param {KeyboardEventContext} context
 * @returns {string[]}
 */
function lookupKeys(context) {
  const { KeyboardManager } = foundry.helpers.interaction;
  const keys = [];
  const logical = String(context.logicalKey ?? "");
  if (KeyboardManager.isUniversalMode && logical.length === 1 && KeyboardManager.PRINTABLE_CHAR_REGEX.test(logical)) {
    if ("0123456789".includes(logical)) keys.push(`Digit${logical}`);
    keys.push(`Key${logical.toUpperCase()}`);
  }
  keys.push(context.key);
  return keys;
}

/**
 * Whether a registered action accepts a keyboard context. Mirrors the private
 * `KeyboardManager.#testContext` for keydown events.
 * @param {KeybindingAction} action  An entry of `game.keybindings.activeKeys`.
 * @param {KeyboardEventContext} context
 */
function actionAccepts(action, context) {
  const { KeyboardManager } = foundry.helpers.interaction;
  if (context.repeat && !action.repeat) return false;
  if (action.restricted && !game.user?.isGM) return false;
  const required = action.requiredModifiers ?? [];
  if (!context.hasModifier) return required.length === 0;
  const { CONTROL, SHIFT, ALT } = KeyboardManager.MODIFIER_KEYS;
  const active = { [CONTROL]: context.isControl, [SHIFT]: context.isShift, [ALT]: context.isAlt };
  for (const [modifier, pressed] of Object.entries(active)) {
    if (KeyboardManager.MODIFIER_CODES[modifier].includes(context.key)) continue;
    if (required.includes(modifier)) {
      if (!pressed) return false;
    } else if (pressed && !(action.optionalModifiers ?? []).includes(modifier)) {
      return false;
    }
  }
  return true;
}

/**
 * Whether core would hand this keydown to one of this module's keybindings, using the
 * same key lookup order and matching rules, so a physical match that core resolves to
 * another action (e.g. a logical key in universal mode) is not treated as ours.
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
export function dispatchesModuleBinding(event) {
  const { KeyboardManager } = foundry.helpers.interaction;
  const context = KeyboardManager.getKeyboardEventContext(event);
  for (const key of lookupKeys(context)) {
    const hits = (game.keybindings.activeKeys.get(key) ?? []).filter(action => actionAccepts(action, context));
    if (hits.length) return hits.some(action => action.action.startsWith(`${MODULE_ID}.`));
  }
  return false;
}
