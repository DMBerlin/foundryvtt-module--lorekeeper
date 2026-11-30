import { MODULE_ID, SETTINGS } from "./constants.mjs";

/**
 * Lorekeeper's two interface cues (Trunks 4.2 and 7.1): the discovery chime, news from
 * the GM, and the page turn played when the codex opens. Both run on Foundry's Interface
 * audio context, never sound together, and the chime takes priority.
 */

const OPEN_SOUND_SRC = `modules/${MODULE_ID}/assets/sounds/page-turn.mp3`;
const OPEN_SOUND_VOLUME = 0.6;
/** A page turn that cannot start this soon after its cue is dropped rather than played late. */
const OPEN_SOUND_MAX_DELAY_MS = 300;
/** The chime's last oscillator stops 0.6 s after the second note starts 0.11 s in. */
const CHIME_DURATION_MS = 710;

/** Module-owned page-turn Sound (not Foundry's URL-keyed singleton, which ignores the context). */
let openSound = null;
/** In-flight or successful load of `openSound`; cleared when a load fails so a later open retries. */
let openSoundLoad = null;
/** `performance.now()` at which the current chime falls silent. */
let chimeEndsAt = 0;

/** Whether the discovery chime is still sounding. */
export function isChimeSounding() {
  return performance.now() < chimeEndsAt;
}

/**
 * Load the page turn once, on the Interface context. Only call while audio is unlocked:
 * before the first gesture `game.audio.interface` does not exist yet.
 * @returns {Promise<foundry.audio.Sound|null>}
 */
function loadOpenSound() {
  if (openSoundLoad) return openSoundLoad;
  const sound = game.audio.create({ src: OPEN_SOUND_SRC, context: game.audio.interface, singleton: false });
  openSound = sound;
  const discard = () => {
    if (openSound === sound) {
      openSound = null;
      openSoundLoad = null;
    }
  };
  // Foundry resolves `load()` with `failed` set instead of rejecting.
  openSoundLoad = sound.load().then(
    loaded => {
      if (!loaded.failed) return loaded;
      discard();
      return null;
    },
    err => {
      discard();
      throw err;
    }
  );
  return openSoundLoad;
}

function openSoundEnabled() {
  return Boolean(game.settings.get(MODULE_ID, SETTINGS.OPEN_SOUND));
}

/** Load the page turn in the background once audio unlocks, so the first opens play at once. */
export function preloadOpenSound() {
  if (!openSoundEnabled()) return;
  Promise.resolve(game.audio?.unlock)
    .then(() => openSoundEnabled() && loadOpenSound())
    .catch(err => console.warn(`${MODULE_ID} | Could not load the opening sound`, err));
}

/**
 * Play the page turn for one opening of the codex. Never awaited by the caller and never
 * played late: the cue is dropped if it cannot start promptly or no longer applies.
 * @param {{ isCurrent: () => boolean, chimeAtRequest?: boolean }} cue
 *   `isCurrent` is false once the codex was asked to close after this opening was requested;
 *   `chimeAtRequest` tells whether the chime was sounding when the open was requested.
 */
export function playOpenSound({ isCurrent, chimeAtRequest = false }) {
  if (!openSoundEnabled() || chimeAtRequest || isChimeSounding()) return;
  // Never queued until unlock: a gesture arriving later must not release this cue.
  if (game.audio?.locked || !game.audio?.interface) return;
  const startedAt = performance.now();
  loadOpenSound()
    .then(sound => {
      if (!sound || !openSoundEnabled() || !isCurrent()) return;
      if (performance.now() - startedAt > OPEN_SOUND_MAX_DELAY_MS) return;
      if (sound.playing || isChimeSounding()) return;
      // `stop()` at the natural end leaves the Sound at volume 0, so always pass the volume.
      return sound.play({ volume: OPEN_SOUND_VOLUME });
    })
    .catch(err => console.warn(`${MODULE_ID} | Could not play the opening sound`, err));
}

/**
 * Play a subtle, warm discovery chime through Foundry's interface audio context,
 * so it honors the user's "Interface" volume slider and needs no external asset.
 * A page turn still playing is stopped first, so the two never sound together.
 */
export async function playDiscoveryChime() {
  if (!game.settings.get(MODULE_ID, SETTINGS.DISCOVERY_SOUND)) return;
  const ctx = game.audio?.interface;
  if (!ctx || game.audio.locked) return;
  chimeEndsAt = performance.now() + CHIME_DURATION_MS;
  try {
    if (openSound?.playing) await openSound.stop();
  } catch (err) {
    console.warn(`${MODULE_ID} | Could not stop the opening sound`, err);
  }
  try {
    const now = ctx.currentTime;
    const output = ctx.gainNode ?? ctx.destination;
    [392.0, 523.25].forEach((freq, idx) => {
      const start = now + idx * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
      osc.connect(gain);
      gain.connect(output);
      osc.addEventListener("ended", () => gain.disconnect(), { once: true });
      osc.start(start);
      osc.stop(start + 0.6);
    });
  } catch (err) {
    console.warn(`${MODULE_ID} | Could not play discovery chime`, err);
  }
}
