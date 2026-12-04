# ELM Math Fixer v1.4.9

## What's New since v1.4.8

### Reliability & Performance
- **Stopped idle re-render & re-fetch loop**: Full-mode containers stamped with unchanged raw cache no longer trigger redundant re-scans or rebuilds on unrelated ELM UI mutations.
- **Full-mode lifecycle & pairing hardening**: Separated `doc` vs `gaps` engine stamps (`dataset.fullEngine`), prevented duplicate containers from stealing claimed replies during batch pairing, guarded async toggle/scroll callbacks across SPA navigation (`popstate` / URL changes), and preserved diagnostics state across scans.
- **Smarter diagnostics popup & workspace**: Preserved scroll position and expanded `<details>` sections across refreshes, added outside-click and stacked `Escape` dismissal for the `Alt+click` diagnostics popup, flushed dirty macro drafts on tab switch / `pagehide`, synced LaTeX Source demo chips live, and warned when >200 macros are truncated.

### Math, Markdown & Copy Fixes
- **Full-Doc & Full-Math parsing**: Fixed LaTeX `` ``...'' `` quotes inside formulas, multi-line inline code spans, 4-space indented code blocks containing `$x$`, `\\[6pt]` row breaks and `CD`/`darray` environments, nested `\\{...\\}` set braces, backslash-aware `\[...\]` / `\(...\)` scanning, blockquote math depth stripping, spaced horizontal rules, table termination, tight-list display math, link icon/template detection, and protocol-relative URL checks.
- **Fast-mode rescue & clean Toggle Off**: Preserved adjacent prose `<em>` and nested `<strong>` during emphasis rescue while cleanly restoring original `<em>` markup on Toggle Off, masked `<code>`/`<pre>` `$` tokens during crossing-emphasis and split-math scans, and improved nested brace recovery in eaten inline formulas.
- **Copy Tools & LaTeX Macros**: Scoped KaTeX `0.19.1` selection copy probes cleanly, stripped hidden UI/backup nodes from copied HTML, added clipboard fallback for expired user activation, rejected unescaped `%` in macro expansions, and fixed multi-line commented/active `\newcommand` parsing and cross-tab settings sync.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.4.9.zip`.
