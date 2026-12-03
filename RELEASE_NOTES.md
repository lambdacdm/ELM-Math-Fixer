# ELM Math Fixer v1.4.8

## What's New since v1.4.7

### Dependencies & Compatibility
- **Bundled KaTeX upgraded to `0.19.1`** (from `0.17.0`):
  - Adopts KaTeX `0.18+` `katex-*` prefixed internal CSS classes for cleaner style isolation alongside ELM's native stylesheet.
  - Adds support for `\mapsfrom`, `\reflectbox`, braced delimsizing arguments (e.g. `\bigl{(}x\bigr{)}`), trailing row/tag fixes in `align` environments, browser `math` font fallback, and `%` handling in raw arguments.
  - Includes upstream settings prototype-pollution security hardening (`v0.18.2`).
  - Ignores KaTeX `0.19` `symbolNotInFont` strict-mode notices in the full-doc math oracle (`full-doc.js`) while preserving strict syntax checks.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.4.8.zip`.
