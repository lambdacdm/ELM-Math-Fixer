# ELM Math Fixer v1.4.11

## What's New since v1.4.10

### Performance Optimizations (Zero Behavior Change)
- **Hot-path caching & algorithmic speedups**: Single-pass `oracleRenderIfValid` with 512-entry LRU render cache and shared `preSplit` segmentation in `full-doc.js`; `O(N)` inline-code masking, binary-searched map lookups, and reduced `.closest()` scans in `full-math.js`; lazy scoring structs, `O(1)` reply index maps, and `O(min(|A|,|B|))` multiset Jaccard in `raw-source.js`.
- **Core, settings, & UI efficiency**: Macro-revision-aware LRU invalidation, direct dependency graph probing in `settings.js`, transitive-closure preview memoization and incremental macro table updates in `workspace.js`, single-pass red-error detection and container caching in `diagnostics.js`, pre-checked math copy selection, theme-keyed accent caching, cross-tick sidebar anchor reuse, and CSS `contain: layout style`.
- **Observer & fast-repair pruning**: Throttled non-math UI mutations, composer typing skips, all-stamped Full-mode early exits in `runtime.js`, plain-prose fast paths, pure-string emphasis dry runs, and single-pass teardown in `math-repair.js`.

### Bug Fixes
- **Search-results replies in Full mode**: Updated `full-doc.js` and `runtime.js` so replies carrying trailing `Search results used for answer` citations enter Full-mode document rebuild safely without hiding or swallowing the search-results footer.
- **Streaming emphasis-split formulas**: Relaxed `rescueEmphasisSplitMathRuns` in `math-repair.js` to bridge `<em>`/`<i>` nodes containing multiple split text nodes or adjacent empty text nodes on the first scan pass without requiring an Off→On toggle cycle.
- **Degraded state cleanup**: Pruned superseded outer containers from `degradedContainers` in `runtime.js`.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.4.11.zip`.
