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
 * Run the first Lorekeeper keybinding that core would match for this keydown, using
 * core's key lookup order and matching rules (so a physical match that core resolves to
 * another key in universal mode is not ours). Used while core is shielded from the event,
 * so a binding that shares its key with a core action (e.g. Delete) still works without
 * letting the core action reach hidden placeables.
 * @param {KeyboardEvent} event
 * @returns {boolean} Whether a Lorekeeper action handled the event.
 */
export function runModuleBinding(event) {
  const { KeyboardManager } = foundry.helpers.interaction;
  const context = KeyboardManager.getKeyboardEventContext(event);
  for (const key of lookupKeys(context)) {
    const hits = (game.keybindings.activeKeys.get(key) ?? []).filter(action => actionAccepts(action, context));
    if (!hits.length) continue;
    for (const action of hits) {
      if (action.action.startsWith(`${MODULE_ID}.`) && action.onDown?.(context)) return true;
    }
    return false;
  }
  return false;
}

/**
 * Keep a physical key away from core until it is released. A Lorekeeper binding may close
 * the codex (and its key shield) while the key is still held, and the key's auto-repeat
 * would then reach core actions bound to it, such as token movement.
 * @param {string} code  `KeyboardEvent#code` of the held key.
 */
export function holdKeyUntilRelease(code) {
  const release = () => {
    document.removeEventListener("keydown", swallow);
    document.removeEventListener("keyup", swallow);
    window.removeEventListener("blur", release);
  };
  const swallow = event => {
    if (event.code !== code) return;
    event.stopPropagation();
    if (event.type === "keyup") release();
  };
  document.addEventListener("keydown", swallow);
  document.addEventListener("keyup", swallow);
  window.addEventListener("blur", release);
}
