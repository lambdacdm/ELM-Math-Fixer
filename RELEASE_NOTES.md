# ELM Math Fixer v1.4.14

## What's New since v1.4.13

- **Security & DOM Safety**: Eliminated `.innerHTML` usage across the extension UI and hardened rendering sanitization against XSS vectors.
- **Empty-Label Citation Links (`Full` / `Auto`)**: Fixed `full-doc.js` handling of `[](https://...)` search-result citations (e.g., untitled PDF links) so they render as clickable links instead of remaining raw Markdown text.
- **Full-Doc & Concurrency Stability**: Fixed `renderContainerDoc` detached `splitNode` handling, `restoreLocalMathChain` rollback safety, `Off | Lite | Raw | Auto` switching races, and diagnostics accuracy.
- **UI, Fonts & Store Readiness**: Improved narrow `Mode bar` collapse behavior, added bundled KaTeX `.woff2` `FontFace` registration, updated `THIRD_PARTY_NOTICES.md` with SIL OFL 1.1 notices, and refined `STORE_SUBMISSION.md`, `build.ps1`, and CI release packaging.
- **Performance & Test Coverage**: Applied hot-path performance optimizations across the repair/render pipeline and expanded automated checks (`tests/metadata.test.js`, `tests/full-doc.test.js`, `tests/full-mode.test.js`).

## Package

- Chrome Web Store / unpacked ZIP: `ELM-Math-Fixer-v1.4.14.zip`
