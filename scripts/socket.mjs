import { SOCKET_NAME, TABS } from "./constants.mjs";
import { playDiscoveryChime } from "./audio.mjs";
import { format, localize } from "./i18n.mjs";

const TOAST_LIFETIME_MS = 5500;
const TOAST_FADE_MS = 320;

let onOpenEntryHandler = null;
let resolveEntryHandler = null;

/**
 * Show a clickable toast at the top center of the screen.
 * @param {{ entryId: string, tab: string, name: string }} payload
 */
export function showDiscoveryToast({ entryId, tab, name }) {
  let container = document.getElementById("lorekeeper-toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "lorekeeper-toast-container";
    container.className = "lorekeeper-toast-container";
    container.setAttribute("role", "status");
    container.setAttribute("aria-live", "polite");
    document.body.append(container);
  }

  const tabLabel = localize(`LOREKEEPER.Tabs.${tab}`);
  const text = format("LOREKEEPER.Toast.Updated", { tab: tabLabel, name });

  const toast = document.createElement("button");
  toast.type = "button";
  toast.className = "lorekeeper-toast";
  const icon = document.createElement("i");
  icon.className = "fa-solid fa-feather-pointed";
  icon.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.textContent = text;
  toast.append(icon, label);
  toast.addEventListener("click", () => {
    toast.remove();
    onOpenEntryHandler?.(tab, entryId);
  });

  container.append(toast);
  playDiscoveryChime();

  window.setTimeout(() => {
    toast.classList.add("is-fading");
    window.setTimeout(() => toast.remove(), TOAST_FADE_MS);
  }, TOAST_LIFETIME_MS);
}

/**
 * Tell other clients that an entry or one of its blocks was revealed (GM only).
 * Only IDs travel; each client resolves name and tab from its own documents so
 * the toast never shows something the player cannot see.
 * @param {string} entryId
 * @param {string} [blockId]  The revealed block, when the reveal is block-level.
 * @param {string[]} [userIds]  Only these users are notified, when the reveal is a grant to them.
 */
export function emitRevealNotification(entryId, blockId, userIds) {
  if (!game.user?.isGM || !game.socket) return;
  const payload = { type: "revealed", entryId };
  if (blockId) payload.blockId = blockId;
  if (Array.isArray(userIds)) payload.userIds = userIds;
  game.socket.emit(SOCKET_NAME, payload);
}

/**
 * Handle an incoming module socket message.
 * Any connected client can emit on the module channel, so the sender must be a GM.
 * @param {unknown} msg
 * @param {string} senderId
 */
function onSocketMessage(msg, senderId) {
  if (!msg || msg.type !== "revealed" || typeof msg.entryId !== "string") return;
  if (!game.users.get(senderId)?.isGM) return;
  if (Array.isArray(msg.userIds) && !msg.userIds.includes(game.user?.id)) return;
  const entry = resolveEntryHandler?.(msg.entryId);
  if (!entry) return;
  // A block revealed to someone else is no news for this viewer.
  if (typeof msg.blockId === "string" && !entry.blocks?.some(b => b.id === msg.blockId)) return;
  const tab = TABS.includes(entry.flags?.tab) ? entry.flags.tab : TABS[0];
  showDiscoveryToast({ entryId: entry.id, tab, name: entry.effectiveName });
}

/**
 * Register the Lorekeeper socket listener.
 * @param {{ openEntry: (tab: string, entryId: string) => void, resolveEntry: (entryId: string) => object|null }} handlers
 */
export function registerSocket({ openEntry, resolveEntry }) {
  onOpenEntryHandler = openEntry;
  resolveEntryHandler = resolveEntry;
  game.socket?.on(SOCKET_NAME, onSocketMessage);
}
