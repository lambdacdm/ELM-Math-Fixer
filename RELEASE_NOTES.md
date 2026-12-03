# ELM Math Fixer v1.4.7

## What's New since v1.4.6

### Features & Improvements
- **Full-page `fx Math Fixer` workspace**: moved the sidebar launcher above `Prompts` at the top of the left Tools navigation as **Math Fixer**, opening an ELM-styled full-page panel with version badge (`v1.4.7`), a concise independent third-party & zero-data-collection notice, `< Back to current chat`, `Esc` / sidebar-navigation auto-close, and five tabs (**LaTeX Macros**, **Copy Tools**, **Prompts**, **Developer**, **About**).
- **Custom LaTeX Macros**: define personal LaTeX shortcuts (e.g. `\PL` → `\mathrm{PL}` or parameterized macros like `\abs{#1}`) in either **Table** view (with live KaTeX preview, per-row enable toggle, built-in override warning, recursion/syntax validation) or **LaTeX Source** view (`\newcommand`, `\renewcommand`, `\DeclareMathOperator`, `\def`), plus 4 universal quick-example chips (`\R`, `\Q`, `\Z`, `\C`), applied live across all KaTeX render and validation passes.
- **Copy Tools**: configurable toggles and activation modes (`Follow Fixer On/Off` vs `Always`) for both the User Prompt Copy Button and Selection LaTeX Copy (`copy-tex`), plus selectable clipboard delimiter style (`$...$` / `$$...$$` vs `\(...\)` / `\[...\]`).
- **Prompts, unified Developer dashboard & About**: upgraded 2-column Prompt cards alongside a redesigned **Developer** diagnostics dashboard (per-chat repair counts, render/fetch timings, extension cache footprint, Chrome tab JS heap, unified message breakdown table, and one-click JSON export — shared with the compact `Alt+click` floating popup via **Open full view**), plus an **About** tab displaying extension/KaTeX version and install source alongside Chrome Web Store & GitHub/Releases links with zero extra permissions, zero external network requests, and all preferences/macros stored strictly locally in `localStorage`.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.4.7.zip`.
