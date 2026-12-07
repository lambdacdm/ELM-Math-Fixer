# ELM Math Fixer v1.5.1

## What's New since v1.5

### Nested List & Markdown Parsing (`full-doc`)
- **Fixed nested list flattening & misparsed code blocks**: Corrected `leadingColumns()` returning `0` on pure-whitespace indentation captures in `full-doc.js`, restoring proper multi-level nested `<ul>`/`<ol>` hierarchies and preventing 3rd-level indented list items (and their inline KaTeX formulas) from falling into `<pre><code>` blocks.
- **Improved indentation & delimiter handling**: Preserved consistent sub-list dedent widths under wide ordered markers (e.g. `10.`), prevented tab-stop drift across mixed tabs and spaces in `dedentSubLine()`, stopped sibling spaced horizontal rules (`* * *`, `- - -`) from being swallowed into lists or turning tight lists loose, and capped block recursion at `MAX_BLOCK_DEPTH = 16` to guard against stack overflows on deeply indented text.

### Long-Chat Performance & Guardrails
- **Incremental sticky pairing (`raw-source` / `runtime`)**: Preserved sticky pairings across strict prefix-preserving tail appends so adding a new reply in long conversations no longer re-scores all historical containers, while still invalidating sticky entries on edits, truncations, explicit `clearCache()`, and `MutationObserver`-dirtied/recycled containers.
- **Faster UI & fast-stamp ticks (`content` / `full-doc`)**: Skipped chat body containers (`MARKDOWN`, `.response`, `.elm-mf-user-copy*`) during top-bar and sidebar `TreeWalker` scans, added safe small-root caching for non-`<header>` top bars, and deduplicated `container.textContent` reads on the `renderContainerDoc` fast-stamp path via verified same-tick policy reuse.
- **Expanded regression coverage**: Added unit tests in `tests/full-doc.test.js` and `tests/raw-score.test.js` covering multi-level nested lists, mixed tab/space indentation, horizontal rules after lists, deep recursion safety, and all sticky-pairing guardrails.

## Install

See [README](https://github.com/lambdacdm/ELM-Math-Fixer) for installation instructions. The packaged zip is attached below as `ELM-Math-Fixer-v1.5.1.zip`.
