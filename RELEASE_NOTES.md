# ELM Math Fixer v1.4.12

## What's New since v1.4.11

### Long-Page Startup & Interaction Performance
- **Viewport-first time-sliced Full-Doc rendering**: Messages visible in the viewport render first, and Full-mode document rebuilds on threads with 5+ containers yield to the main thread in short chunks (`8ms` / max 3 containers) to eliminate initial page-load freezes.
- **Fetch-first cold startup & streaming accuracy**: On real ELM pages, cold startup fetches `/api/chat-history` immediately (deferring Fast fallback for `200ms`), tracks streaming mutations per container rather than globally so chunked SPA mounts don't stall Full-mode upgrades for 1.5s, and suppresses redundant settle re-fetches when a fresh fetch already covers settled containers.
- **Lightweight UI & hot-path passes**: Scopes top-bar/sidebar/user-copy scans via live tag/class collections, `TreeWalker` pruning, lazy overlay hit-testing, cached `getBoundingClientRect` / `WeakSet` tracking, an expanded 2048-entry oracle LRU, early-stamp guards before foreign checks, and O(1) clean-container teardown skips.

### Correctness & Regression Fixes
- **Same-URL SPA chat switching**: Detects full container swaps on `https://elm.edina.ac.uk/elm`, resets runtime/degraded/streaming state, forces a fresh raw fetch on the first scan, and clears caches cleanly on empty chats.
- **Trailing search-results & DOM integrity hardening**: Safely falls back trailing search-results containers to `fast-foreign` instead of hiding footers via gap mode, selects the last matching search footer while preserving a preceding `<hr>`, verifies live DOM presence before accepting `fullGen` stamps, and exempts `Cleared selected documents` notices from user copy buttons and degraded flags.
- **Fast repair & UI fixes**: Bridges Angular `<!-- -->` comment nodes and `<strong>`/`<b>` splits in `math-repair.js`, fixes streaming Setext `.elm-math-hidden-original` duplication and deferred `restoreLocalMathChain` normalization, fixes CJK Markdown link fingerprinting in `raw-source.js`, recovers accent color after initial `:hover`, and fixes `diagFullDocCache` and built-in macro override preview invalidation.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.4.12.zip`.
