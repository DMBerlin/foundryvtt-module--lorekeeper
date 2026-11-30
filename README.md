# Lorekeeper

[![CI](https://github.com/DMBerlin/foundryvtt-module--lorekeeper/actions/workflows/ci.yml/badge.svg)](https://github.com/DMBerlin/foundryvtt-module--lorekeeper/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/DMBerlin/foundryvtt-module--lorekeeper)](https://github.com/DMBerlin/foundryvtt-module--lorekeeper/releases/latest)
![Foundry VTT v14](https://img.shields.io/badge/Foundry%20VTT-v14-orange)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A **system-agnostic, fullscreen living campaign codex** for Foundry VTT v14+,
inspired by *The Witcher 3* and *Ember* (Foundry Gaming). The GM writes it, the
whole table reads it, and knowledge is revealed one block at a time.

## Features
- **Five tabs:** Journal, Quest Log, Discoveries, Threats and Characters.
- **GM-edited, shared table view:** players read a clean codex with per-player unread badges.
- **Progressive revelation:** each entry is a native `JournalEntry`; each narrative block is a `JournalEntryPage` of type `lorekeeper.block` whose visibility follows Foundry ownership.
- **Evolving identity:** revealing a block can update an entry's name, subtitle, image or status.
- **Discovery feedback:** a toast and an optional chime on reveal, plus a GM *Silent Mode* for batch prep.
- **Player preview:** the GM can see the codex as a player with default (non-individual) permissions would.
- **Extensible themes:** CSS custom properties, a world-level theme setting and a registration hook.
- **No dependencies:** works with any game system and needs no other module.

## Installation
In Foundry's **Install Module** dialog, paste this manifest URL:

```
https://github.com/DMBerlin/foundryvtt-module--lorekeeper/releases/latest/download/module.json
```

Requires Foundry VTT **v14** (verified on build 14.370).

## Usage
- **Open:** press <kbd>Shift</kbd>+<kbd>C</kbd> anywhere, or use the book icon in the **Notes** scene controls (only shown while a scene is active).
- **Close:** <kbd>Esc</kbd> or the close button. Both keybindings can be changed in *Configure Controls*. Open windows and menus close first; in *overlay* mode, Esc also first cancels canvas actions (token placement, movement planning, a GM's controlled tokens).
- **Native secrets:** `Secret` sections in block text work as in core journals. A GM can toggle them from the codex or the journal sheet, and players never see unrevealed ones.
- **GM:** create entries with **New Entry**, add blocks with **Add Block**, and use the eye icons to reveal or hide entries, blocks, quest objectives and threat traits.
- **Index (left column):** each tab files its entries by one rule, shown above the groups: *Characters* by affiliation, *Threats* by type, *Discoveries* by category, *Quests* by status and priority, *Journal* by act. As GM:
  - **+** on a group heading opens a name field; <kbd>Enter</kbd> creates a hidden entry in that group and keeps the field open for the next one, <kbd>Esc</kbd> cancels. <kbd>Shift</kbd>+click opens the full editor instead.
  - Drag an entry onto another group, or use **Move to group…**, to change the field behind the group. Moving a quest to *Completed* or *Failed* asks first.
  - On every tab the groups are **categories you manage**: **New category** adds one (optionally with a first entry), the pencil renames it, and **Manage categories…** adds, renames, reorders, restores default names and deletes them. It also renames what the tab groups by (for example *Arc* or *Season* instead of *Act*). Deleting a category in use asks where its entries go, another category or none (hidden entries and closed quests included). *Journal* and *Characters* start with no categories, and a tab may have none at all.
  - Entries without a category, or whose category no longer exists, show under *No act*, *No affiliation* and so on. New entries start there unless you pick a category; the *Journal*'s chapter is free text shown in the entry, not a group. Category names reach every player's client, so keep secrets out of them.
  - Empty groups and these controls are GM-only and hidden during search. Players only see groups with entries they can see.
- Entries live in a managed **Lorekeeper** folder in the Journal sidebar (hidden from players). Blocks can also be read and edited from Foundry's own journal sheet.

### Settings
| Setting | Scope | Description |
| --- | --- | --- |
| Language | World | Language for codex text for the whole table (`auto` follows each user's Foundry language). Foundry's own UI is unaffected. |
| Theme | World | Visual theme of the codex. |
| Display mode | Client | Fullscreen or overlay. |
| Hide folder for GM | World | Also hides the managed folder from the GM's Journal sidebar. |
| Discovery sound | Client | Plays a short chime when something is revealed. Follows Foundry's *Interface* volume. |
| Opening sound | Client | Plays a brief page turn when you open the codex. Follows Foundry's *Interface* volume. |

## Visibility is not secrecy
Lorekeeper hides locked entries, blocks, objectives and traits **from the interface** using
Foundry's ownership levels. Foundry itself, however, sends every journal entry and page in
the world to every connected client. A technically inclined player can read hidden content
from the browser console. This applies to all Foundry journals, not only to Lorekeeper.

If something must stay truly secret, keep it out of the world until you reveal it, for
example in a GM-only compendium or in your own notes.

## For developers

### Public API
```js
const api = game.modules.get("lorekeeper").api;
api.open();                         // open the codex
api.toggle();                       // open or close
api.openEntry("quests", entryId);   // jump to an entry
await api.seedDemoData();           // GM only: create demo entries (pt-BR text)
await api.clearDemoData();          // GM only: remove them
api.themes;                         // theme registry, see below
```

### Themes
Register themes during the `lorekeeper.registerThemes` hook, which fires during `init`:

```js
Hooks.once("lorekeeper.registerThemes", themes => {
  themes.register({
    id: "frost",
    label: "My Frost Theme",          // plain text or an i18n key
    variables: { "--lk-accent": "#9ad4ff", "--lk-bg-top": "#0b1420" }
  });
});
```

IDs are first-come: `register` returns `false` and warns when an ID (including the built-in
`clay-ember`) is already taken. Only `--lk-*` variables are accepted; anything you don't override falls back to the default
`clay-ember` tokens. For larger changes, ship CSS scoped to
`.lorekeeper-app[data-theme="frost"]`. See [`styles/themes/clay-ember.css`](styles/themes/clay-ember.css)
for every available token.

### Data model
| Concept | Foundry document | Where |
| --- | --- | --- |
| Entry | `JournalEntry` with `flags.lorekeeper.isCodexEntry` | metadata in `flags.lorekeeper` |
| Block | `JournalEntryPage` of type `lorekeeper.block` | `system.content`, `system.inGameDate`, `system.revealedAt`, `system.overrides` |
| Revealed | `ownership.default` (`NONE` or `OBSERVER`) | entry and page |
| Unread | `user.flags.lorekeeper.readRevisions[entryId]` | read marker `{ entry, blocks }` compared with `flags.lorekeeper.entryRevealedAt` and the `system.revealedAt` of each block the user can see |

Architecture decisions are recorded in [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md).

### Local development
No build step: vanilla ES modules and CSS.

```bash
make check   # manifest, i18n keys, templates, syntax and unit tests
make link    # symlink this checkout into your Foundry Data/modules/lorekeeper
make help    # every available target
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License
[MIT](LICENSE) © Daniel Berlin
