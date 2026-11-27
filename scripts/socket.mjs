import { MODULE_ID, SETTINGS, SOCKET_NAME } from "./constants.mjs";
import { format, localize } from "./i18n.mjs";

let onOpenEntryHandler = null;

/**
 * Play a subtle, warm discovery chime via Web Audio API (zero external asset dependency).
 */
function playDiscoveryChime() {
  if (!game.settings.get(MODULE_ID, SETTINGS.DISCOVERY_SOUND)) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [392.0, 523.25]; // G4 -> C5 warm interval
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.6);
    });
  } catch (err) {
    console.warn(`${MODULE_ID} | Could not play discovery chime`, err);
  }
}

/**
 * Show a sleek clickable toast notification in the corner of the screen.
 * @param {{ entryId: string, tab: string, name: string }} payload
 */
export function showDiscoveryToast({ entryId, tab, name }) {
  let container = document.getElementById("lorekeeper-toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "lorekeeper-toast-container";
    container.className = "lorekeeper-toast-container";
    document.body.append(container);
  }

  const tabLabel = localize(`LOREKEEPER.Tabs.${tab}`);
  const text = format("LOREKEEPER.Toast.Updated", { tab: tabLabel, name });

  const toast = document.createElement("button");
  toast.type = "button";
  toast.className = "lorekeeper-toast";
  toast.innerHTML = `<i class="fa-solid fa-feather-pointed"></i><span>${foundry.utils.escapeHTML(text)}</span>`;
  toast.addEventListener("click", () => {
    toast.remove();
    onOpenEntryHandler?.(tab, entryId);
  });

  container.append(toast);
  playDiscoveryChime();

  window.setTimeout(() => {
    toast.classList.add("is-fading");
    window.setTimeout(() => toast.remove(), 320);
  }, 5500);
}

/**
 * Broadcast a reveal event to connected clients (GM only).
 * @param {{ entryId: string, tab: string, name: string }} payload
 */
export function emitRevealNotification(payload) {
  if (!game.socket) return;
  game.socket.emit(SOCKET_NAME, { type: "revealed", ...payload });
}

/**
 * Register the Lorekeeper socket listener.
 * @param {(tab: string, entryId: string) => void} openEntryCallback
 */
export function registerSocket(openEntryCallback) {
  onOpenEntryHandler = openEntryCallback;
  game.socket?.on(SOCKET_NAME, msg => {
    if (!msg || msg.type !== "revealed") return;
    showDiscoveryToast(msg);
  });
}
