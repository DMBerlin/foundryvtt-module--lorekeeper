# Lorekeeper — Design Decision Tree
*Method: Frederick P. Brooks Jr. (*The Design of Design*) — Explicit mapping of constraints, alternatives, and rationale before implementation.*

---

## Conceptual Integrity & Hard Constraints
- **Unifying Concept:** A fullscreen, living campaign codex shared by the party, 100% controlled by the GM, revealing world knowledge progressively without interface spoilers and with zero system lock-in.
- **Hard Constraints:**
  1. Foundry VTT v14+ (`ApplicationV2`, `TypeDataModel`).
  2. 100% system-agnostic.
  3. 100% GM-edited (players are read-only + local unread state).
  4. Five tabs: `Journal`, `Quest Log`, `Discoveries`, `Threats`, `Characters`.
  5. Extensible theme system launching with `clay-ember` (Witcher 3 inspired dark brown to clay-red vertical gradient).
  6. Git bare + worktrees workflow at `DMBerlin/foundryvtt-module--lorekeeper`.

---

## Closed Decisions by Trunk

### Trunk 1 — Identity, Naming & Repository Layout
- **1.1 Module ID:** `lorekeeper` (repo `DMBerlin/foundryvtt-module--lorekeeper`). Keeps `flags.lorekeeper` and `lorekeeper.block` clean and system-agnostic.
- **1.2 Bare + Worktrees Layout:** `.bare` + `.git` pointer + sibling worktrees (`main/`, `feat-*/`).
- **1.3 Internationalization:** `LOREKEEPER.*` keys with `lang/en.json` and `lang/pt-BR.json` from `v0.1`.

### Trunk 2 — Data Model & Spoiler Security
- **2.1 Metadata & Blocks:** Entry metadata stored in `JournalEntry.flags.lorekeeper`; progressive narrative blocks stored as typed `JournalEntryPage` documents (`lorekeeper.block` via `TypeDataModel`).
- **2.2 Visibility, not Secrecy:** Entries and blocks use native `ownership.default` (`NONE` vs `OBSERVER`); sub-items (quest objectives, threat traits) use a `revealed` flag in `tabData`. Foundry sends every `JournalEntry` and page in the world to every client, so ownership is an **interface** boundary, not a confidentiality one. All player-facing stripping happens in the pure `projectEntryView` helper, covered by a no-leak test. *Rejected for now:* storing locked content in a GM-only compendium (true secrecy, but heavy migration and worse editing UX). Users are told plainly in the README.
- **2.3 Evolving Identity in GM View:** Header resolves from the **latest revealed block** by default, plus a subtle GM badge when locked future blocks contain overrides (prevents accidental spoken spoilers while narrating).
- **2.4 Native Journal Sidebar Folder:** Hidden from players by default; visible to GMs (with an optional GM setting to hide it).
- **2.5 Unread Revisions:** revisions come from the entry's monotonic counter `lastRevealedAt` (`nextRevision` on the GM client), never the player's clock; the entry reveal is kept in `entryRevealedAt` and each block's in `system.revealedAt`. `readRevisions[entryId]` stores what the user saw as a read marker `{ entry, blocks: [[pageId, revealedAt], ...] }`, so unread is computed per viewer from the parts *that viewer can see*: the entry is unread when its reveal is newer than `entry`, or when a visible block is newer than its own stored value (a missing block counts as 0). A block granted to one player therefore does not mark the entry unread for the others, and an older block granted later still shows as new. Granting access through Foundry's own ownership dialog counts as a reveal too: when a GM ownership change on that client gives a player access they did not have (and carries no revision of its own), the entry or block gets a fresh revision and the usual notification. Socket notifications for a block carry its `blockId`, and receivers that cannot see that block ignore it. Marking as read happens after the detail renders so "new" markers stay visible for that viewing, and stores the marker that was actually rendered, merged keeping the highest value per part in a per-entry queue (each write replaces the block list), so a reveal arriving mid-render stays unread and overlapping reads never drop a block already seen. *Legacy:* a stored single number N reads as "entry and every block up to N", and worlds without `entryRevealedAt` fall back to `lastRevealedAt`, which can give one-time false positives until the entry is read again. The pre-revision `lastRead` map (player-clock timestamps) is dropped on load with `_del`: a deliberate one-time unread reset, since those values cannot be compared with GM revisions.
- **2.5.1 Write Ordering:** every read-modify-write of an entry or its blocks (reveals, secret toggles, objective/trait changes, edits) runs through a per-entry queue on the GM client, re-reading the document inside the queue, so two actions on one client both persist and a revision computed there never moves backwards (`advanceRevision`). Block and entry reorders are queued too (per entry, and per tab for entries). Editors submit their draft together with the values they opened with, and the write applies only what changed since then (`mergeEdit`: per field, and per item and field for objectives/traits; block content only when the editor no longer holds the document it opened with, comparing against that document's own ProseMirror serialization, so caret moves, opening source mode or lossy re-serialization such as escaped entities do not count), so a long-open editor does not undo a reveal, secret toggle or objective change made meanwhile. When the same field changed on both sides, the editor wins. *Accepted limitation:* the queue is local; two GM clients acting on the same entry at the same instant can still overwrite each other, which can lose one of the two changes or leave an unread marker missing or duplicated. Coordinating multiple GMs would need a server-side transaction that Foundry does not offer for flags.
- **2.6 Socket Trust:** reveal notifications carry only IDs (`entryId`, plus `blockId` for block reveals); receivers ignore messages not sent by a GM and resolve the entry locally.

### Trunk 3 — UX & Interaction
- **3.1 Fullscreen Geometry:** Both modes supported via `displayMode` setting; **`fullscreen` (`100vw × 100vh`) as default**, `overlay` (`94vw × 92vh`) as secondary option. Below 1100px wide the art track collapses (the art moves above the text) and below 720px the index stacks over the reading column; each layout is still the same for every tab.
- **3.2 GM Editing Flow:** Dedicated modal editors (`EntryEditor`, `BlockEditor` with ProseMirror) to keep reading clean and avoid accidental edits mid-session.
- **3.3 Ordering:** Hybrid default (`Journal` newest-first; `Progressive Blocks` oldest-to-newest) **plus manual GM reordering** (`sort`) for both entries and blocks.
- **3.4 Initial State:** Reopens on the last visited tab/entry in the current session and highlights tabs with unread updates.

### Trunk 4 — Discovery Flow & Realtime
- **4.1 Toast & Sound Trigger:** Automatic on clicking Reveal, paired with a GM header toggle for **Silent Mode** during batch preparation.
- **4.2 Discovery Audio:** Subtle optional sound on socket reveal, controllable per client.

### Trunk 5 — Engineering, Foundry v14 & Themes
- **5.1 Dev Stack:** Vanilla ES Modules (`.mjs`) + pure CSS (no bundler, instant Foundry reload via symlink).
- **5.2 Rendering:** `HandlebarsApplicationMixin(ApplicationV2)` with 3 granular `PARTS` (`header`, `sidebar`, `detail`).
- **5.3 Theme Scope:** Strictly GM-controlled (`scope: "world"`), ensuring unified campaign art direction. `clay-ember` also provides the base tokens, so third-party themes only override what they change; registered `variables` are restricted to `--lk-*`.
- **5.4 Native Integration:** Blocks get a native `JournalEntryPageHandlebarsSheet`; image fields use `<file-picker>`; ESC is a core keybinding that yields to core dismissal (windows, menus; in `overlay` mode also canvas placement and controlled objects); native secret toggles are persisted to `system.content` from both the page sheet and the codex; in `fullscreen` the covered workspace is made `inert` and keydown/keyup are stopped at `document` (before core's `window` listener) unless the key is ESC or typed into a field, so canvas shortcuts (Delete, undo, arrows) never act on hidden placeables. Lorekeeper keybindings are run by the shield itself (`scripts/keyboard.mjs` mirrors core's lookup order over the public `game.keybindings.activeKeys`, including logical keys in universal mode), so a binding that shares its key with a core action never lets that action through; a mismatch with core can only make a Lorekeeper shortcut not fire. Element-level handlers of other windows still run, but their keys do not reach core shortcuts: fullscreen is modal over the workspace; this shield is released on close and on a failed render, which core ends without `_onClose`; the chime uses `game.audio.interface` (respecting interface volume); z-index derives from core CSS variables.
