# ELM Math Fixer v1.4.13

## What's New since v1.4.12

### General Settings, Repair Modes & Top-Bar Control
- **New `General` workspace tab (merged with Copy Tools)**: Opens by default in the Math Fixer workspace (`General`, `LaTeX Macros`, `Prompts`, `Developer`, `About`), housing repair mode selection with user-friendly descriptions, top-bar control style, User Prompt Copy Button, Selection LaTeX Copy (`copy-tex`), and `Reset to defaults`.
- **`Off | Lite | Raw | Auto` repair modes**:
  - **`Auto` (Default)**: Repairs formulas immediately with `Lite` while a reply streams, switches to `Raw` once finished, and lets `Lite` step in for anything `Raw` cannot safely handle.
  - **`Lite`**: Lightweight on-page DOM repair without reading chat history, keeping ELM's original layout untouched.
  - **`Raw`**: Strictly renders from original Markdown text after streaming finishes, leaving messages untouched if original text cannot be safely used (no `Lite` preview or fallback).
- **Selectable top-bar control (`Switch` vs `Mode bar`)**: Keep the default `Fixer` slider switch or switch to a 4-way `Off | Lite | Raw | Auto` pill bar directly in the ELM top bar (collapsing cleanly in compact viewports; `Alt+click` opens quick diagnostics on both styles).
- **Unified Developer diagnostics wording**: Updated engine badges, scan kinds, and Pairing Health labels in the Developer dashboard to match `Off | Lite | Raw | Auto`.

### UI & Layout Fixes
- **Left-sidebar clearance on `Alt+click` -> `Open full view`**: Lowered sidebar anchor top-bound filtering (`70px` -> `32px`, excluding headers) so compact headers no longer block sidebar detection, and added visible left-sidebar fallback detection plus post-mount repositioning so full-view diagnostics never covers ELM's left sidebar.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.4.13.zip`.
