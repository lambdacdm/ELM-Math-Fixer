# ELM Math Fixer v1.5

## Summary of changes since v1.4

`v1.5` consolidates all features, rendering fixes, performance upgrades, and Chrome Web Store readiness work across the `v1.4.1`–`v1.4.14` development series.

### Repair Engine, Modes & KaTeX `0.19.1`
- **Raw-anchored document & gap rebuilding (`full-doc` / `full-math`)**: Reads ELM's own first-party `/api/chat-history` in memory only (cleared on chat switches, never leaving the browser) to rebuild damaged responses from the raw Markdown source, with line/prose-anchored gap patching and automatic fallback + degraded indicator when raw history is unavailable.
- **`Off | Lite | Raw | Auto` repair modes**:
  - **`Auto` (Default)**: Immediately repairs formulas with `Lite` during streaming, upgrades to `Raw` once settled, and lets `Lite` handle anything `Raw` cannot safely cover.
  - **`Lite`**: Fast on-page DOM repair only, without reading chat history.
  - **`Raw`**: Strict raw-Markdown rebuild after streaming finishes, leaving unverified containers untouched.
- **Selectable top-bar control (`Switch` vs `Mode bar`)**: Keep the compact `Fixer` On/Off slider switch (migrating legacy settings cleanly and keeping top-bar docking out of page body content) or switch to an inline `Off | Lite | Raw | Auto` pill bar that collapses cleanly on narrow viewports.
- **Bundled KaTeX upgraded from `0.17.0` to `0.19.1`**: Adopts KaTeX `0.18+` `katex-*` CSS class isolation, new commands (`\mapsfrom`, `\reflectbox`, braced delimsizing), upstream `v0.18.2` prototype-pollution hardening, and bundled `.woff2` `FontFace` registration.

### Math Fixer Workspace, Copy Tools & Diagnostics
- **In-page Math Fixer workspace**: Accessible from the top of ELM's left Tools sidebar with 5 tabs:
  - **`General`** (default): Repair mode selection, top-bar control style, copy preferences, and `Reset to defaults`.
  - **`LaTeX Macros`**: Table and `\newcommand` source editor with live preview, comment/multiline handling, macro limit warnings, cross-tab settings sync, and quick examples focused on `\Q` and `\C` (since `\R`, `\Z`, and `\N` are already built into KaTeX).
  - **`Prompts`**: Trimmed catalog offering the Math Rendering Fix prompt in English and 中文.
  - **`Developer`**: Full diagnostics dashboard with per-chat repair metrics, engine/pairing health badges, timing/cache/heap telemetry, and sidebar-clearance repositioning.
  - **`About`**: Extension version, bundled KaTeX version, install source, repository/store links, and privacy/non-affiliation notices.
- **Copy Tools**: Added a user-prompt raw copy button and `copy-tex` selection LaTeX copy (stripping hidden UI/backup nodes with clipboard fallback).
- **Quick diagnostics (`Alt+click`)**: Unified with the Developer view on both `Switch` and `Mode bar`, preserving scroll/expanded state and supporting outside-click & stacked `Escape` dismissal.
- **Smooth workspace return**: Added a non-blocking visual transition curtain for `Back to current chat`.

### Math, Markdown & Citation Rendering
- **Full-Doc & Full-Math parsing**: Added support for single-backtick code-wrapped math, `~~~` fences and symbol language names (`c++`, `c#`), `***bold italic***`, `\\[6pt]` row breaks, `CD`/`darray` environments, nested `\\{...\\}`, LaTeX `` ``...'' `` quotes, multiline blockquote & tight-list display math, multiline inline code, 4-space indented code blocks containing `$x$`, backslash-aware delimiter scanning, spaced horizontal rules, and balanced URL parentheses.
- **Search citations & native link preservation**: Preserved native ELM external-link attributes/icons, trailing `Search results used for answer` footers (without hiding them in gap mode), and fixed empty-label `[](https://...)` PDF search citations so they render as clickable links.
- **Lite (fast DOM) rescue improvements**: Preserved adjacent prose `<em>` and nested `<strong>`/`<b>`, bridged Angular `<!-- -->` comment splits and multi-node emphasis runs on initial scan, masked `$` tokens inside `<code>`/`<pre>`, and kept clean restoration on toggle Off.

### Performance & Modular Architecture
- **Long-page responsiveness**: Viewport-first time-sliced `full-doc` rendering (`8ms` / max 3 containers per chunk), fetch-first cold startup, per-container streaming tracking, and throttled non-math/composer mutation observers.
- **Algorithmic & caching speedups**: 2048-entry oracle LRU cache with macro-revision invalidation, `O(N)` inline-code masking, `O(1)` reply index lookups, stopped idle re-render/re-fetch loops, and O(1) clean-container teardown skips.
- **Modular codebase & slim packaging**: Split UI into `content.js`, `diagnostics.js`, and `workspace.js`; deduplicated core math/DOM/runtime helpers; removed unnecessary background worker/update checks; and tightened `build.ps1` + CI release packaging to an explicit allowlist of manifest-declared assets and `.woff2` fonts.

### Reliability, Security & Store Readiness
- **Scroll & toggle stability**: Content-anchored scroll-position preservation (with bottom/top pinning, streaming quiet-gate deferral, settled second-pass re-alignment, and exact round-trip toggle memory).
- **Concurrency & SPA lifecycle**: Full state/cache reset on same-URL SPA chat switches, guarded async toggle/navigation callbacks, detached `splitNode` / `restoreLocalMathChain` rollback fixes, and `Off | Lite | Raw | Auto` switching race fixes.
- **Security & compliance**: Eliminated `.innerHTML` across extension UI, hardened Markdown/URL protocol sanitization against XSS, and updated `THIRD_PARTY_NOTICES.md` with full SIL Open Font License 1.1 notices alongside `LICENSE` and `STORE_SUBMISSION.md`.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.5.zip`.
