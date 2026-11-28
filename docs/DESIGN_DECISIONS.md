# Lorekeeper — Design Decision Tree
*Method: Frederick P. Brooks Jr. (*The Design of Design*) — Explicit mapping of constraints, alternatives, and rationale before implementation.*

---

## Conceptual Integrity & Hard Constraints
- **Unifying Concept:** A fullscreen, living campaign codex shared by the party, 100% controlled by the GM, revealing world knowledge progressively with zero spoiler leakage and zero system lock-in.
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
- **2.2 Sub-item Isolation (MVP):** Narrative blocks use native server-side `page.ownership` isolation (`NONE` vs `OBSERVER`). Structured sub-items (quest objectives, threat traits) live in `tabData` filtered by `revealed` on the client in `v0.1`.
- **2.3 Evolving Identity in GM View:** Header resolves from the **latest revealed block** by default, plus a subtle GM badge when locked future blocks contain overrides (prevents accidental spoken spoilers while narrating).
- **2.4 Native Journal Sidebar Folder:** Hidden from players by default; visible to GMs (with an optional GM setting to hide it).

### Trunk 3 — UX & Interaction
- **3.1 Fullscreen Geometry:** Both modes supported via `displayMode` setting; **`fullscreen` (`100vw × 100vh`) as default**, `overlay` (`94vw × 92vh`) as secondary option.
- **3.2 GM Editing Flow:** Dedicated modal editors (`EntryEditor`, `BlockEditor` with ProseMirror) to keep reading clean and avoid accidental edits mid-session.
- **3.3 Ordering:** Hybrid default (`Journal` newest-first; `Progressive Blocks` oldest-to-newest) **plus manual GM reordering** (`sort`) for both entries and blocks.
- **3.4 Initial State:** Reopens on the last visited tab/entry in the current session and highlights tabs with unread updates.

### Trunk 4 — Discovery Flow & Realtime
- **4.1 Toast & Sound Trigger:** Automatic on clicking Reveal, paired with a GM header toggle for **Silent Mode** during batch preparation.
- **4.2 Discovery Audio:** Subtle optional sound on socket reveal, controllable per client.

### Trunk 5 — Engineering, Foundry v14 & Themes
- **5.1 Dev Stack:** Vanilla ES Modules (`.mjs`) + pure CSS (no bundler, instant Foundry reload via symlink).
- **5.2 Rendering:** `HandlebarsApplicationMixin(ApplicationV2)` with 3 granular `PARTS` (`header`, `sidebar`, `detail`).
- **5.3 Theme Scope:** Strictly GM-controlled (`scope: "world"`), ensuring unified campaign art direction.
