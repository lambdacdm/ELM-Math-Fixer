# ELM Math Fixer v1.4.4

## What's New since v1.4.3

### Fixes
- **Numeric inline math (`$0$`, `$1$`) in Full mode**: fixed the currency guard that wrongly rejected single-number formulas and shifted `$` parity across the rest of the paragraph, while keeping currency/stray-`$` guards and preventing pure CJK prose from rendering as math.
- **Full-mode inline & block rendering (`full-doc`)**: moved emphasis parsing before math/link placeholder expansion (preventing `*`/`**` in formulas or `_`/`*` in URLs from corrupting HTML), normalized doubled backslashes in raw formulas, allowed CJK text inside math and undefined LaTeX commands (rendered in red upright text), and kept indented display math inside list items instead of turning it into `<pre><code>`.
- **Full-mode pairing, refresh, and scroll stability**: excluded hidden backup DOM from raw fingerprinting and math-skeleton counting (fixing `Fast → Full` and multi-message re-scan score drops), improved English/Markdown raw pairing, forced raw refresh when switching to Full, cleaned up stale Full DOM before Fast fallback, and made scroll-anchor restoration wait for and re-anchor inside async Full rebuilds.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.4.4.zip`.
