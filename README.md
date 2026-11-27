# Lorekeeper

A **system-agnostic, fullscreen living campaign codex** for Foundry VTT v14+,
inspired by *The Witcher 3*, *Ember* (Foundry Gaming), and *Simple Quest*.

## Features (v0.1 MVP)
- **5 Dedicated Tabs:** `Journal`, `Quest Log`, `Discoveries`, `Threats`, and `Characters`.
- **100% GM-Edited, Shared Table View:** Players read a clean, unified codex with per-player unread badges.
- **Progressive Revelation (Zero-Spoiler):** Built natively on `JournalEntry` + `JournalEntryPage` (`lorekeeper.block` `TypeDataModel`) so locked narrative blocks are filtered server-side by Foundry `ownership`.
- **Evolving Identity:** Unlocking later blocks can dynamically update an entry's name, subtitle, portrait, or status.
- **Extensible Theme System:** World-level theme setting driven by CSS custom properties, launching with **`clay-ember`** (dark umber transitioning into clay red).
- **Discovery Feedback:** Real-time socket toast + optional subtle discovery sound, with a GM Silent Mode toggle for batch prep.

## Architecture & Design Decisions
See [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md) for the full Brooks Design Decision Tree.

## Local Development (Foundry VTT v14)
No build step is required (Vanilla ES Modules + CSS). Symlink this worktree directly into your Foundry `Data/modules/` directory as `lorekeeper`:

```bash
ln -s "/Users/daniel/Documents/Projects/dmberlin/t20-lorekeeper/main" "<FOUNDRY_DATA>/Data/modules/lorekeeper"
```
