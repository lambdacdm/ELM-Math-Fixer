# ELM Math Fixer v1.4.6

## What's New since v1.4.5

### Improvements & Fixes
- **User-prompt raw copy button**: added a compact bottom-right copy button (zero added vertical height) below user prompt bubbles while Fixer is On, copying the exact raw user prompt stored on ELM via `.response[id]` lookup (skipping `ⓘ` system notices, and removed cleanly when Fixer is Off).
- **Selection copy LaTeX restoration (`copy-tex`)**: while Fixer is On, copying selected text containing KaTeX formulas (in either user prompts or AI replies) writes clean `$...$` / `$$...$$` with preserved paragraph newlines and strips hidden backup DOM; automatically disabled when Fixer is Off or inside editable inputs.
- **Scroll-anchor & container stability**: prevented outer `.markdown-container` wrappers from being targeted as leaf math containers, ignored copy-button UI mutations in the observer, and added start-aligned plus sub-paragraph `Range` anchor matching so paragraphs merged/split around display equations stay pinned across toggles.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.4.6.zip`.
