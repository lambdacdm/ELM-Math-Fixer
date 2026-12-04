(function () {
  'use strict';

  const TARGET_ELEMENTS = 'p, li, h1, h2, h3, h4, h5, h6, td, th';
  const DEBUG = false;
  const log = (...args) => { if (DEBUG) console.log('[ELM Math Fixer]', ...args); };
  const warn = (...args) => { if (DEBUG) console.warn('[ELM Math Fixer]', ...args); };

  const hasMath = (text) => text.includes('$') || text.includes('\\(') || text.includes('\\[');
  const DELIM_COUNT_RE = /(?<!\\)(?:\\\\)*\$\$|(?<!\\)(?:\\\\)*\$(?!\$)|(?<!\\)(?:\\\\)*\\[\[\]()]/g;
  const ZERO_DELIM_COUNTS = Object.freeze({ delimiters: 0, dollars: 0, brackets: 0 });

  function countMathDelimiters(text) {
    if (!text || (!text.includes('$') && !text.includes('\\'))) return ZERO_DELIM_COUNTS;
    DELIM_COUNT_RE.lastIndex = 0;
    let delimiters = 0;
    let dollars = 0;
    let brackets = 0;
    let m;
    while ((m = DELIM_COUNT_RE.exec(text)) !== null) {
      const token = m[0];
      if (token.endsWith('$$')) delimiters++;
      else if (token.endsWith('$')) dollars++;
      else brackets++;
    }
    return { delimiters, dollars, brackets };
  }

  const CORE = globalThis.ELMMathFixerCore;
  if (!CORE) throw new Error('ELM Math Fixer core failed to load.');
  const {
    CONTAINER_SELECTOR,
    FULL_EXCLUDE_SELECTOR,
    MATH_SEGMENT_PATTERN_SOURCE,
    getTextExcluding,
    parseDelimitedMath,
    isBenignKatexError,
    renderMathInto,
    normalizePairedEscapedSetBraces,
    normalizeEscapedLatexText,
    normalizeCodeBlockLatexLayer,
    unwrapEscapedLatexLayer,
    normalizeMathDelimiterWhitespace,
    isEscapedAt,
    isSafeMixedTextMath
  } = CORE;
  const MAX_SPLIT_MATH_NODES = 12;
  const MAX_SPLIT_MATH_LENGTH = 50000;
  const MAX_MISPAIRED_NATIVE_MATH = 12;
  const MAX_MISPAIRED_NATIVE_LENGTH = 20000;
  const SETEXT_OPERATOR_BY_TAG = { H1: '=', H2: '-' };
  let getMathTextCache = new WeakMap();
  const rescuedEmphasisOriginals = new WeakMap();
  const crossingEmphasisOriginals = new WeakMap();

  function isDelimitedMathText(text) {
    return Boolean(parseDelimitedMath(text));
  }

  function getCodeWrappedMathText(code) {
    if (
      code.closest(
        `pre, .elm-math-hidden-original, .elm-math-rescued-block, .elm-math-rescued-code, .elm-math-rescued-wrapper, .elm-math-code-unescaped, ${FULL_EXCLUDE_SELECTOR}`
      )
    ) {
      return null;
    }

    const text = (code.textContent || '').trim();
    if (!isDelimitedMathText(text)) return null;
    return normalizeMathDelimiterWhitespace(text);
  }

  function unescapeEscapedCodeMath(container) {
    container
      .querySelectorAll(
        'code[class~="language-latex"], code[class~="language-tex"], pre > code[class~="language-none"]'
      )
      .forEach((code) => {
        if (
          code.closest(
            `.elm-math-hidden-original, .elm-math-rescued-block, .elm-math-rescued-code, .elm-math-rescued-wrapper, ${FULL_EXCLUDE_SELECTOR}`
          )
        ) {
          return;
        }

        const raw = code.textContent || '';
        if (code.dataset.elmMathRepairedText === raw) return;
        if (!raw.includes('\\\\')) {
          if (code.classList.contains('elm-math-code-unescaped')) {
            code.classList.remove('elm-math-code-unescaped');
            delete code.dataset.elmMathOriginalText;
            delete code.dataset.elmMathRepairedText;
          }
          return;
        }

        const unwrapped = unwrapEscapedLatexLayer(raw);
        let changed = unwrapped !== raw ? unwrapped : normalizeEscapedLatexText(raw);
        if (!code.classList.contains('language-none')) {
          changed = normalizeCodeBlockLatexLayer(changed);
        }
        if (changed === raw) return;

        code.classList.add('elm-math-code-unescaped');
        code.dataset.elmMathOriginalText = raw;
        code.dataset.elmMathRepairedText = changed;
        code.textContent = changed;
      });
  }

  function rescueCodeWrappedMath(container) {
    if (!container?.querySelector?.('code')) return false;
    let changed = false;
    container.querySelectorAll('code').forEach((code) => {
      const mathText = getCodeWrappedMathText(code);
      if (!mathText) return;

      const rendered = document.createElement('span');
      rendered.className = 'elm-math-rescued-code-rendered';
      rendered.textContent = mathText;

      try {
        renderMathInto(rendered);
        if (!hasAcceptableMathResult(rendered)) return;

        const host = document.createElement('span');
        host.className = 'elm-math-rescued-code';
        host.dataset.rawText = code.textContent || '';
        code.dataset.elmMathOriginalDisplay = code.style.display;
        code.classList.add('elm-math-code-original');
        code.style.display = 'none';
        code.replaceWith(host);
        host.appendChild(code);
        host.appendChild(rendered);
        changed = true;
      } catch (error) {
        warn('failed to render code-wrapped math:', error);
      }
    });
    return changed;
  }

  function rescueMixedTextMath(el) {
    if (!hasMath(el.textContent || '')) return;
    const ignoredSelector = [
      'code',
      'pre',
      '.katex',
      '.elm-math-hidden-original',
      '.elm-math-rescued-block',
      '.elm-math-rescued-code',
      '.elm-math-rescued-text',
      '.elm-math-rescued-wrapper',
      '.elm-math-local-chain',
      '.elm-math-local-original',
      '.elm-math-local-rendered',
      '.elm-math-native-brace-repair',
      '.elm-math-code-unescaped',
      FULL_EXCLUDE_SELECTOR
    ].join(', ');

    const unwrappedEntries = normalizeCrossingEmphasis(el, ignoredSelector) || [];

    const runs = getTextRuns(el, ignoredSelector);

    runs.forEach((run) => {
      const runText = run.text.includes('\n') ? flattenSplitInlineMath(run.text) : run.text;
      if (!isSafeMixedTextMath(runText, { allowUndefinedCommands: true })) return;
      const wrapper = document.createElement('span');
      wrapper.textContent = runText;

      try {
        renderMathInto(wrapper);
        if (!hasAcceptableMathResult(wrapper)) return;

        const host = document.createElement('span');
        host.className = 'elm-math-rescued-text';
        host.dataset.rawText = run.text;
        while (wrapper.firstChild) host.appendChild(wrapper.firstChild);
        const originalFrag = document.createDocumentFragment();
        run.nodes[0].replaceWith(host);
        run.nodes.forEach((node) => originalFrag.appendChild(node));
        rescuedEmphasisOriginals.set(host, originalFrag);
      } catch (error) {
        warn('failed to render mixed text math:', error);
      }
    });

    rescueEmphasisSplitMathRuns(runs);

    if (unwrappedEntries.length > 0) {
      const existing = crossingEmphasisOriginals.get(el) || [];
      crossingEmphasisOriginals.set(el, [...existing, ...unwrappedEntries]);
      el.classList.add('elm-math-crossing-normalized');
    }
  }

  function areSeparatedOnlyByComments(a, b) {
    let cur = a?.nextSibling || null;
    while (cur && cur.nodeType === Node.COMMENT_NODE) {
      cur = cur.nextSibling;
    }
    return cur === b;
  }

  function getTextRuns(host, ignoredSelector) {
    const runs = [];
    let current = null;
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    let node;

    while ((node = walker.nextNode())) {
      if (node.parentElement?.closest(ignoredSelector)) {
        current = null;
        continue;
      }
      if (!current || !areSeparatedOnlyByComments(current.nodes[current.nodes.length - 1], node)) {
        current = { nodes: [], text: '' };
        runs.push(current);
      }
      current.nodes.push(node);
      current.text += node.textContent || '';
    }
    return runs;
  }

  function getNodeTextOffset(host, node) {
    const range = document.createRange();
    range.selectNodeContents(host);
    range.setEndBefore(node);
    return range.toString().length;
  }

  function collectTextNodes(root, filterFn = null) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let tn;
    while ((tn = walker.nextNode())) {
      if (!filterFn || filterFn(tn)) nodes.push(tn);
    }
    return nodes;
  }

  function extractMaskedSelectorText(root, selector) {
    if (!selector || !root.querySelector?.(selector)) return root.textContent || '';
    const chunks = [];
    const walk = (node, masked) => {
      if (node.nodeType === 3) {
        const val = node.nodeValue || '';
        if (val) chunks.push(masked ? ' '.repeat(val.length) : val);
        return;
      }
      if (node.nodeType !== 1) return;
      const nextMasked = masked || Boolean(node.matches?.(selector));
      for (let child = node.firstChild; child; child = child.nextSibling) {
        walk(child, nextMasked);
      }
    };
    walk(root, false);
    return chunks.join('');
  }

  // A Markdown emphasis element can span two broken inline formulas at once:
  // the `_..._` pair wraps `[part of $A$][prose][part of $B$]`, so one `<em>`
  // element contains the closing `$` of one formula and the opening `$` of the
  // next. It can also span from inside a display `$$...$$` body into prose
  // (e.g. `per<em>{p,v}(b_i)=0\n$$\nwas found with </em>`), swallowing the
  // closing delimiter. Normalize such elements back into flat text with `_`
  // markers at the math boundaries (symmetric for crossing, asymmetric for
  // spanning), but only after the reconstructed runs validate.
  // Genuine prose emphasis never crosses an odd number of unpaired `$` tokens
  // and never has one endpoint inside a math body, so the parity gate plus the
  // dry-run validation keep it untouched.
  function normalizeCrossingEmphasis(el, ignoredSelector) {
    const emphasisSelector = 'em, i';
    const topEms = Array.from(el.querySelectorAll(emphasisSelector)).filter(
      (node) => !node.closest(ignoredSelector) && !node.parentElement?.closest(emphasisSelector)
    );
    if (topEms.length === 0) return;

    const fullText = extractMaskedSelectorText(el, ignoredSelector);
    const openAt = (endOffset) => countMathDelimiters(fullText.slice(0, endOffset)).dollars % 2 === 1;
    const crossingIndices = [];
    topEms.forEach((em, index) => {
      const emText = em.textContent || '';
      if (!emText.includes('$')) return;
      const start = getNodeTextOffset(el, em);
      if (openAt(start) && openAt(start + emText.length)) crossingIndices.push(index);
    });

    // Spanning: exactly one endpoint inside a math body (display or inline)
    // and the em text itself contains math delimiters. Use asymmetric markers:
    // leading `_` only if start is in a body, trailing `_` only if end is.
    const mathRanges = getMathBodyRanges(fullText);
    const spanningItems = [];
    if (mathRanges.length > 0) {
      topEms.forEach((em, index) => {
        if (crossingIndices.includes(index)) return;
        const emText = em.textContent || '';
        if (!hasMath(emText)) return;
        const start = getNodeTextOffset(el, em);
        const end = start + emText.length;
        const startInBody = mathRanges.some((r) => start >= r.start && start < r.end);
        const endInBody = mathRanges.some((r) => end > r.start && end <= r.end);
        if ((startInBody || endInBody) && !(startInBody && endInBody)) {
          spanningItems.push({ index, startInBody, endInBody });
        }
      });
    }

    if (crossingIndices.length === 0 && spanningItems.length === 0) return;

    // Try standard `_` markers first; if validation fails, retry with `}_`
    // for spanning nodes (Markdown can eat the closing `}` of
    // `\operatorname{per}_{p,v}` together with the `_` pair).
    const tryApply = (braceRestore) => {
      const clone = el.cloneNode(true);
      const cloneTopEms = Array.from(clone.querySelectorAll(emphasisSelector)).filter(
        (node) => !node.closest(ignoredSelector) && !node.parentElement?.closest(emphasisSelector)
      );
      if (cloneTopEms.length !== topEms.length) return false;

      crossingIndices.forEach((index) => unwrapSpanningEmphasis(cloneTopEms[index], true, true));
      spanningItems.forEach(({ index, startInBody, endInBody }) => {
        unwrapSpanningEmphasis(cloneTopEms[index], startInBody, endInBody, braceRestore);
      });
      const runs = getTextRuns(clone, ignoredSelector);
      for (const run of runs) {
        if (!run.text.includes('_') || !hasMath(run.text)) continue;
        if (!validateMixedRunText(run.text)) return false;
      }

      const unwrapped = [];
      crossingIndices.forEach((index) => unwrapSpanningEmphasis(topEms[index], true, true, false, unwrapped));
      spanningItems.forEach(({ index, startInBody, endInBody }) => {
        unwrapSpanningEmphasis(topEms[index], startInBody, endInBody, braceRestore, unwrapped);
      });
      return unwrapped;
    };

    const applied = tryApply(false);
    if (applied) return applied;
    if (spanningItems.length > 0) return tryApply(true) || [];
    return [];
  }

  function unwrapSpanningEmphasis(em, leading, trailing, braceRestore = false, record = null) {
    const shell = record ? em.cloneNode(false) : null;
    let lead = null;
    if (leading) {
      lead = document.createTextNode(braceRestore ? '}_' : '_');
      em.before(lead);
    }
    const children = Array.from(em.childNodes);
    let trail = null;
    if (trailing) {
      trail = document.createTextNode('_');
      em.after(trail);
    }
    em.replaceWith(...children);
    if (record) record.push({ shell, lead, trail, firstInner: children[0] || null, lastInner: children[children.length - 1] || null });
  }

  function validateMixedRunText(runText) {
    const normalized = runText.includes('\n') ? flattenSplitInlineMath(runText) : runText;
    if (!isSafeMixedTextMath(normalized, { allowUndefinedCommands: true })) return false;
    const wrapper = document.createElement('span');
    wrapper.textContent = normalized;
    try {
      renderMathInto(wrapper);
      return hasAcceptableMathResult(wrapper);
    } catch (error) {
      warn('failed to render crossing emphasis math:', error);
      return false;
    }
  }

  // Markdown-damaged inline formulas can survive as emphasis elements: the
  // underscore/subscript pair `_..._` becomes `<em>...</em>`, splitting one
  // `$...$` formula across several text runs. Reconstruct the group of runs
  // connected only by plain emphasis elements, reverse the emphasis back to
  // its original markers (strictly inside the math range), and rescue the
  // group as one formula when the reconstructed text validates while no
  // individual member run did.
  function rescueEmphasisSplitMathRuns(runs) {
    const hasOnlyTextOrCommentOrEmphasisChildren = (el) => {
      if (!el?.firstChild) return false;
      let hasText = false;
      for (let c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === Node.TEXT_NODE) {
          hasText = true;
        } else if (c.nodeType === Node.COMMENT_NODE) {
          continue;
        } else if (
          c.nodeType === Node.ELEMENT_NODE &&
          c.matches('em, i, strong, b') &&
          hasOnlyTextOrCommentOrEmphasisChildren(c)
        ) {
          hasText = true;
        } else {
          return false;
        }
      }
      return hasText;
    };
    const nextNonEmptySibling = (node) => {
      let cur = node?.nextSibling || null;
      while (
        cur &&
        (cur.nodeType === Node.COMMENT_NODE ||
          (cur.nodeType === Node.TEXT_NODE && (cur.nodeValue || '') === ''))
      ) {
        cur = cur.nextSibling;
      }
      return cur;
    };
    const bridgeAnchor = (node) => {
      if (!node || node.nodeType !== Node.TEXT_NODE) return null;
      let anchor = node;
      let em = node.parentElement;
      while (em && em.matches('em, i, strong, b') && hasOnlyTextOrCommentOrEmphasisChildren(em)) {
        anchor = em;
        em = em.parentElement;
      }
      return anchor;
    };

    const groups = [];
    let currentGroup = null;
    for (let i = 0; i < runs.length; i++) {
      const run = runs[i];
      if (!run.nodes[0]?.isConnected) {
        currentGroup = null;
        continue;
      }
      if (!currentGroup) {
        currentGroup = { runs: [run] };
        groups.push(currentGroup);
        continue;
      }
      const previousRun = currentGroup.runs[currentGroup.runs.length - 1];
      const endAnchor = bridgeAnchor(previousRun.nodes[previousRun.nodes.length - 1]);
      const startAnchor = bridgeAnchor(run.nodes[0]);
      if (!endAnchor || (endAnchor.nextSibling !== startAnchor && nextNonEmptySibling(endAnchor) !== startAnchor)) {
        currentGroup = { runs: [run] };
        groups.push(currentGroup);
        continue;
      }
      currentGroup.runs.push(run);
    }

    groups.forEach((group) => {
      if (group.runs.length < 2) return;
      const fragment = document.createElement('span');
      const appendedEm = new Set();
      group.runs.forEach((run) => {
        run.nodes.forEach((node) => {
          const anchor = bridgeAnchor(node);
          if (anchor && anchor.nodeType === Node.ELEMENT_NODE) {
            if (!appendedEm.has(anchor)) {
              appendedEm.add(anchor);
              fragment.appendChild(anchor.cloneNode(true));
            }
          } else {
            fragment.appendChild(node.cloneNode(true));
          }
        });
      });
      const rawText = group.runs.map((run) => run.text).join('');
      const awareFragment = getMathAwareClone(fragment);
      stripCommentNodes(awareFragment);
      awareFragment.normalize();
      collectTextNodes(awareFragment).forEach((textNode) => {
        if (!textNode.parentElement?.closest('code, pre') && textNode.nodeValue && textNode.nodeValue.includes('\n')) {
          textNode.nodeValue = flattenSplitInlineMath(textNode.nodeValue);
        }
      });
      const groupText = awareFragment.textContent || '';
      if (groupText === rawText) return;
      if (!isSafeMixedTextMath(groupText, { allowUndefinedCommands: true })) return;

      try {
        renderMathInto(awareFragment);
        if (!hasAcceptableMathResult(awareFragment)) return;

        const host = document.createElement('span');
        host.className = 'elm-math-rescued-text';
        host.dataset.rawText = rawText;
        while (awareFragment.firstChild) host.appendChild(awareFragment.firstChild);
        const allNodes = group.runs.flatMap((run) => run.nodes);
        const replaceTargets = [];
        allNodes.forEach((node) => {
          const target = bridgeAnchor(node) || node;
          if (!replaceTargets.includes(target)) replaceTargets.push(target);
        });
        if (replaceTargets.length === 0) return;
        const expandedTargets = [];
        for (let k = 0; k < replaceTargets.length; k++) {
          const target = replaceTargets[k];
          if (!expandedTargets.includes(target)) expandedTargets.push(target);
          const nextTarget = k + 1 < replaceTargets.length ? replaceTargets[k + 1] : null;
          if (nextTarget && target.parentNode === nextTarget.parentNode) {
            let cursor = target.nextSibling;
            const skippedEmpty = [];
            while (
              cursor &&
              cursor !== nextTarget &&
              (cursor.nodeType === Node.COMMENT_NODE ||
                (cursor.nodeType === Node.TEXT_NODE && (cursor.nodeValue || '') === ''))
            ) {
              if (cursor.nodeType === Node.TEXT_NODE) skippedEmpty.push(cursor);
              cursor = cursor.nextSibling;
            }
            if (cursor === nextTarget) {
              for (let s = 0; s < skippedEmpty.length; s++) {
                if (!expandedTargets.includes(skippedEmpty[s])) expandedTargets.push(skippedEmpty[s]);
              }
            }
          }
        }
        const originalFrag = document.createDocumentFragment();
        expandedTargets[0].replaceWith(host);
        expandedTargets.forEach((target) => originalFrag.appendChild(target));
        rescuedEmphasisOriginals.set(host, originalFrag);
      } catch (error) {
        warn('failed to render emphasis-split mixed text math:', error);
      }
    });
  }

  function hasNativeRenderedMath(el) {
    const wrapper = el.querySelector(':scope > .elm-math-rescued-wrapper');
    if (wrapper) return false;
    const ownRepairSelector = '.elm-math-rescued-wrapper, .elm-math-rescued-code, .elm-math-rescued-text, .elm-math-local-chain, .elm-math-native-brace-repair, .elm-math-hidden-original';
    return Array.from(el.querySelectorAll('.katex, .katex-display')).some(
      (node) => !node.closest(ownRepairSelector)
    );
  }

  function getNativeMathSource(math) {
    return (
      math.querySelector('annotation[encoding="application/x-tex"]')?.textContent ||
      math.dataset.copytexLatex ||
      ''
    );
  }

  function restoreNativeBraceRepair(host) {
    const original = host.querySelector(':scope > .elm-math-native-brace-original');
    if (!original) {
      host.remove();
      return;
    }

    original.style.display = original.dataset.elmMathOriginalDisplay || '';
    delete original.dataset.elmMathOriginalDisplay;
    original.classList.remove('elm-math-native-brace-original');
    host.replaceWith(original);
  }

  function rescueNativePairedSetBraces(el) {
    const roots = Array.from(el.querySelectorAll('.katex-display, .katex')).filter((root) => {
      if (
        root.closest(
          `.elm-math-native-brace-repair, .elm-math-local-original, .elm-math-hidden-original, .elm-math-rescued-code, .elm-math-rescued-text, .elm-math-rescued-wrapper, .elm-math-rescued-block, ${FULL_EXCLUDE_SELECTOR}`
        )
      ) {
        return false;
      }
      if (root.matches('.katex-display')) {
        return !root.parentElement?.closest('.katex-display');
      }
      return !root.parentElement?.closest('.katex, .katex-display');
    });
    let repaired = false;

    roots.forEach((root) => {
      const source = getNativeMathSource(root);
      const normalized = normalizePairedEscapedSetBraces(source);
      if (!source || normalized === source) return;

      const displayMode = root.matches('.katex-display');
      const rendered = document.createElement('span');
      rendered.className = 'elm-math-native-brace-rendered';
      rendered.textContent = displayMode ? `$$${normalized}$$` : `$${normalized}$`;

      try {
        renderMathInto(rendered);
        if (!hasAcceptableSingleMathResult(rendered)) {
          return;
        }

        const host = document.createElement('span');
        host.className = 'elm-math-native-brace-repair';
        host.dataset.rawText = source;
        root.dataset.elmMathOriginalDisplay = root.style.display;
        root.classList.add('elm-math-native-brace-original');
        root.style.display = 'none';
        root.replaceWith(host);
        host.append(root, rendered);
        repaired = true;
      } catch (error) {
        warn('failed to repair paired escaped set braces:', error);
      }
    });

    return repaired;
  }

  function isLikelyMispairedProse(source) {
    const trimmed = source.trim();
    return (
      trimmed.split(/\s+/).length >= 2 &&
      /^[\p{L}\p{M}][\p{L}\p{M}\s,.;:'"!?()\-\u2013\u2014]*$/u.test(trimmed)
    );
  }

  function countUnescapedDollars(text) {
    let count = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '$' && !isEscapedAt(text, i)) count++;
    }
    return count;
  }

  function hasProseLikeInlineMath(text) {
    const segmentPattern = /\$(?!\$)([^$\r\n]+?)\$/g;
    let match;
    while ((match = segmentPattern.exec(text)) !== null) {
      if (isLikelyMispairedProse(match[1])) return true;
    }
    return false;
  }

  function padMispairedNativeText(source) {
    const leadingSpace = /^\s/.test(source) || /^[,.;:!?)\]}]/.test(source) ? '' : ' ';
    const trailingSpace = /\s$/.test(source) || /[(\[{]$/.test(source) ? '' : ' ';
    return `${leadingSpace}${source}${trailingSpace}`;
  }

  function collectMispairedNativeTokens(el) {
    const tokens = [];
    let virtualText = '';

    function addToken(token, text) {
      token.start = virtualText.length;
      virtualText += text;
      token.end = virtualText.length;
      token.text = text;
      tokens.push(token);
    }

    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent || '';
        if (text) {
          addToken(
            {
              type: 'text',
              node,
              restricted: Boolean(node.parentElement?.closest('a, code, pre, button'))
            },
            text
          );
        }
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const element = node;
      if (
        element.matches(
          `.elm-math-local-original, .elm-math-local-chain, .elm-math-native-brace-repair, .katex-display, .elm-math-rescued-code, .elm-math-rescued-text, .elm-math-rescued-wrapper, .elm-math-rescued-block, .elm-math-hidden-original, ${FULL_EXCLUDE_SELECTOR}`
        )
      ) {
        return;
      }

      if (
        element.matches('.katex') &&
        !element.parentElement?.closest('.katex') &&
        !element.closest('.katex-display')
      ) {
        const source = getNativeMathSource(element);
        if (!source) return;
        const paddedSource = padMispairedNativeText(source);
        addToken(
          {
            type: 'math',
            node: element,
            source,
            restricted: Boolean(element.closest('a, code, pre, button'))
          },
          `$${paddedSource}$`
        );
        return;
      }

      Array.from(element.childNodes).forEach(visit);
    }

    Array.from(el.childNodes).forEach(visit);
    return { tokens, virtualText };
  }

  function findMispairedNativeRanges(el) {
    const { tokens, virtualText } = collectMispairedNativeTokens(el);
    const mathTokens = tokens.filter((token) => token.type === 'math');
    if (mathTokens.length === 0 || mathTokens.length > MAX_MISPAIRED_NATIVE_MATH) return [];

    const rawDollars = [];
    tokens.forEach((token) => {
      if (token.type !== 'text' || token.restricted) return;
      for (let offset = 0; offset < token.text.length; offset++) {
        if (token.text[offset] === '$' && !isEscapedAt(token.text, offset)) {
          rawDollars.push({ token, offset, position: token.start + offset });
        }
      }
    });

    const candidates = [];
    for (let i = 0; i + 1 < rawDollars.length; i += 2) {
      const start = rawDollars[i];
      const end = rawDollars[i + 1];
      const enclosedTokens = tokens.filter(
        (token) => token.start > start.position && token.end <= end.position
      );
      const enclosedMath = enclosedTokens.filter((token) => token.type === 'math');
      const reconstructed = virtualText.slice(start.position, end.position + 1);
      const dollarCount = countUnescapedDollars(reconstructed);

      if (
        enclosedMath.length === 0 ||
        enclosedTokens.some((token) => token.restricted) ||
        reconstructed.length > MAX_MISPAIRED_NATIVE_LENGTH ||
        reconstructed.includes('$$') ||
        dollarCount < 4 ||
        dollarCount % 2 !== 0 ||
        hasProseLikeInlineMath(reconstructed) ||
        !isSafeMixedTextMath(reconstructed, { allowUndefinedCommands: true })
      ) {
        continue;
      }

      const inspectionRange = document.createRange();
      inspectionRange.setStart(start.token.node, start.offset);
      inspectionRange.setEnd(end.token.node, end.offset + 1);
      if (inspectionRange.cloneContents().querySelector?.('a, code, pre, img, button')) {
        continue;
      }

      candidates.push({ start, end, reconstructed, dollarCount });
    }

    return candidates;
  }

  function restoreLocalMathChain(host, boundaryParents = null) {
    const original = host.querySelector(':scope > .elm-math-local-original');
    const parent = host.parentNode;
    if (!original || !parent) {
      host.remove();
      return;
    }

    while (original.firstChild) parent.insertBefore(original.firstChild, host);
    host.remove();
    if (boundaryParents) boundaryParents.add(parent);
    else parent.normalize();
  }

  function rescueMispairedNativeInlineMath(el) {
    const candidates = findMispairedNativeRanges(el);
    if (candidates.length === 0) return false;

    const prepared = [];
    try {
      candidates.forEach((candidate) => {
        const rendered = document.createElement('span');
        rendered.className = 'elm-math-local-rendered';
        rendered.textContent = candidate.reconstructed;
        renderMathInto(rendered);
        if (
          !hasAcceptableMathResult(rendered) ||
          rendered.querySelectorAll('.katex').length + rendered.querySelectorAll('.katex-error').length !==
            candidate.dollarCount / 2
        ) {
          throw new Error('local reconstruction did not render every formula');
        }
        prepared.push({ ...candidate, rendered });
      });
    } catch (error) {
      warn('failed to validate local native math repair:', error);
      return false;
    }

    const inserted = [];
    try {
      prepared
        .sort((a, b) => b.start.position - a.start.position)
        .forEach((candidate) => {
          const range = document.createRange();
          range.setStart(candidate.start.token.node, candidate.start.offset);
          range.setEnd(candidate.end.token.node, candidate.end.offset + 1);

          const original = document.createElement('span');
          original.className = 'elm-math-local-original';
          original.style.display = 'none';
          original.appendChild(range.extractContents());

          const host = document.createElement('span');
          host.className = 'elm-math-local-chain';
          host.dataset.rawText = candidate.reconstructed;
          host.append(original, candidate.rendered);
          range.insertNode(host);
          inserted.push(host);
        });
      return inserted.length > 0;
    } catch (error) {
      inserted.forEach((host) => restoreLocalMathChain(host));
      warn('failed to install local native math repair:', error);
      return false;
    }
  }

  function protectNativeMathBoundaryWhitespace(el) {
    el.querySelectorAll('.katex').forEach((math) => {
      if (
        math.parentElement?.closest('.katex') ||
        math.closest(
          `.katex-display, .elm-math-local-chain, .elm-math-rescued-text, .elm-math-native-brace-repair, ${FULL_EXCLUDE_SELECTOR}`
        )
      ) {
        return;
      }

      let before = math.previousSibling;
      while (
        before &&
        (before.nodeType === Node.COMMENT_NODE ||
          (before.nodeType === Node.TEXT_NODE && (before.nodeValue || '') === ''))
      ) {
        before = before.previousSibling;
      }
      if (before?.nodeType === Node.TEXT_NODE && /[ \t]$/.test(before.textContent || '')) {
        const beforeText = before.textContent || '';
        const wsChar = beforeText.slice(-1);
        before.textContent = beforeText.slice(0, -1);
        const spacer = document.createElement('span');
        spacer.className = 'elm-math-boundary-space';
        spacer.dataset.originalWhitespace = wsChar;
        spacer.textContent = '\u00a0';
        math.before(spacer);
      }

      let after = math.nextSibling;
      while (
        after &&
        (after.nodeType === Node.COMMENT_NODE ||
          (after.nodeType === Node.TEXT_NODE && (after.nodeValue || '') === ''))
      ) {
        after = after.nextSibling;
      }
      if (after?.nodeType === Node.TEXT_NODE && /^[ \t]/.test(after.textContent || '')) {
        const afterText = after.textContent || '';
        const wsChar = afterText.slice(0, 1);
        after.textContent = afterText.slice(1);
        const spacer = document.createElement('span');
        spacer.className = 'elm-math-boundary-space';
        spacer.dataset.originalWhitespace = wsChar;
        spacer.textContent = '\u00a0';
        math.after(spacer);
      }
    });
  }

  function findUnescapedDelimiter(text, needle, from) {
    let pos = text.indexOf(needle, from);
    while (pos !== -1) {
      if (!isEscapedAt(text, pos)) return pos;
      pos = text.indexOf(needle, pos + 1);
    }
    return -1;
  }

  function getMathBodyRanges(text) {
    const twoCharDelims = [['$$', '$$'], ['\\[', '\\]'], ['\\(', '\\)']];
    const ranges = [];
    for (let i = 0; i < text.length;) {
      let handled = false;
      for (const [openDelim, closeDelim] of twoCharDelims) {
        if (text.startsWith(openDelim, i) && !isEscapedAt(text, i)) {
          const close = findUnescapedDelimiter(text, closeDelim, i + 2);
          if (close !== -1) {
            ranges.push({ start: i + 2, end: close });
            i = close + 2;
          } else {
            i += 2;
          }
          handled = true;
          break;
        }
      }
      if (handled) continue;
      if (text[i] === '$' && !isEscapedAt(text, i)) {
        let close = -1;
        for (let j = i + 1; j < text.length; j++) {
          if (text[j] === '\r' || text[j] === '\n') break;
          if (text[j] === '$' && !isEscapedAt(text, j)) {
            if (text[j + 1] === '$') break;
            if (j > i + 1) close = j;
            break;
          }
        }
        if (close !== -1) {
          ranges.push({ start: i + 1, end: close });
          i = close + 1;
          continue;
        }
        i++;
        continue;
      }
      i++;
    }
    return ranges;
  }

  // Reverse Markdown emphasis only when it sits inside a math-delimited range.
  // Genuine prose emphasis remains as DOM markup and keeps its visual styling.
  // When the default marker reconstruction (e.g. `_..._`) does not produce valid
  // LaTeX, we fall back to alternative emphasis markers and finally to plain
  // text unwrapping so Markdown-damaged math (notably inside pmatrix cells) can
  // still render.
  function extractMaskedCodeCloneText(root) {
    return extractMaskedSelectorText(root, 'code, pre');
  }

  function getMathAwareClone(el, assumeMath = false, options = {}) {
    const clone = options.inPlace ? el : el.cloneNode(true);
    if (!clone.querySelector?.('em, i, strong, b')) return clone;
    const fullText = extractMaskedCodeCloneText(clone);
    if (!assumeMath && !hasMath(fullText)) return clone;

    const mathRanges = assumeMath
      ? [{ start: 0, end: fullText.length }]
      : getMathBodyRanges(fullText);
    const emphasisNodes = Array.from(clone.querySelectorAll('em, i, strong, b')).filter(
      (node) => !node.closest('code, pre') && !node.parentElement?.closest('em, i, strong, b')
    );
    if (emphasisNodes.length === 0) return clone;
    const rangeForPos = document.createRange();
    rangeForPos.selectNodeContents(clone);
    const positionedNodes = emphasisNodes.map((node) => {
      rangeForPos.setEndBefore(node);
      const start = rangeForPos.toString().length;
      const text = node.textContent || '';
      return {
        node,
        start,
        end: start + text.length,
        hasCodeOrPre: Boolean(node.querySelector('code, pre'))
      };
    });

    const containedNodes = positionedNodes.filter(({ start, end }) =>
      mathRanges.some((mathRange) => start >= mathRange.start && end <= mathRange.end)
    );
    const crossingNodes = positionedNodes.filter(
      ({ start, end }) =>
        !mathRanges.some((mathRange) => start >= mathRange.start && end <= mathRange.end) &&
        mathRanges.some((mathRange) => start >= mathRange.start && start < mathRange.end) &&
        mathRanges.some((mathRange) => end > mathRange.start && end <= mathRange.end)
    );
    const spanningNodes = positionedNodes.filter(
      ({ start, end, node }) =>
        !mathRanges.some((mathRange) => start >= mathRange.start && end <= mathRange.end) &&
        !crossingNodes.some((n) => n.node === node) &&
        (mathRanges.some((mathRange) => start >= mathRange.start && start < mathRange.end) ||
          mathRanges.some((mathRange) => end > mathRange.start && end <= mathRange.end)) &&
        hasMath(node.textContent || '')
    );
    const mathNodes = [...containedNodes, ...crossingNodes, ...spanningNodes];
    if (mathNodes.length === 0) return clone;

    const containedNodeSet = new Set(containedNodes.map((cn) => cn.node));
    const spanningNodeSet = new Set(spanningNodes.map((sn) => sn.node));
    const mathNodeSet = new Set(mathNodes.map((mn) => mn.node));

    const replaceMathEmNode = (node, leading, trailing, preserveChildren) => {
      if (!preserveChildren) {
        const text = node.textContent || '';
        node.replaceWith(document.createTextNode(`${leading}${text}${trailing}`));
        return;
      }
      const frag = document.createDocumentFragment();
      if (leading) frag.appendChild(document.createTextNode(leading));
      while (node.firstChild) frag.appendChild(node.firstChild);
      if (trailing) frag.appendChild(document.createTextNode(trailing));
      node.replaceWith(frag);
    };

    const tryEmphasisTrial = (resolveNodeReplacement) => {
      const parts = [];
      let cursor = 0;
      const replacements = new Array(positionedNodes.length);
      for (let idx = 0; idx < positionedNodes.length; idx++) {
        const pn = positionedNodes[idx];
        const rep = resolveNodeReplacement(pn.node, pn);
        replacements[idx] = rep;
        if (!rep) continue;
        if (pn.start > cursor) parts.push(fullText.slice(cursor, pn.start));
        const innerText = !rep.preserveChildren && pn.hasCodeOrPre
          ? (pn.node.textContent || '')
          : fullText.slice(pn.start, pn.end);
        parts.push(rep.leading, innerText, rep.trailing);
        cursor = pn.end;
      }
      if (cursor < fullText.length) parts.push(fullText.slice(cursor));
      let validationText = normalizeMathDelimiterWhitespace(parts.join(''));
      if (assumeMath) {
        const open = validationText.startsWith('$$');
        const close = validationText.endsWith('$$');
        if (!open && close) validationText = '$$' + validationText;
        else if (open && !close) validationText = validationText + '$$';
        else if (!open && !close) validationText = '$$' + validationText + '$$';
      }
      if (!isSafeMixedTextMath(validationText, { allowUndefinedCommands: true })) return null;
      for (let idx = 0; idx < positionedNodes.length; idx++) {
        const rep = replacements[idx];
        if (rep) replaceMathEmNode(positionedNodes[idx].node, rep.leading, rep.trailing, rep.preserveChildren);
      }
      clone.normalize();
      return clone;
    };

    const candidateSets = [['_', '__'], ['*', '**'], ['', '']];
    for (const [emMarker, strongMarker] of candidateSets) {
      const trial = tryEmphasisTrial((node, pn) => {
        if (!mathNodeSet.has(pn.node)) return null;
        const marker = node.matches('strong, b') ? strongMarker : emMarker;
        const startInBody = mathRanges.some((r) => pn.start >= r.start && pn.start < r.end);
        const endInBody = mathRanges.some((r) => pn.end > r.start && pn.end <= r.end);
        return {
          leading: startInBody ? marker : '',
          trailing: endInBody ? marker : '',
          preserveChildren: !containedNodeSet.has(pn.node)
        };
      });
      if (trial) return trial;
    }

    // Additional trial for spanning nodes: Markdown can eat the closing `}` of
    // `\operatorname{per}_{p,v}` together with the `_` pair, leaving
    // `\operatorname{per<em>{p,v}...`. Inserting `_` alone gives unbalanced
    // braces. Try `}` + marker to restore `\operatorname{per}_{p,v}...`.
    if (spanningNodes.length > 0) {
      const trial = tryEmphasisTrial((node, pn) => {
        const isSpanning = spanningNodeSet.has(pn.node);
        if (!isSpanning && !mathNodeSet.has(pn.node)) return null;
        const marker = node.matches('strong, b') ? '__' : '_';
        const startInBody = mathRanges.some((r) => pn.start >= r.start && pn.start < r.end);
        const endInBody = mathRanges.some((r) => pn.end > r.start && pn.end <= r.end);
        return {
          leading: startInBody ? (isSpanning ? `}${marker}` : marker) : '',
          trailing: endInBody ? marker : '',
          preserveChildren: isSpanning || !containedNodeSet.has(pn.node)
        };
      });
      if (trial) return trial;
    }

    // All marker candidates failed validation; use the default reconstruction
    // (underscore) which preserves the historical subscript behavior.
    // Crossing/spanning nodes are intentionally excluded from the fallback — if no
    // marker set validated, a crossing unwrap would corrupt prose.
    containedNodes.forEach(({ node }) => {
      const marker = node.matches('strong, b') ? '__' : '_';
      node.replaceWith(document.createTextNode(`${marker}${node.textContent}${marker}`));
    });
    clone.normalize();
    return clone;
  }

  function getMathAwareText(el, assumeMath = false) {
    if (el.nodeType === Node.TEXT_NODE) return el.nodeValue || '';
    if (!el.querySelector?.('em, i, strong, b')) {
      const plainText = el.textContent || '';
      if (assumeMath) getMathTextCache.set(el, plainText);
      return plainText;
    }
    // Without math markers the math-aware clone is an untouched deep clone,
    // so the live textContent is identical and skips the cloneNode entirely.
    // (Eaten-delimiter repairs operate on elements WITHOUT math markers too,
    // but they only need this same text — the skip below stays transparent.)
    if (!assumeMath && !hasMath(el.textContent || '')) return el.textContent || '';
    if (assumeMath) {
      const cached = getMathTextCache.get(el);
      if (cached !== undefined) return cached;
    }
    const text = getMathAwareClone(el, assumeMath).textContent || '';
    if (assumeMath) getMathTextCache.set(el, text);
    return text;
  }

  const RENDERED_EXCLUDE_SELECTOR = [
    '.katex',
    '.katex-display',
    '.elm-math-rescued-text',
    '.elm-math-rescued-wrapper',
    '.elm-math-rescued-block',
    '.elm-math-rescued-code',
    '.elm-math-hidden-original',
    '.elm-math-local-chain',
    '.elm-math-local-rendered',
    'code',
    'pre',
    FULL_EXCLUDE_SELECTOR
  ].join(', ');

  function getMathAwareTextExcludingRendered(el, assumeMath = false) {
    if (!el.querySelector?.(RENDERED_EXCLUDE_SELECTOR)) {
      return getMathAwareText(el, assumeMath);
    }
    const clone = el.cloneNode(true);
    clone.querySelectorAll(RENDERED_EXCLUDE_SELECTOR).forEach((node) => node.remove());
    return getMathAwareClone(clone, assumeMath, { inPlace: true }).textContent || '';
  }

  function isLikelyMathFragment(text) {
    const trimmed = text.trim();
    if (!trimmed) return false;

    if (/\\[A-Za-z]+|[_^{}]|\d|[+\-*/<>]|[()[\],]/.test(trimmed)) return true;
    return !/[A-Za-z]{3,}/.test(trimmed);
  }

  function isEmptySplitListMarker(node) {
    if (node?.nodeType !== Node.ELEMENT_NODE) return false;
    if (!node.matches('ol, ul') || node.children.length !== 1) return false;
    const item = node.firstElementChild;
    return item?.tagName === 'LI' && !(item.textContent || '').trim();
  }

  function hasOnlyAllowedSplitSeparators(previous, next, markers) {
    let cursor = previous.nextSibling;
    let emptyListCount = 0;
    while (cursor && cursor !== next) {
      if (cursor.nodeType === Node.ELEMENT_NODE) {
        if (!isEmptySplitListMarker(cursor) || emptyListCount > 0) return false;
        emptyListCount++;
        if (markers && cursor.tagName === 'UL') markers.push(cursor);
      } else if (cursor.nodeType === Node.TEXT_NODE && (cursor.nodeValue || '').trim()) {
        return false;
      }
      cursor = cursor.nextSibling;
    }
    return cursor === next;
  }

  function flattenSplitInlineMath(text) {
    let out = '';
    for (let i = 0; i < text.length;) {
      if (text[i] !== '$' || isEscapedAt(text, i)) {
        out += text[i];
        i++;
        continue;
      }
      if (text[i + 1] === '$') {
        const close = findUnescapedDelimiter(text, '$$', i + 2);
        if (close !== -1) {
          out += text.slice(i, close + 2);
          i = close + 2;
        } else {
          out += '$$';
          i += 2;
        }
        continue;
      }
      let close = -1;
      for (let j = i + 1; j < text.length; j++) {
        if (text[j] !== '$' || isEscapedAt(text, j)) continue;
        if (text[j + 1] === '$') break;
        close = j;
        break;
      }
      if (close !== -1) {
        const segment = text.slice(i, close + 1);
        out += segment.includes('\n') ? segment.replace(/\s*\n\s*/g, ' ') : segment;
        i = close + 1;
      } else {
        out += text[i];
        i++;
      }
    }
    return out;
  }

  function buildSetextRepairedText(nodes, textFragments, checkFragments = textFragments) {
    let text = '';
    const effectiveOperators = [];
    nodes.forEach((item, index) => {
      text += textFragments[index];
      const operator = SETEXT_OPERATOR_BY_TAG[item.tagName];
      const hasLaterMathFragment = checkFragments.slice(index + 1).some(Boolean);
      if (operator && hasLaterMathFragment) {
        text += `\n${operator}\n`;
        effectiveOperators.push(operator);
      } else if (index < nodes.length - 1) {
        text += '\n';
      }
    });
    let reason = 'setext-operators';
    if (effectiveOperators.length === 1 && effectiveOperators[0] === '=') reason = 'setext-equals';
    if (effectiveOperators.length === 1 && effectiveOperators[0] === '-') reason = 'setext-minus';
    return { text, reason };
  }

  // Markdown consumes standalone "=" and "-" lines as Setext heading markers.
  // Infer them only inside one structurally continuous split display formula.
  function inferSetextOperatorRepair(group) {
    if (group.length < 2 || group[group.length - 1].tagName !== 'P') return null;
    if (!['H1', 'H2'].includes(group[0].tagName)) return null;
    if (group.some((node) => !['H1', 'H2', 'P'].includes(node.tagName))) return null;

    for (let i = 1; i < group.length; i++) {
      if (
        group[i].parentElement !== group[0].parentElement ||
        !hasOnlyAllowedSplitSeparators(group[i - 1], group[i])
      ) {
        return null;
      }
    }

    const fragments = group.map((node) => {
      const hiddenOrig = node?.querySelector?.(':scope > .elm-math-hidden-original');
      return getMathAwareText(hiddenOrig || node, true);
    });
    const openingText = fragments[0].trim();
    const closingText = fragments[fragments.length - 1].trim();
    const completeText = fragments.join('\n');

    if (!openingText.startsWith('$$') || !closingText.endsWith('$$')) return null;
    if ((openingText.match(/\$\$/g) || []).length !== 1) return null;
    if ((completeText.match(/\$\$/g) || []).length !== 2) return null;

    const mathFragments = fragments.map((fragment, index) => {
      let body = fragment.trim();
      if (index === 0) body = body.slice(2).trim();
      if (index === fragments.length - 1) body = body.slice(0, -2).trim();
      return body;
    });
    const nonemptyMathFragments = mathFragments.filter(Boolean);
    const hasClosingOnlyParagraph =
      mathFragments[mathFragments.length - 1] === '' && closingText === '$$';
    if (nonemptyMathFragments.length < (hasClosingOnlyParagraph ? 1 : 2)) return null;
    if (mathFragments.some((fragment, index) => {
      if (fragment) return !isLikelyMathFragment(fragment);
      return index !== mathFragments.length - 1 || !hasClosingOnlyParagraph;
    })) {
      return null;
    }

    const { text: repairedText, reason } = buildSetextRepairedText(group, fragments, mathFragments);
    if (!isSafeMixedTextMath(repairedText, { allowUndefinedCommands: true })) return null;
    return { text: repairedText, reason };
  }

  // Markdown treats "\[" and "\]" as punctuation escapes, so a display formula
  // split by Markdown may lose its backslash delimiters entirely, leaving bare
  // "[" and "]" that no other repair path recognises. Rebuild \[...\] only for
  // a structural Setext chain (heading + closing paragraph) whose body
  // contains a LaTeX command and which validates cleanly.
  function rescueEatenBracketSetext(el) {
    if (hasNativeRenderedMath(el)) return null;

    const group = [el];
    const separatorMarkers = [];
    let node = el.nextSibling;
    while (node && group.length < MAX_SPLIT_MATH_NODES) {
      if (node.nodeType === Node.COMMENT_NODE || (node.nodeType === Node.TEXT_NODE && !(node.nodeValue || '').trim())) {
        node = node.nextSibling;
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return null;
      if (isEmptySplitListMarker(node)) {
        node = node.nextSibling;
        continue;
      }
      if (!['H1', 'H2', 'P'].includes(node.tagName)) return null;
      if (node.parentElement !== el.parentElement) return null;
      if (!hasOnlyAllowedSplitSeparators(group[group.length - 1], node, separatorMarkers)) return null;
      if (hasNativeRenderedMath(node)) return null;
      group.push(node);
      if (getMathAwareText(node, true).trimEnd().endsWith(']')) break;
      node = node.nextSibling;
    }
    if (group.length < 2 || group[group.length - 1].tagName !== 'P') return null;

    const fragments = group.map((item) => getMathAwareText(item, true));
    const completeText = fragments.join('\n');
    if (completeText.length > MAX_SPLIT_MATH_LENGTH) return null;
    const openingText = fragments[0].trimStart();
    const closingText = fragments[fragments.length - 1].trimEnd();
    if (!openingText.startsWith('[') || !closingText.endsWith(']')) return null;
    if ((completeText.match(/[[]/g) || []).length !== 1) return null;
    if ((completeText.match(/[\]]/g) || []).length !== 1) return null;

    const bodyFragments = fragments.map((fragment, index) => {
      let body = fragment.trim();
      if (index === 0) body = body.slice(1).trim();
      if (index === fragments.length - 1) body = body.slice(0, -1).trim();
      return restoreEatenBracketBackslashes(body);
    });
    if (!bodyFragments.some((body) => /\\[A-Za-z]+/.test(body))) return null;
    const hasClosingOnlyParagraph =
      bodyFragments[bodyFragments.length - 1] === '' && closingText === ']';
    if (bodyFragments.some((body, index) => {
      if (body) return !isLikelyMathFragment(body);
      return index !== bodyFragments.length - 1 || !hasClosingOnlyParagraph;
    })) {
      return null;
    }

    const built = buildSetextRepairedText(group, bodyFragments);
    const repairedText = `\\[ ${built.text} \\]`;
    if (!isSafeMixedTextMath(repairedText, { allowUndefinedCommands: true })) return null;

    return finalizeSplitMathRescue(group, separatorMarkers, repairedText, { text: repairedText, reason: built.reason })
      ? group
      : null;
  }

  const EATEN_BRACKET_ARGUMENT_COMMANDS = (() => {
    const map = Object.create(null);
    const add = (arity, list) => list.split(' ').forEach((cmd) => { map[cmd] = arity; });
    add(1, 'sqrt mathbb mathrm mathbf mathcal mathfrak mathscr mathsf mathtt mathit boldsymbol bm hat widehat bar overline underline vec tilde widetilde check acute grave breve dot ddot dddot mathring overrightarrow overleftarrow overleftrightarrow underrightarrow underleftarrow boxed cancel bcancel xcancel sout text textrm textsf texttt textbf textit textnormal textsc emph mbox makebox substack pmod pod operatorname mathclap mathllap mathrlap smash xrightarrow xleftarrow xRightarrow xLeftarrow xleftrightarrow xLeftrightarrow xhookleftarrow xhookrightarrow xmapsto xlongequal xtwoheadleftarrow xtwoheadrightarrow mathord mathbin mathrel mathopen mathclose mathpunct mathinner mathop color begin end underbrace overbrace phantom hphantom vphantom hspace vspace mspace');
    add(2, 'frac dfrac tfrac cfrac binom dbinom tbinom overset underset stackrel textcolor colorbox href raisebox newcommand renewcommand DeclareMathOperator');
    add(3, 'fcolorbox');
    add(6, 'genfrac');
    return map;
  })();
  function restoreEatenLiteralBraces(text) {
    let result = '';
    const argStack = [0];
    let pendingEnvColSpec = false;
    const braceStack = [];
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\\') {
        let j = i + 1;
        while (j < text.length && /[A-Za-z]/.test(text[j])) j++;
        if (j === i + 1) {
          result += text.slice(i, i + 2);
          i++;
          continue;
        }
        const cmd = text.slice(i + 1, j);
        const arity = EATEN_BRACKET_ARGUMENT_COMMANDS[cmd];
        if (arity) argStack[argStack.length - 1] += arity;
        if (cmd === 'begin') pendingEnvColSpec = true;
        if (j < text.length && text[j] === '*') j++;
        result += text.slice(i, j);
        i = j - 1;
        continue;
      }
      if (ch === '{') {
        let prev = i - 1;
        while (prev >= 0 && /\s/.test(text[prev])) prev--;
        const afterScript = prev >= 0 && (text[prev] === '^' || text[prev] === '_');
        const curPending = argStack[argStack.length - 1];
        const isArgument = afterScript || curPending > 0;
        if (!afterScript && curPending > 0) argStack[argStack.length - 1]--;
        const trackEnv = pendingEnvColSpec && braceStack.length === 0 && isArgument;
        if (trackEnv) pendingEnvColSpec = false;
        braceStack.push({ type: isArgument ? 'arg' : 'lit', trackEnv, start: result.length + 1 });
        argStack.push(0);
        result += isArgument ? '{' : '\\{';
        continue;
      }
      if (ch === '}') {
        const popped = braceStack.length > 0 ? braceStack.pop() : { type: 'lit', trackEnv: false };
        if (argStack.length > 1) argStack.pop();
        if (popped.trackEnv) {
          const envName = result.slice(popped.start).trim().replace(/\*$/, '');
          if (envName === 'array') argStack[argStack.length - 1]++;
        }
        result += popped.type === 'arg' ? '}' : '\\}';
        continue;
      }
      if (ch === '[' && argStack[argStack.length - 1] > 0) {
        let j = i;
        while (j < text.length && text[j] !== ']') j++;
        result += text.slice(i, Math.min(j + 1, text.length));
        i = j;
        continue;
      }
      if (argStack[argStack.length - 1] > 0 && !/\s/.test(ch)) argStack[argStack.length - 1]--;
      result += ch;
    }
    return result;
  }
  function restoreEatenBracketBackslashes(text) {
    const pattern = new RegExp(
      `\\\\(left|right|big|Big|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr)([{}])`,
      'g'
    );
    return restoreEatenLiteralBraces(
      text.replace(pattern, '\\$1\\$2').replace(/,\s?;/g, ',\\;')
    );
  }

  // A \\\\[...\\\\] formula that stayed inside one element also loses its
  // delimiters: the element text is a bare multiline "[\\n...\\n]". Rebuild it
  // only when the body is multiline (prose brackets stay on one line) and
  // validates as a display formula.
  function rescueEatenBracketSingle(el, text) {
    const trimmed = text.trim();
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return false;
    const rawBody = trimmed.slice(1, -1);
    if (!rawBody.includes('\n')) return false;
    const body = rawBody.trim();
    if (!isLikelyMathFragment(body)) return false;
    if (body.length > MAX_SPLIT_MATH_LENGTH) return false;
    const repairedText = `\\[ ${restoreEatenBracketBackslashes(body)} \\]`;
    if (!isSafeMixedTextMath(repairedText, { allowUndefinedCommands: true })) return false;
    return finalizeSplitMathRescue([el], [], repairedText, { text: repairedText, reason: 'eaten-brackets' });
  }

  const RENDERED_INLINE_PREFIX_SELECTOR =
    '.katex, .elm-math-rescued-code, .elm-math-rescued-text, .elm-math-local-chain, .elm-math-native-brace-repair';

  function findFirstUnescapedSplitOpener(str) {
    for (let i = 0; i < str.length; i++) {
      if ((str[i] === '$' || str.startsWith('\\[', i) || str.startsWith('\\(', i)) && !isEscapedAt(str, i)) {
        return i;
      }
    }
    return -1;
  }

  function extractRenderedSplitPrefix(headEl, combinedText, setextRepair) {
    if (setextRepair || !headEl || headEl.nodeType !== Node.ELEMENT_NODE) return null;
    if (!headEl.querySelector?.(RENDERED_INLINE_PREFIX_SELECTOR)) return null;
    const hostClone = headEl.cloneNode(true);
    const exclude = new Set();
    hostClone.querySelectorAll(RENDERED_EXCLUDE_SELECTOR).forEach((el) => exclude.add(el));
    const walker = document.createTreeWalker(hostClone, NodeFilter.SHOW_TEXT);
    let targetNode = null;
    let targetIdx = -1;
    let sawRenderedBefore = false;
    let node;
    while ((node = walker.nextNode())) {
      let anc = node.parentElement;
      let insideExcluded = false;
      while (anc && anc !== hostClone) {
        if (exclude.has(anc)) {
          if (anc.matches(RENDERED_INLINE_PREFIX_SELECTOR)) sawRenderedBefore = true;
          insideExcluded = true;
          break;
        }
        anc = anc.parentElement;
      }
      if (insideExcluded) continue;
      const idx = findFirstUnescapedSplitOpener(node.nodeValue || '');
      if (idx !== -1) {
        targetNode = node;
        targetIdx = idx;
        break;
      }
    }
    if (!targetNode || !sawRenderedBefore) return null;
    const combinedOpener = findFirstUnescapedSplitOpener(combinedText);
    if (combinedOpener === -1) return null;
    const cutRange = document.createRange();
    cutRange.setStart(targetNode, targetIdx);
    cutRange.setEndAfter(hostClone.lastChild || targetNode);
    cutRange.deleteContents();
    const frag = document.createDocumentFragment();
    while (hostClone.firstChild) frag.appendChild(hostClone.firstChild);
    return { prefixFrag: frag, renderText: combinedText.slice(combinedOpener) };
  }

  function finalizeSplitMathRescue(group, separatorMarkers, combinedText, setextRepair) {
    const prevSibling = group[0].previousElementSibling;
    if (
      prevSibling &&
      prevSibling.classList.contains('elm-math-rescued-block') &&
      prevSibling.dataset.rawText === combinedText
    ) {
      markRescuedLayoutHosts(group[0]);
      group.forEach(hideSplitOriginal);
      separatorMarkers.forEach(hideSplitOriginal);
      return true;
    }

    const extractedPrefix = extractRenderedSplitPrefix(group[0], combinedText, setextRepair);
    const textToRender = extractedPrefix ? extractedPrefix.renderText : combinedText;
    const mathBlock = document.createElement('div');
    mathBlock.className = 'elm-math-rescued-block';
    mathBlock.dataset.rawText = combinedText;
    if (setextRepair) mathBlock.dataset.repairReason = setextRepair.reason;
    mathBlock.style.margin = '1em 0';
    const mathHost = extractedPrefix ? document.createElement('span') : mathBlock;
    mathHost.textContent = textToRender;

    try {
      renderMathInto(mathHost);
      if (!hasAcceptableMathResult(mathHost)) {
        throw new Error('split display math did not render cleanly');
      }
      if (extractedPrefix) {
        mathBlock.appendChild(extractedPrefix.prefixFrag);
        mathBlock.appendChild(mathHost);
      }

      if (prevSibling && prevSibling.classList.contains('elm-math-rescued-block')) {
        prevSibling.remove();
      }
      group.forEach(hideSplitOriginal);
      separatorMarkers.forEach(hideSplitOriginal);
      group[0].parentNode.insertBefore(mathBlock, group[0]);
      markRescuedLayoutHosts(mathBlock);
      return true;
    } catch (error) {
      warn('failed to render split display math:', error);
      return false;
    }
  }

  function stripCommentNodes(root) {
    if (!root || typeof document === 'undefined') return;
    const showComment = (typeof NodeFilter !== 'undefined' && NodeFilter.SHOW_COMMENT) || 128;
    const walker = document.createTreeWalker(root, showComment);
    const comments = [];
    let c;
    while ((c = walker.nextNode())) comments.push(c);
    for (let i = 0; i < comments.length; i++) comments[i].remove();
  }

  function cleanMathClone(clone) {
    if (clone.querySelector('br')) {
      clone.querySelectorAll('br').forEach((br) => br.replaceWith(document.createTextNode('\n')));
    }
    stripCommentNodes(clone);
    clone.normalize();

    collectTextNodes(clone).forEach((textNode) => {
      textNode.textContent = normalizeMathDelimiterWhitespace(textNode.textContent || '');
    });
    clone.normalize();
    return clone;
  }

  function hasBlockingKatexError(root) {
    const errors = root.querySelectorAll('.katex-error');
    for (let i = 0; i < errors.length; i++) {
      if (!isBenignKatexError(errors[i])) return true;
    }
    return false;
  }

  function hasAcceptableMathResult(root) {
    if (hasBlockingKatexError(root)) return false;
    const annotations = root.querySelectorAll('.katex-mathml annotation');
    for (let i = 0; i < annotations.length; i++) {
      if (!(annotations[i].textContent || '').trim()) return false;
    }
    return Boolean(root.querySelector('.katex')) || root.querySelectorAll('.katex-error').length > 0;
  }

  function hasAcceptableSingleMathResult(root) {
    if (hasBlockingKatexError(root)) return false;
    const katexCount = root.querySelectorAll('.katex').length;
    const errorCount = root.querySelectorAll('.katex-error').length;
    return katexCount === 1 || (katexCount === 0 && errorCount === 1);
  }

  function restoreSingleLineElement(el, hiddenOriginal, wrapper) {
    while (hiddenOriginal.firstChild) {
      el.insertBefore(hiddenOriginal.firstChild, hiddenOriginal);
    }
    hiddenOriginal.remove();
    if (wrapper) wrapper.remove();
    if ('elmMathOriginalDisplay' in el.dataset) {
      el.style.display = el.dataset.elmMathOriginalDisplay;
      delete el.dataset.elmMathOriginalDisplay;
    }
  }

  function hideSplitOriginal(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.parentNode) return;
      const span = document.createElement('span');
      span.className = 'elm-math-split-original';
      span.dataset.elmMathWrappedText = '1';
      node.parentNode.replaceChild(span, node);
      span.appendChild(node);
      span.style.display = 'none';
      return;
    }
    if (!node.classList.contains('elm-math-split-original')) {
      node.dataset.elmMathOriginalDisplay = node.style.display;
      node.classList.add('elm-math-split-original');
    }
    node.style.display = 'none';
  }

  function restoreSplitOriginal(el) {
    if (el.dataset.elmMathWrappedText) {
      const parent = el.parentNode;
      if (parent) {
        while (el.firstChild) parent.insertBefore(el.firstChild, el);
      }
      el.remove();
      return;
    }
    el.style.display = el.dataset.elmMathOriginalDisplay || '';
    delete el.dataset.elmMathOriginalDisplay;
    el.classList.remove('elm-math-split-original');
  }

  function markRescuedLayoutHosts(node) {
    let host = node.parentElement;
    for (let depth = 0; host && depth < 5; depth++) {
      if (
        depth === 0 ||
        host.matches(CONTAINER_SELECTOR)
      ) {
        host.classList.add('elm-math-rescued-container');
      }
      host = host.parentElement;
    }
  }

  let restoreToken = 0;

  // Invalidates pending rAF scroll restores (rapid toggle clicks, streaming
  // mutations). restoreAllRescuedMath guards its async scroll rAF with this
  // token; toggle-initiated scroll chains check it via content.js local token.
  function cancelPendingRestores() {
    ++restoreToken;
  }

  // Scroll-position preservation across toggle off/on. Repaired formulas take
  // different space than raw text, so absolute scrollTop values are meaningless
  // after a transition; instead we pin the viewport to a stable content
  // element. TARGET_ELEMENTS are only hidden/revealed by the toggle (never
  // removed), so the anchor's element identity survives both directions.
  const SCROLL_ANCHOR_SKIP_SELECTOR =
    '#elm-math-fixer-toggle, #elm-math-fixer-prompt-button, #elm-math-fixer-prompt-panel, #elm-math-fixer-dev-panel, #elm-math-fixer-workspace, .elm-mf-nav-curtain';
  // A scroller within this distance of its maximum counts as pinned to the
  // bottom (chat follow mode). Restores re-pin instead of anchor-correcting.
  const BOTTOM_PIN_TOLERANCE_PX = 40;
  // Pinned mode additionally requires a meaningful scroll range: barely
  // scrollable content (max within tolerance even at the top) must not count
  // as bottom-following, or enabling repairs would yank a top-anchored reader
  // to the grown maximum. Such scrollers use the anchor-delta path (≈0 move).
  const MIN_PINNABLE_RANGE_PX = 120;
  // Symmetric top pin: a reader at/near the very top stays there. Anchoring to
  // a viewport-center element instead would scroll them down whenever content
  // between the top and that element grows — the exact short-content yank.
  const TOP_PIN_TOLERANCE_PX = 40;

  function isPotentialScrollableElement(el) {
    const style = getComputedStyle(el);
    return ['auto', 'scroll', 'overlay'].includes(style.overflowY);
  }

  function collectPotentialScrollers(fromElement) {
    const scrollers = [];
    let node = fromElement;
    while (node && node !== document.body) {
      if (node.nodeType === Node.ELEMENT_NODE && isPotentialScrollableElement(node)) {
        scrollers.unshift(node);
      }
      node = node.parentElement;
    }
    const scrollingElement = document.scrollingElement;
    if (scrollingElement) scrollers.unshift(scrollingElement);
    return scrollers;
  }

  const ANCHOR_MATH_STRIP_SELECTOR =
    '.katex, .katex-display, .elm-math-hidden-original, .elm-math-full-original, .elm-math-split-original, .elm-math-rescued-code-rendered, .elm-math-local-rendered';

  const INLINE_RAW_MATH_RE = new RegExp(MATH_SEGMENT_PATTERN_SOURCE, 'g');

  function extractAnchorProseText(el) {
    return getTextExcluding(el, ANCHOR_MATH_STRIP_SELECTOR, { fallbackOnError: '' })
      .replace(INLINE_RAW_MATH_RE, '')
      .replace(/\s+/g, '');
  }

  function findProseStartRange(containerEl, proseTarget) {
    if (!containerEl || !proseTarget || proseTarget.length < 6) return null;
    try {
      const doc = containerEl.ownerDocument;
      if (!doc?.createRange) return null;
      const chars = [];
      const positions = [];
      const visit = (node) => {
        if (!node) return;
        if (node.nodeType === 3) {
          const text = node.nodeValue || '';
          if (!text) return;
          const masked = [];
          INLINE_RAW_MATH_RE.lastIndex = 0;
          let m;
          while ((m = INLINE_RAW_MATH_RE.exec(text)) !== null) {
            masked.push([m.index, m.index + m[0].length]);
          }
          let maskIdx = 0;
          for (let i = 0; i < text.length; i++) {
            while (maskIdx < masked.length && i >= masked[maskIdx][1]) maskIdx++;
            if (maskIdx < masked.length && i >= masked[maskIdx][0]) continue;
            if (/\s/.test(text[i])) continue;
            chars.push(text[i]);
            positions.push({ node, offset: i });
          }
          return;
        }
        if (node.nodeType !== 1) return;
        if (node.matches?.(ANCHOR_MATH_STRIP_SELECTOR)) return;
        for (let child = node.firstChild; child; child = child.nextSibling) visit(child);
      };
      visit(containerEl);
      const compact = chars.join('');
      if (!compact) return null;
      let idx = compact.indexOf(proseTarget.slice(0, Math.min(12, proseTarget.length)));
      if (idx === -1) idx = compact.indexOf(proseTarget.slice(0, Math.min(6, proseTarget.length)));
      if (idx <= 0 || idx >= positions.length) return null;
      const hit = positions[idx];
      const range = doc.createRange();
      range.setStart(hit.node, hit.offset);
      range.setEnd(hit.node, Math.min((hit.node.nodeValue || '').length, hit.offset + 1));
      return range;
    } catch {
      return null;
    }
  }

  function getVisibleContainerAnchors(root) {
    if (!root?.querySelectorAll) return [];
    return Array.from(root.querySelectorAll(TARGET_ELEMENTS)).filter(
      (el) =>
        el.isConnected &&
        !el.closest('.elm-math-full-original, .elm-math-hidden-original, .elm-math-split-original') &&
        el.getBoundingClientRect().height > 0
    );
  }

  function getScrollerViewportTop(el) {
    return el === document.scrollingElement ? 0 : el.getBoundingClientRect().top;
  }

  function captureScrollAnchor() {
    const centerX = window.innerWidth / 2;
    const centerY = window.innerHeight / 2;
    const candidates = [
      [centerX, centerY],
      [centerX, centerY - 40],
      [centerX, centerY + 40],
      [centerX, centerY - Math.min(200, centerY * 0.5)],
      [centerX, centerY + Math.min(200, centerY * 0.5)]
    ];
    let anchor = null;
    for (const [x, y] of candidates) {
      const stack = document.elementsFromPoint(x, y);
      for (const hit of stack) {
        if (hit.nodeType !== Node.ELEMENT_NODE) continue;
        if (hit.closest(SCROLL_ANCHOR_SKIP_SELECTOR)) continue;
        const block = hit.closest('.elm-math-rescued-block');
        const base = block ? (block.previousElementSibling || block.nextElementSibling) : hit;
        if (!base) continue;
        let cand = null;
        if (base.matches?.(TARGET_ELEMENTS) && base.getBoundingClientRect().height > 0) {
          cand = base;
        } else {
          cand = base.closest(TARGET_ELEMENTS);
          if (cand && cand.getBoundingClientRect().height === 0) cand = null;
        }
        if (!cand || cand.getBoundingClientRect().height === 0) {
          let sib = base.nextElementSibling;
          for (let k = 0; k < 3 && sib; k++, sib = sib.nextElementSibling) {
            if (sib.matches(TARGET_ELEMENTS) && sib.getBoundingClientRect().height > 0) { cand = sib; break; }
          }
          if (!cand || cand.getBoundingClientRect().height === 0) continue;
        }
        if (cand.closest(SCROLL_ANCHOR_SKIP_SELECTOR) || cand.closest('.elm-math-split-original')) continue;
        anchor = cand;
        break;
      }
      if (anchor) break;
    }
    if (!anchor) {
      const cx = centerX, cy = centerY;
      let best = null, bestDist = Infinity;
      document.querySelectorAll(TARGET_ELEMENTS).forEach((el) => {
        if (!el.isConnected) return;
        if (el.closest(SCROLL_ANCHOR_SKIP_SELECTOR) || el.closest('.elm-math-split-original')) return;
        const r = el.getBoundingClientRect();
        if (r.height === 0 || r.bottom < 0 || r.top > window.innerHeight) return;
        const dist = Math.abs((r.top + r.bottom) / 2 - cy) + Math.abs((r.left + r.right) / 2 - cx) * 0.3;
        if (dist < bestDist) { bestDist = dist; best = el; }
      });
      anchor = best;
    }
    if (!anchor || !anchor.isConnected) return null;

    // Pinning to the growing tail races with streaming appends: when the anchor
    // is the last visible block of its parent, prefer the previous stable
    // sibling. Static content is unaffected (second-last vs last is equivalent).
    const anchorParent = anchor.parentElement;
    if (anchorParent) {
      const visibleSiblings = Array.from(anchorParent.children).filter(
        (sib) => sib.matches?.(TARGET_ELEMENTS) &&
          !sib.closest('.elm-math-split-original') &&
          sib.getBoundingClientRect().height > 0
      );
      if (visibleSiblings.length > 1 && visibleSiblings[visibleSiblings.length - 1] === anchor) {
        anchor = visibleSiblings[visibleSiblings.length - 2];
      }
    }

    const anchorRect = anchor.getBoundingClientRect();
    const scrollers = collectPotentialScrollers(anchor)
      .map((el) => {
        const scrollerTop = getScrollerViewportTop(el);
        const max = el.scrollHeight - el.clientHeight;
        return {
          el,
          anchorOffset: anchorRect.top - scrollerTop,
          scrollTop: el.scrollTop,
          pinnedToBottom: max > MIN_PINNABLE_RANGE_PX && max - el.scrollTop <= BOTTOM_PIN_TOLERANCE_PX,
          pinnedToTop: el.scrollTop <= TOP_PIN_TOLERANCE_PX
        };
      });
    const anchorContainer = anchor.closest?.(CONTAINER_SELECTOR) || null;
    const anchorText = (anchor.textContent || '').replace(/\s+/g, '').slice(0, 32);
    const anchorProse = extractAnchorProseText(anchor).slice(0, 64);
    let anchorIndex = -1;
    let anchorCount = 0;
    if (anchorContainer) {
      const fullDoc = anchorContainer.querySelector?.(':scope > .elm-math-full-doc');
      const activeRoot = fullDoc && fullDoc.contains(anchor) ? fullDoc : anchorContainer;
      const blocks = getVisibleContainerAnchors(activeRoot);
      anchorIndex = blocks.indexOf(anchor);
      anchorCount = blocks.length;
    }
    return { anchor, scrollers, anchorContainer, anchorText, anchorProse, anchorIndex, anchorCount };
  }

  function restoreScrollAnchor(saved) {
    if (!saved || !saved.anchor) return;
    let anchor = saved.anchor;
    let useSubProseRect = false;
    if (!anchor.isConnected || (anchor.getBoundingClientRect().height === 0)) {
      let found = null;
      const fullHolder = anchor.closest?.('.elm-math-full-original') || null;
      if (saved.anchorContainer?.isConnected) {
        const fullDoc = saved.anchorContainer.querySelector?.(':scope > .elm-math-full-doc');
        const searchRoot = (fullDoc && fullDoc.getBoundingClientRect().height > 0)
          ? fullDoc
          : saved.anchorContainer;
        const candidates = getVisibleContainerAnchors(searchRoot);
        if (candidates.length > 0) {
          const pickClosestMatch = (matches) => {
            if (matches.length === 0) return null;
            if (matches.length === 1) return matches[0].el;
            const targetRatio = saved.anchorCount > 1 && saved.anchorIndex >= 0
              ? saved.anchorIndex / (saved.anchorCount - 1)
              : 0;
            let best = matches[0].el;
            let bestDist = Infinity;
            matches.forEach(({ el, idx }) => {
              const candRatio = candidates.length > 1 ? idx / (candidates.length - 1) : 0;
              const dist = Math.abs(candRatio - targetRatio);
              if (dist < bestDist) {
                bestDist = dist;
                best = el;
              }
            });
            return best;
          };
          const candProseList = (saved.anchorProse && saved.anchorProse.length >= 6)
            ? candidates.map((el) => extractAnchorProseText(el))
            : null;
          if (candProseList) {
            const startMatches = [];
            const innerMatches = [];
            candProseList.forEach((candProse, idx) => {
              if (candProse.length < 6) return;
              if (candProse.startsWith(saved.anchorProse) || saved.anchorProse.startsWith(candProse)) {
                startMatches.push({ el: candidates[idx], idx });
              } else if (candProse.includes(saved.anchorProse) || saved.anchorProse.includes(candProse)) {
                innerMatches.push({ el: candidates[idx], idx });
              }
            });
            found = pickClosestMatch(startMatches);
            if (!found && innerMatches.length > 0) {
              found = pickClosestMatch(innerMatches);
              if (found) useSubProseRect = true;
            }
            if (!found) {
              // Fall back to prefix matching so a paragraph split across
              // a broken `$` or display equation stays pinned to its first
              // fragment instead of drifting to a lower split piece.
              const commonPrefixLen = (a, b) => {
                const limit = Math.min(a.length, b.length);
                let k = 0;
                while (k < limit && a.charCodeAt(k) === b.charCodeAt(k)) k++;
                return k;
              };
              let bestPrefixLen = 5;
              let prefixMatches = [];
              candProseList.forEach((candProse, idx) => {
                const len = commonPrefixLen(candProse, saved.anchorProse);
                if (len > bestPrefixLen) {
                  bestPrefixLen = len;
                  prefixMatches = [{ el: candidates[idx], idx }];
                } else if (len === bestPrefixLen && bestPrefixLen >= 6) {
                  prefixMatches.push({ el: candidates[idx], idx });
                }
              });
              if (prefixMatches.length === 0 && saved.anchorProse.length >= 8) {
                const prefix = saved.anchorProse.slice(0, Math.min(14, saved.anchorProse.length));
                candProseList.forEach((candProse, idx) => {
                  if (candProse.includes(prefix)) prefixMatches.push({ el: candidates[idx], idx });
                });
                if (prefixMatches.length > 0) useSubProseRect = true;
              }
              found = pickClosestMatch(prefixMatches);
            }
          }
          if (!found && saved.anchorText && saved.anchorText.length >= 6) {
            found = candidates.find((el) => (el.textContent || '').replace(/\s+/g, '').includes(saved.anchorText)) || null;
          }
          if (!found && saved.anchorIndex >= 0 && saved.anchorCount > 0) {
            const ratio = saved.anchorCount > 1 ? saved.anchorIndex / (saved.anchorCount - 1) : 0;
            const mapped = Math.min(candidates.length - 1, Math.max(0, Math.round(ratio * (candidates.length - 1))));
            found = candidates[mapped] || null;
          }
          if (!found) found = candidates[0] || null;
        }
      }
      if (!found && fullHolder && fullHolder.nextElementSibling?.getBoundingClientRect().height > 0) {
        const next = fullHolder.nextElementSibling;
        if (next.matches?.(TARGET_ELEMENTS)) found = next;
        else found = getVisibleContainerAnchors(next)[0] || next;
      }
      if (!found) {
        let cursor = anchor.isConnected ? anchor : (anchor.previousElementSibling || anchor.parentElement);
        for (let step = 0; step < 24 && cursor; step++) {
          const inHiddenOriginal = Boolean(cursor.closest?.('.elm-math-full-original, .elm-math-hidden-original, .elm-math-split-original'));
          if (cursor !== anchor && cursor.isConnected && !inHiddenOriginal &&
              cursor.getBoundingClientRect().height > 0) {
            if (cursor.matches(TARGET_ELEMENTS)) {
              found = cursor;
              break;
            }
            const cursorAnchors = getVisibleContainerAnchors(cursor);
            if (cursorAnchors.length > 0) {
              found = cursorAnchors[0];
              break;
            }
          }
          cursor = cursor.nextElementSibling || (cursor.parentElement && cursor.parentElement.closest(TARGET_ELEMENTS));
        }
      }
      if (found) anchor = found;
      else return;
    }
    if (!anchor.isConnected) return;

    let cachedProseRange;
    const getAnchorTop = () => {
      if (useSubProseRect) {
        if (cachedProseRange === undefined) {
          cachedProseRange = findProseStartRange(anchor, saved.anchorProse);
        }
        if (cachedProseRange) {
          const rect = cachedProseRange.getBoundingClientRect();
          if (rect && rect.height > 0) return rect.top;
        }
      }
      return anchor.getBoundingClientRect().top;
    };

    for (const savedEntry of saved.scrollers) {
      const el = savedEntry.el;
      if (!el.isConnected) continue;
      if (savedEntry.pinnedToTop) {
        // Nothing above the viewport can have meaningfully shifted (at most a
        // tolerance worth of content sits above); keep the top stable instead
        // of chasing a center anchor that growth below has pushed down.
        const max = el.scrollHeight - el.clientHeight;
        const target = Math.max(0, Math.min(savedEntry.scrollTop, max));
        if (Math.abs(el.scrollTop - target) >= 1) el.scrollTop = target;
        continue;
      }
      if (savedEntry.pinnedToBottom) {
        const max = el.scrollHeight - el.clientHeight;
        const target = Math.max(0, max);
        if (Math.abs(el.scrollTop - target) >= 1) el.scrollTop = target;
        continue;
      }
      // Re-find fresh anchor position for this scroller (anchor may have moved)
      const anchorTop = getAnchorTop();
      const scrollerTop = getScrollerViewportTop(el);
      const currentOffset = anchorTop - scrollerTop;
      const delta = currentOffset - savedEntry.anchorOffset;
      if (Math.abs(delta) < 1) continue;
      const max = el.scrollHeight - el.clientHeight;
      // Adjust from the CURRENT scrollTop: the browser may have auto-clamped
      // or native-anchor-adjusted scrollTop between capture and now (a shrink
      // below the old scrollTop clamps immediately, before our rAF runs).
      // Using the stale saved scrollTop here would double-count that
      // adjustment and overshoot into the clamp.
      el.scrollTop = Math.max(0, Math.min(el.scrollTop + delta, max));
    }
  }

  function restoreCrossingEntries(el, entries) {
    if (!Array.isArray(entries)) return;
    for (let i = entries.length - 1; i >= 0; i--) {
      const { shell, lead, trail, firstInner, lastInner } = entries[i];
      const startRef = (lead && lead.isConnected && lead.parentNode) ? lead : (firstInner && firstInner.isConnected && firstInner.parentNode ? firstInner : null);
      if (!startRef) continue;
      const parent = startRef.parentNode;
      if (!el.contains(parent)) continue;
      const stopNode = (trail && trail.parentNode === parent)
        ? trail
        : ((lastInner && lastInner.parentNode === parent) ? lastInner.nextSibling : null);
      parent.insertBefore(shell, startRef);
      let cursor = lead === startRef ? lead.nextSibling : startRef;
      if (lead === startRef) lead.remove();
      while (cursor && cursor !== stopNode) {
        const next = cursor.nextSibling;
        shell.appendChild(cursor);
        cursor = next;
      }
      if (trail && trail.parentNode === parent) trail.remove();
    }
  }

  const ALL_REPAIR_SELECTOR = [
    '.elm-math-local-chain',
    '.elm-math-native-brace-repair',
    '.elm-math-hidden-original',
    '.elm-math-code-unescaped',
    '.elm-math-rescued-code',
    '.elm-math-rescued-text',
    '.elm-math-boundary-space',
    '.elm-math-crossing-normalized',
    '.elm-math-rescued-block',
    '.elm-math-split-original',
    '.elm-math-rescued-container'
  ].join(', ');

  function cleanupRescuedContainerClass(root) {
    if (!root || root === document) return;
    root.classList.remove('elm-math-rescued-container');
    let ancestor = root.parentElement;
    for (let depth = 0; depth < 4 && ancestor && ancestor !== document.body && ancestor !== document.documentElement; depth++) {
      if (ancestor.classList.contains('elm-math-rescued-container') && !ancestor.querySelector('.elm-math-rescued-block')) {
        ancestor.classList.remove('elm-math-rescued-container');
      }
      ancestor = ancestor.parentElement;
    }
  }

  function restoreRescuedMathInRoot(root, checkElementInRoot) {
    const matched = root.querySelectorAll(ALL_REPAIR_SELECTOR);
    if (matched.length === 0) {
      cleanupRescuedContainerClass(root);
      return false;
    }

    const phase1Chain = [];
    const phase1Brace = [];
    const phase2Hidden = [];
    const phase3aCodeUnescaped = [];
    const phase3bHosts = [];
    const phase3cCrossing = [];
    const phase4Blocks = [];
    const phase4Splits = [];
    const phase5Containers = [];

    for (let i = 0; i < matched.length; i++) {
      const el = matched[i];
      const cl = el.classList;
      if (cl.contains('elm-math-local-chain')) phase1Chain.push(el);
      if (cl.contains('elm-math-native-brace-repair')) phase1Brace.push(el);
      if (cl.contains('elm-math-hidden-original')) phase2Hidden.push(el);
      if (cl.contains('elm-math-code-unescaped')) phase3aCodeUnescaped.push(el);
      if (
        cl.contains('elm-math-rescued-code') ||
        cl.contains('elm-math-rescued-text') ||
        cl.contains('elm-math-boundary-space')
      ) {
        phase3bHosts.push(el);
      }
      if (cl.contains('elm-math-crossing-normalized')) phase3cCrossing.push(el);
      if (cl.contains('elm-math-rescued-block')) phase4Blocks.push(el);
      if (cl.contains('elm-math-split-original')) phase4Splits.push(el);
      if (cl.contains('elm-math-rescued-container')) phase5Containers.push(el);
    }

    const boundaryParents = new Set();
    // Phase 1: local chain + native brace repair (defer normalize until after Phase 3c)
    for (let i = 0; i < phase1Chain.length; i++) restoreLocalMathChain(phase1Chain[i], boundaryParents);
    for (let i = 0; i < phase1Brace.length; i++) restoreNativeBraceRepair(phase1Brace[i]);
    // Phase 2: hidden original unwrap
    for (let i = 0; i < phase2Hidden.length; i++) {
      const hiddenOriginal = phase2Hidden[i];
      const el = hiddenOriginal.parentElement;
      if (!el || (checkElementInRoot && !root.contains(el))) continue;
      const wrapper = el.querySelector(':scope > .elm-math-rescued-wrapper');
      restoreSingleLineElement(el, hiddenOriginal, wrapper);
    }
    // Phase 3a: unescaped code
    for (let i = 0; i < phase3aCodeUnescaped.length; i++) {
      const el = phase3aCodeUnescaped[i];
      if ('elmMathOriginalText' in el.dataset) {
        el.textContent = el.dataset.elmMathOriginalText;
        delete el.dataset.elmMathOriginalText;
      }
      delete el.dataset.elmMathRepairedText;
      el.classList.remove('elm-math-code-unescaped');
    }
    // Phase 3b: rescued code + rescued text + boundary space
    for (let i = 0; i < phase3bHosts.length; i++) {
      const host = phase3bHosts[i];
      if (!host.isConnected) continue;
      if (host.classList.contains('elm-math-rescued-code')) {
        const original = host.querySelector(':scope > code.elm-math-code-original');
        if (original) {
          original.style.display = original.dataset.elmMathOriginalDisplay || '';
          delete original.dataset.elmMathOriginalDisplay;
          original.classList.remove('elm-math-code-original');
          host.replaceWith(original);
          continue;
        }
        const fallback = document.createElement('code');
        fallback.textContent = host.dataset.rawText || '';
        host.replaceWith(fallback);
      } else if (host.classList.contains('elm-math-rescued-text')) {
        const savedFrag = rescuedEmphasisOriginals.get(host);
        if (savedFrag) {
          host.replaceWith(savedFrag);
          rescuedEmphasisOriginals.delete(host);
        } else {
          host.replaceWith(document.createTextNode(host.dataset.rawText || ''));
        }
      } else {
        const parent = host.parentNode;
        host.replaceWith(document.createTextNode(host.dataset.originalWhitespace || ' '));
        if (root === document && parent) boundaryParents.add(parent);
      }
    }
    // Phase 3c: crossing emphasis normalization (after 3b restores child spans/spaces)
    for (let i = 0; i < phase3cCrossing.length; i++) {
      const el = phase3cCrossing[i];
      restoreCrossingEntries(el, crossingEmphasisOriginals.get(el));
      crossingEmphasisOriginals.delete(el);
      el.classList.remove('elm-math-crossing-normalized');
    }
    // Phase 3d: boundary whitespace + deferred local-chain normalization
    boundaryParents.forEach((parent) => {
      if (parent.isConnected) parent.normalize();
    });
    // Phase 4: rescued block + split original
    for (let i = 0; i < phase4Blocks.length; i++) phase4Blocks[i].remove();
    for (let i = 0; i < phase4Splits.length; i++) restoreSplitOriginal(phase4Splits[i]);
    // Phase 5: container class
    for (let i = 0; i < phase5Containers.length; i++) {
      phase5Containers[i].classList.remove('elm-math-rescued-container');
    }
    cleanupRescuedContainerClass(root);
    return true;
  }

  // Scoped variant of restoreAllRescuedMath for one container (no scroll
  // handling, synchronous). Used by the full/raw-anchored pipeline to rebuild
  // from a clean DOM base before raw-anchored replacement.
  function restoreContainerRescuedMath(container) {
    if (!container?.isConnected && container !== document) return;
    const root = container === document ? document : container;
    const didWork = restoreRescuedMathInRoot(root, true);
    if (didWork && root !== document) root.normalize?.();
  }

  function restoreAllRescuedMath(options = {}) {
    const token = ++restoreToken;
    const savedScroll = options.savedScroll || (options.preserveScroll ? captureScrollAnchor() : null);

    // Run all 4 restore phases synchronously to avoid intermediate paints;
    // a single rAF after all phases restores the viewport once.
    restoreRescuedMathInRoot(document, false);
    if (savedScroll) {
      requestAnimationFrame(() => {
        if (token !== restoreToken) return;
        restoreScrollAnchor(savedScroll);
        options.onComplete?.();
      });
    } else {
      options.onComplete?.();
    }
    // Returned for the toggle's settled second-pass verification (same saved
    // anchor re-applied after fonts/settle scans finish). Ignored by callers
    // that do not need it.
    return savedScroll;
  }

  function getAffectedMathElements(container, children, affectedRoots) {
    if (affectedRoots === null || affectedRoots === undefined) return null;
    const directIndexes = new Set();
    const connectedElements = affectedRoots
      .map((root) => root?.nodeType === Node.ELEMENT_NODE ? root : root?.parentElement)
      .filter((element) => element?.isConnected);
    const specificElements = connectedElements.filter(
      (element) => element !== container && container.contains(element)
    );
    const rootsToInspect = specificElements.length > 0 ? specificElements : connectedElements;

    for (const element of rootsToInspect) {
      if (element === container || element.contains?.(container)) return null;

      children.forEach((child, index) => {
        if (child === element || child.contains(element) || element.contains?.(child)) {
          directIndexes.add(index);
        }
      });
    }

    const affected = new Set();
    directIndexes.forEach((index) => {
      const start = Math.max(0, index - MAX_SPLIT_MATH_NODES);
      const end = Math.min(children.length - 1, index + MAX_SPLIT_MATH_NODES);
      for (let nearbyIndex = start; nearbyIndex <= end; nearbyIndex++) {
        affected.add(children[nearbyIndex]);
      }
    });
    return affected;
  }

  function getScanChildren(allChildren, affectedElements) {
    if (!affectedElements) return allChildren;
    const affectedIndexes = [];
    allChildren.forEach((child, index) => {
      if (affectedElements.has(child)) affectedIndexes.push(index);
    });
    if (affectedIndexes.length === 0) return allChildren;
    const included = new Set();
    affectedIndexes.forEach((index) => {
      const start = Math.max(0, index - MAX_SPLIT_MATH_NODES);
      const end = Math.min(allChildren.length - 1, index + MAX_SPLIT_MATH_NODES);
      for (let i = start; i <= end; i++) included.add(i);
    });
    return Array.from(included).sort((a, b) => a - b).map((i) => allChildren[i]);
  }

  function wrapWithHiddenOriginal(el, mathWrapper, throwOnFail = false, errorLabel = 'failed to render math:') {
    try {
      renderMathInto(mathWrapper);
      if (!hasAcceptableMathResult(mathWrapper)) {
        if (throwOnFail) throw new Error('inline math did not render cleanly');
        return false;
      }

      const newHiddenOriginal = document.createElement('span');
      newHiddenOriginal.className = 'elm-math-hidden-original';
      newHiddenOriginal.style.display = 'none';
      el.dataset.elmMathOriginalDisplay = el.style.display;
      while (el.firstChild) newHiddenOriginal.appendChild(el.firstChild);
      el.appendChild(newHiddenOriginal);
      el.appendChild(mathWrapper);
      el.style.display = '';
      return true;
    } catch (error) {
      warn(errorLabel, error);
      return false;
    }
  }

  function finalizeInlineMath(el) {
    const freshClone = cleanMathClone(getMathAwareClone(el));
    if ((freshClone.textContent || '').includes('\n')) {
      collectTextNodes(freshClone).forEach((node) => {
        node.textContent = flattenSplitInlineMath(node.textContent || '');
      });
    }
    const freshText = freshClone.textContent || '';
    const mathWrapper = document.createElement('span');
    mathWrapper.className = 'elm-math-rescued-wrapper';
    mathWrapper.dataset.rawText = freshText;
    while (freshClone.firstChild) mathWrapper.appendChild(freshClone.firstChild);

    return wrapWithHiddenOriginal(el, mathWrapper, true, 'failed to render inline math:');
  }

  function reDelimitEatenParenSpans(str, spans) {
    let repaired = '';
    let cursor = 0;
    let adopted = 0;
    for (const [open, close] of spans) {
      const body = str.slice(open + 1, close);
      const isInlineBody =
        body.length >= 1 &&
        body.length <= 200 &&
        !/[\u3000-\u303f\uFF00-\uFFEF\u4E00-\u9FFF]/.test(body) &&
        /\\[^\\]|[\^_][0-9A-Za-z(]/.test(body);
      if (!isInlineBody) continue;
      repaired += str.slice(cursor, open) + `\\(${restoreEatenBracketBackslashes(body)}\\)`;
      cursor = close + 1;
      adopted++;
    }
    if (adopted === 0) return { text: str, adopted: 0 };
    repaired += str.slice(cursor);
    return { text: repaired, adopted };
  }

  // Markdown backslash-escapes also eat \\\\( and \\\\) before inline math
  // delimiters, leaving bare balanced parens around pure-TeX formulas inside
  // prose. Re-delimit only paren pairs whose bodies look like inline math
  // (balanced at paragraph level, same-node spans, TeX markers, no CJK) and
  // gate the whole paragraph on KaTeX validation like every other repair.
  function rescueEatenInlineMath(el, text) {
    if (!text.includes('(') || !text.includes(')') || text.includes('\n')) return false;
    if (text.length > MAX_SPLIT_MATH_LENGTH) return false;
    if (/\\[()]/.test(text)) return false;
    if (hasMath(text)) return false;

    const workClone = cleanMathClone(getMathAwareClone(el));
    const textNodes = collectTextNodes(
      workClone,
      (tNode) =>
        !tNode.parentElement?.closest(
          `code, pre, .katex, .elm-math-hidden-original, .elm-math-rescued-block, .elm-math-rescued-code, .elm-math-rescued-wrapper, ${FULL_EXCLUDE_SELECTOR}`
        )
    );

    const parenStack = [];
    const sameNodeSpans = new Map();
    for (let nodeIdx = 0; nodeIdx < textNodes.length; nodeIdx++) {
      const str = textNodes[nodeIdx].nodeValue || '';
      for (let i = 0; i < str.length; i++) {
        if (str[i] === '\\') {
          i++;
          continue;
        }
        if (str[i] === '(') {
          parenStack.push({ nodeIdx, offset: i });
        } else if (str[i] === ')') {
          if (parenStack.length === 0) return false;
          const open = parenStack.pop();
          if (parenStack.length === 0 && open.nodeIdx === nodeIdx) {
            if (!sameNodeSpans.has(nodeIdx)) sameNodeSpans.set(nodeIdx, []);
            sameNodeSpans.get(nodeIdx).push([open.offset, i]);
          }
        }
      }
    }
    if (parenStack.length > 0 || sameNodeSpans.size === 0) return false;

    let adopted = 0;
    sameNodeSpans.forEach((spans, nodeIdx) => {
      const node = textNodes[nodeIdx];
      const res = reDelimitEatenParenSpans(node.nodeValue || '', spans);
      if (res.adopted > 0) {
        node.nodeValue = res.text;
        adopted += res.adopted;
      }
    });
    if (adopted === 0) return false;

    const repaired = workClone.textContent || '';
    if (!isSafeMixedTextMath(repaired, { allowUndefinedCommands: true })) return false;

    const mathWrapper = document.createElement('span');
    mathWrapper.className = 'elm-math-rescued-wrapper';
    mathWrapper.dataset.rawText = text;
    mathWrapper.dataset.repairReason = 'eaten-inline-parens';
    while (workClone.firstChild) mathWrapper.appendChild(workClone.firstChild);

    return wrapWithHiddenOriginal(el, mathWrapper, false, 'failed to render eaten inline math:');
  }

  function unwrapListTarget(node) {
    if (
      node &&
      node.nodeType === Node.ELEMENT_NODE &&
      ['UL', 'OL'].includes(node.tagName) &&
      node.children.length === 1 &&
      node.firstElementChild?.tagName === 'LI'
    ) {
      return node.firstElementChild;
    }
    return node;
  }

  function processContainer(container, affectedRoots = null) {
    if (!container?.isConnected) return;
    getMathTextCache = new WeakMap();
    unescapeEscapedCodeMath(container);

    const allChildren = Array.from(container.querySelectorAll(TARGET_ELEMENTS));
    const affectedElements = getAffectedMathElements(container, allChildren, affectedRoots);
    if (affectedElements && affectedElements.size === 0) return;

    const children = getScanChildren(allChildren, affectedElements);
    const childIndexMap = new Map();
    for (let k = 0; k < children.length; k++) childIndexMap.set(children[k], k);

    log(
      'matched text elements:',
      affectedElements ? affectedElements.size : children.length,
      container
    );

    let i = 0;
    while (i < children.length) {
      const el = children[i];

      if (affectedElements && !affectedElements.has(el)) {
        i++;
        continue;
      }

      if (
        el.closest(`.elm-math-rescued-block, .elm-math-hidden-original, .elm-math-rescued-wrapper, ${FULL_EXCLUDE_SELECTOR}`) ||
        el.parentElement?.closest('.elm-math-split-original')
      ) {
        i++;
        continue;
      }

      if (el.closest('.elm-math-local-original')) {
        i++;
        continue;
      }

      const hasChildEls = el.firstElementChild !== null;
      const rawText = el.textContent || '';
      if (
        !hasChildEls &&
        !rawText.includes('$') &&
        !rawText.includes('\\') &&
        !rawText.includes('[') &&
        !(rawText.includes('(') && (rawText.includes('^') || rawText.includes('_')))
      ) {
        i++;
        continue;
      }

      const runNativeMathPass = (target) => {
        rescueMispairedNativeInlineMath(target);
        rescueNativePairedSetBraces(target);
        protectNativeMathBoundaryWhitespace(target);
        rescueMixedTextMath(target);
        getMathTextCache.delete(target);
      };

      if (hasChildEls && rescueCodeWrappedMath(el)) {
        getMathTextCache.delete(el);
      }

      if (hasChildEls && el.querySelector('.elm-math-local-chain')) {
        runNativeMathPass(el);
        i++;
        continue;
      }

      if (hasChildEls && hasNativeRenderedMath(el)) {
        runNativeMathPass(el);
        if (!hasMath(el.textContent || '')) {
          i++;
          continue;
        }
        const nativeCounts = countMathDelimiters(getMathAwareTextExcludingRendered(el));
        if (
          nativeCounts.delimiters % 2 === 0 &&
          nativeCounts.dollars % 2 === 0 &&
          nativeCounts.brackets % 2 === 0
        ) {
          i++;
          continue;
        }
      }

      const readUnrenderedText = (node, assumeMath = false) =>
        (node.querySelector?.(RENDERED_EXCLUDE_SELECTOR)
          ? getMathAwareTextExcludingRendered(node, assumeMath)
          : getMathAwareText(node, assumeMath));

      const readHiddenOrUnrendered = (target, assumeMath = false) => {
        const hidden = target.querySelector(':scope > .elm-math-hidden-original');
        return hidden
          ? getMathAwareText(hidden, assumeMath)
          : readUnrenderedText(target, assumeMath);
      };

      let hiddenOriginal = hasChildEls ? el.querySelector(':scope > .elm-math-hidden-original') : null;
      let wrapper = hasChildEls ? el.querySelector(':scope > .elm-math-rescued-wrapper') : null;
      let text = hiddenOriginal
        ? getMathAwareText(hiddenOriginal)
        : readUnrenderedText(el);

      if (hiddenOriginal && wrapper?.dataset?.repairReason === 'eaten-inline-parens') {
        if (wrapper.dataset.rawText === text) {
          i++;
          continue;
        }
        restoreSingleLineElement(el, hiddenOriginal, wrapper);
        hiddenOriginal = null;
        wrapper = null;
        getMathTextCache.delete(el);
        text = readUnrenderedText(el);
      }

      const { delimiters: delimiterCount, dollars: dollarCount, brackets: bracketCount } = countMathDelimiters(text);

      if (
        !hiddenOriginal &&
        (el.tagName === 'H1' || el.tagName === 'H2') &&
        text.trimStart().startsWith('[')
      ) {
        const rescuedGroup = rescueEatenBracketSetext(el);
        if (rescuedGroup) {
          const endIdx = childIndexMap.get(rescuedGroup[rescuedGroup.length - 1]) ?? -1;
          i = Math.max(i + 1, endIdx + 1);
          continue;
        }
      }

      if (!hiddenOriginal && rescueEatenBracketSingle(el, text)) {
        i++;
        continue;
      }

      if (!hiddenOriginal && rescueEatenInlineMath(el, text)) {
        i++;
        continue;
      }

      if (delimiterCount % 2 === 1 || dollarCount % 2 === 1 || bracketCount % 2 === 1) {
        const splitDelimiter = delimiterCount % 2 === 1;
        if (hiddenOriginal) {
          restoreSingleLineElement(el, hiddenOriginal, wrapper);
          getMathTextCache.delete(el);
        }
        text = readUnrenderedText(el, true);

        const group = [el];
        const separatorMarkers = [];
        let combinedText = text;
        let totalDelimiters = delimiterCount;
        let totalDollars = dollarCount;
        let totalBrackets = bracketCount;
        let foundEnd = false;
        let lastChildIndex = i;
        let nextNode = el.nextSibling;

        while (nextNode && group.length < MAX_SPLIT_MATH_NODES) {
          if (nextNode.nodeType === Node.TEXT_NODE && !(nextNode.nodeValue || '').trim()) {
            nextNode = nextNode.nextSibling;
            continue;
          }
          if (nextNode.nodeType === Node.TEXT_NODE) {
            const nextText = nextNode.nodeValue || '';
            const previousEl = group[group.length - 1];
            if (
              nextNode.parentElement !== el.parentElement ||
              !hasOnlyAllowedSplitSeparators(previousEl, nextNode, separatorMarkers)
            ) {
              break;
            }
            if (combinedText.length + nextText.length + 1 > MAX_SPLIT_MATH_LENGTH) break;
            combinedText += `\n${nextText}`;
            group.push(nextNode);

            const nextCounts = countMathDelimiters(nextText);
            totalDelimiters += nextCounts.delimiters;
            totalDollars += nextCounts.dollars;
            totalBrackets += nextCounts.brackets;
            if (totalDelimiters % 2 === 0 && totalDollars % 2 === 0 && totalBrackets % 2 === 0) {
              foundEnd = true;
              break;
            }

            nextNode = nextNode.nextSibling;
            continue;
          }
          if (nextNode.nodeType !== Node.ELEMENT_NODE) {
            nextNode = nextNode.nextSibling;
            continue;
          }

          const nextEl = nextNode;
          if (isEmptySplitListMarker(nextEl)) {
            nextNode = nextEl.nextSibling;
            continue;
          }

          const effectiveEl = unwrapListTarget(nextEl);

          const nextIndex = childIndexMap.get(effectiveEl) ?? -1;
          if (nextIndex < 0) break;
          if (effectiveEl.closest(`.elm-math-rescued-block, ${FULL_EXCLUDE_SELECTOR}`)) {
            nextNode = nextEl.nextSibling;
            continue;
          }

          const previousEl = group[group.length - 1];
          if (
            !['H1', 'H2', 'P', 'LI'].includes(effectiveEl.tagName) ||
            nextEl.parentElement !== el.parentElement ||
            !hasOnlyAllowedSplitSeparators(previousEl, nextEl, separatorMarkers)
          ) {
            break;
          }

          if (hasNativeRenderedMath(effectiveEl)) {
            break;
          }

          const nextText = readHiddenOrUnrendered(effectiveEl, true);

          if (combinedText.length + nextText.length + 1 > MAX_SPLIT_MATH_LENGTH) break;
          combinedText += `\n${nextText}`;
          group.push(nextEl);
          lastChildIndex = nextIndex;

          const nextCounts = countMathDelimiters(nextText);
          totalDelimiters += nextCounts.delimiters;
          totalDollars += nextCounts.dollars;
          totalBrackets += nextCounts.brackets;
          if (totalDelimiters % 2 === 0 && totalDollars % 2 === 0 && totalBrackets % 2 === 0) {
            foundEnd = true;
            break;
          }

          nextNode = nextEl.nextSibling;
        }

        if (foundEnd) {
          combinedText = flattenSplitInlineMath(combinedText);
          const hasSetextHeading = group.some((node) => node.tagName === 'H1' || node.tagName === 'H2');
          const setextRepair = inferSetextOperatorRepair(group);
          const nativeGroupHead = hasNativeRenderedMath(group[0]);
          if (hasSetextHeading && !setextRepair && splitDelimiter && !nativeGroupHead) {
            i++;
            continue;
          }
          if (setextRepair) combinedText = setextRepair.text;
          if (
            !isSafeMixedTextMath(combinedText, {
              allowUndefinedCommands: true
            })
          ) {
            i++;
            continue;
          }

          group.forEach((node) => {
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            const target = unwrapListTarget(node);
            const hidden = target.querySelector(':scope > .elm-math-hidden-original');
            const oldWrapper = target.querySelector(':scope > .elm-math-rescued-wrapper');
            if (hidden) {
              restoreSingleLineElement(target, hidden, oldWrapper);
              getMathTextCache.delete(target);
              if (target !== node) getMathTextCache.delete(node);
            }
          });

          if (finalizeSplitMathRescue(group, separatorMarkers, combinedText, setextRepair)) {
            i = lastChildIndex;
          }
        }
      } else if (hasMath(text)) {
        const trimmedText = normalizeMathDelimiterWhitespace(text);
        const cleanedText = trimmedText.includes('\n') ? flattenSplitInlineMath(trimmedText) : trimmedText;

        if (!isSafeMixedTextMath(cleanedText, { allowUndefinedCommands: true })) {
          if (hiddenOriginal) {
            restoreSingleLineElement(el, hiddenOriginal, wrapper);
            getMathTextCache.delete(el);
          }
          i++;
          continue;
        }

        if (wrapper) {
          const rawText = wrapper.dataset.rawText || '';
          const normalizedRaw = rawText.includes('\n')
            ? flattenSplitInlineMath(normalizeMathDelimiterWhitespace(rawText))
            : normalizeMathDelimiterWhitespace(rawText);
          if (normalizedRaw === cleanedText) {
            i++;
            continue;
          }
        }

        if (hiddenOriginal) {
          restoreSingleLineElement(el, hiddenOriginal, wrapper);
          getMathTextCache.delete(el);
        }

        if (el.querySelector('.elm-math-rescued-code, .elm-math-rescued-text, .elm-math-native-brace-repair')) {
          rescueMixedTextMath(el);
          protectNativeMathBoundaryWhitespace(el);
        } else {
          finalizeInlineMath(el);
        }
      } else if (hiddenOriginal) {
        restoreSingleLineElement(el, hiddenOriginal, wrapper);
        getMathTextCache.delete(el);
      }

      i++;
    }
  }

  globalThis.ELMMathFixerRepair = {
    processContainer,
    restoreAllRescuedMath,
    restoreContainerRescuedMath,
    captureScrollAnchor,
    restoreScrollAnchor,
    cancelPendingRestores,
    _debug: {
      flattenSplitInlineMath,
      getMathBodyRanges
    }
  };
})();
