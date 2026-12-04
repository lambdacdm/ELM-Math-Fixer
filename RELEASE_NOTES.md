# ELM Math Fixer v1.4.10

## What's New since v1.4.9

### Modularization & Code Lightweighting (Zero Behavior Change)
- **Modular UI architecture**: Split `content.js` into focused `content.js` (page/toolbar integration, copy tools, scroll restore coordination), `diagnostics.js` (Alt+click diagnostics popup & dashboard), and `workspace.js` (Math Fixer overlay workspace & LaTeX macro editor).
- **Pipeline deduplication & cleanup**: Consolidated shared math, DOM, scroll, and runtime helpers across `math-core.js`, `math-repair.js`, `full-math.js`, `full-doc.js`, `raw-source.js`, `runtime.js`, `settings.js`, and `ui.css` (-926 production lines, -816 test lines overall, with zero behavior changes).
- **Slimmer release packaging & test hygiene**: Updated `build.ps1` and the GitHub Actions release workflow to package only manifest-declared extension assets and `.woff2` KaTeX fonts (keeping the full `katex/` directory in git for future extensibility), removed obsolete legacy test scripts, and extracted shared Playwright test helpers.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.4.10.zip`.
