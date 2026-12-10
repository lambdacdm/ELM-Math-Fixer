(function () {
  'use strict';

  // Full/raw-anchored pipeline ("完全修复挡").
  //
  // Principle: segmentation comes ONLY from the raw Markdown ground truth
  // (via ELMMathFixerRaw); the live DOM only provides positions. Cut points
  // never depend on damaged DOM `$` parity, so cross-element failures (split
  // display math, eaten delimiters, crossing emphasis, mispaired native
  // math) are gaps between prose landmarks, not mysteries.
  // Non-math DOM (classes, attributes, links, tables, blockquotes, dark code
  // blocks incl. their Copy buttons) is never rebuilt — only math ranges are
  // replaced, code text is corrected in place.

  const CORE = globalThis.ELMMathFixerCore;
  const MIN_ANCHOR_COMPACT = 12;
  const MAX_FULL_MATH_LENGTH = 50000;
  const FULL_ORIGINAL_CLASS = 'elm-math-full-original';
  const FULL_RENDERED_CLASS = 'elm-math-full-rendered';
  const FULL_BLOCK_CLASS = 'elm-math-full-block';
  const FULL_HIDDEN_CLASS = 'elm-math-full-hidden';
  const IGNORED_CLOSEST = '.elm-math-full-original, .elm-math-full-rendered, .elm-math-full-block, .elm-math-full-hidden, .elm-math-rescued-block, .elm-math-rescued-wrapper, .elm-math-rescued-text, .elm-math-rescued-code, .elm-math-hidden-original, .elm-math-local-chain, .elm-math-local-original, .elm-math-native-brace-repair, script, style';
  const CODE_FENCE_FIXABLE_LANGS = new Set(['', 'none', 'latex', 'tex']);

  function isEscapedAtLocal(text, index) {
    return CORE.isEscapedAt(text, index);
  }

  function stripMarkdownForAnchor(text) {
    return CORE.stripMarkdownSyntax(text, { stripBoundaryEmphasis: true });
  }

  function compactProse(text) {
    return stripMarkdownForAnchor(text).replace(/\s+/g, '');
  }

  function hasNonEmptyProse(items, fromItem, toItem) {
    if (!Array.isArray(items) || items.length === 0) return false;
    const start = fromItem === undefined ? 0 : fromItem + 1;
    const end = toItem === undefined ? items.length : toItem;
    for (let idx = start; idx < end; idx++) {
      const item = items[idx];
      if (item && item.kind === 'prose' && String(item.text || '').trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  // ---- raw splitting (pure, node-testable) ----

  function scanQuotePrefix(line, maxQuotes = Infinity) {
    let idx = 0;
    let count = 0;
    while (count < maxQuotes && idx < line.length) {
      let ws = idx;
      while (ws < line.length && (line[ws] === ' ' || line[ws] === '\t')) ws++;
      if (line[ws] === '>') {
        count++;
        idx = ws + 1;
        if (idx < line.length && (line[idx] === ' ' || line[idx] === '\t')) idx++;
        continue;
      }
      break;
    }
    return { count, nextIndex: idx };
  }

  function countQuotePrefix(line) {
    return scanQuotePrefix(line).count;
  }

  function stripQuotePrefix(line, maxQuotes) {
    return line.slice(scanQuotePrefix(line, maxQuotes).nextIndex);
  }

  function matchOpeningFence(line) {
    const lineMatch = line.match(/^([ \t]*(?:>[ \t]?)*)(`{3,}|~{3,})(.*)$/);
    if (lineMatch) {
      const prefix = lineMatch[1];
      const fence = lineMatch[2];
      const info = lineMatch[3];
      if (fence[0] === '`' && info.includes('`')) return null;
      const lang = (info.trim().split(/\s+/)[0] || '').toLowerCase();
      return {
        offsetInLine: prefix.length,
        quoteDepth: countQuotePrefix(prefix),
        fenceChar: fence[0],
        openLen: fence.length,
        lang
      };
    }
    // Support mid-line opening backtick fences that carry an explicit language
    // tag (e.g. "prose ```python\n...") while respecting blockquote depth.
    const midMatch = line.match(/(?:^|[\s>])(`{3,})([A-Za-z0-9_.+#-]+)[ \t]*$/);
    if (midMatch) {
      const tickOffset = midMatch[0].indexOf('`');
      const idx = midMatch.index + tickOffset;
      return {
        offsetInLine: idx,
        quoteDepth: countQuotePrefix(line),
        fenceChar: midMatch[1][0],
        openLen: midMatch[1].length,
        lang: midMatch[2].toLowerCase()
      };
    }
    return null;
  }

  function isClosingFenceLine(line, openFence) {
    const inner = openFence.quoteDepth > 0 ? stripQuotePrefix(line, openFence.quoteDepth) : line;
    const match = inner.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
    if (!match) return false;
    return match[1][0] === openFence.fenceChar && match[1].length >= openFence.openLen;
  }

  function splitFencedParts(raw) {
    if (!raw) return [];
    if (!raw.includes('```') && !raw.includes('~~~')) {
      return [{ kind: 'text', text: raw, start: 0 }];
    }
    const parts = [];
    const lines = [];
    let pos = 0;
    while (pos <= raw.length) {
      const nl = raw.indexOf('\n', pos);
      if (nl === -1) {
        lines.push({ text: raw.slice(pos), start: pos, end: raw.length, nextStart: raw.length });
        break;
      }
      const lineEnd = nl > pos && raw[nl - 1] === '\r' ? nl - 1 : nl;
      lines.push({ text: raw.slice(pos, lineEnd), start: pos, end: lineEnd, nextStart: nl + 1 });
      pos = nl + 1;
      if (pos === raw.length) break;
    }

    let textStart = 0;
    let i = 0;
    while (i < lines.length) {
      const lineInfo = lines[i];
      const openFence = i + 1 < lines.length ? matchOpeningFence(lineInfo.text) : null;
      if (!openFence) {
        i++;
        continue;
      }
      const fenceStart = lineInfo.start + openFence.offsetInLine;
      if (fenceStart > textStart) {
        parts.push({ kind: 'text', text: raw.slice(textStart, fenceStart), start: textStart });
      }
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (isClosingFenceLine(lines[j].text, openFence)) {
          closeIdx = j;
          break;
        }
      }
      const bodyLines = [];
      const bodyEndIdx = closeIdx === -1 ? lines.length : closeIdx;
      for (let j = i + 1; j < bodyEndIdx; j++) {
        const bodyLine = openFence.quoteDepth > 0
          ? stripQuotePrefix(lines[j].text, openFence.quoteDepth)
          : lines[j].text;
        bodyLines.push(bodyLine);
      }
      while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1] === '') {
        bodyLines.pop();
      }
      const fenceEnd = closeIdx === -1 ? raw.length : lines[closeIdx].end;
      parts.push({
        kind: 'fence',
        lang: openFence.lang,
        body: bodyLines.join('\n'),
        start: fenceStart,
        end: fenceEnd
      });
      if (closeIdx === -1) {
        textStart = raw.length;
        break;
      }
      textStart = fenceEnd;
      i = closeIdx + 1;
    }
    if (textStart < raw.length) {
      parts.push({ kind: 'text', text: raw.slice(textStart), start: textStart });
    }
    return parts;
  }

  function isBlockBoundaryLine(line) {
    if (/^[ \t]*$/.test(line)) return true;
    if (/^[ \t]{0,3}#{1,6}(?:\s|$)/.test(line)) return true;
    if (/^[ \t]{0,3}>/.test(line)) return true;
    if (/^[ \t]{0,3}(?:[-*+]|\d+[.)])\s/.test(line)) return true;
    if (/^[ \t]{0,3}(?:`{3,}|~{3,})/.test(line)) return true;
    if (/^[ \t]{0,3}(?:(\*[ \t]*){3,}|(-[ \t]*){3,}|(_[ \t]*){3,})$/.test(line)) return true;
    if (/^[ \t]{0,3}\|/.test(line)) return true;
    return false;
  }

  function isInsideUnclosedMathPrefix(prefix) {
    let inDoubleDollar = false;
    let inBracket = false;
    let inParen = false;
    let inSingleDollar = false;
    for (let i = 0; i < prefix.length; i++) {
      const ch = prefix[i];
      if (ch === '\\') {
        const next = prefix[i + 1];
        if (!inDoubleDollar && !inSingleDollar && !inBracket && !inParen) {
          if (next === '[') { inBracket = true; i++; continue; }
          if (next === '(') { inParen = true; i++; continue; }
        } else if (inBracket && next === ']') {
          inBracket = false; i++; continue;
        } else if (inParen && next === ')') {
          inParen = false; i++; continue;
        }
        i++;
        continue;
      }
      if (inBracket || inParen) continue;
      if (ch === '$') {
        if (prefix[i + 1] === '$' && !inSingleDollar) {
          inDoubleDollar = !inDoubleDollar;
          i++;
          continue;
        }
        if (!inDoubleDollar) {
          if (!inSingleDollar) {
            // Currency-like `$5 ` at opener without math characters should not trigger LaTeX quote un-masking.
            if (/^\d[\d.,]*\s/.test(prefix.slice(i + 1))) continue;
            inSingleDollar = true;
          } else {
            inSingleDollar = false;
          }
        }
        continue;
      }
      if (ch === '\n' || ch === '\r') {
        inSingleDollar = false;
      }
    }
    return inDoubleDollar || inBracket || inParen || inSingleDollar;
  }

  function maskInlineCode(text) {
    const str = String(text || '');
    if (!str.includes('`')) return str;
    const out = [];
    let plainStart = 0;
    let i = 0;
    while (i < str.length) {
      const ch = str[i];
      if (ch === '\\' && i + 1 < str.length && str[i + 1] !== '\n' && str[i + 1] !== '\r') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        let n = 1;
        while (str[i + n] === '`') n++;
        let close = -1;
        let j = i + n;
        while (j < str.length) {
          if (str[j] === '\r' || str[j] === '\n') {
            const nlStep = (str[j] === '\r' && str[j + 1] === '\n') ? 2 : 1;
            const nextStart = j + nlStep;
            let lineEnd = str.indexOf('\n', nextStart);
            if (lineEnd === -1) lineEnd = str.length;
            const nextLine = str.slice(nextStart, lineEnd).replace(/\r$/, '');
            if (isBlockBoundaryLine(nextLine)) break;
            j = nextStart;
            continue;
          }
          if (str[j] === '`') {
            let m = 1;
            while (str[j + m] === '`') m++;
            if (m === n) {
              close = j;
              break;
            }
            j += m;
            continue;
          }
          j++;
        }
        if (close !== -1) {
          const inner = str.slice(i + n, close);
          if (n === 2 && inner.includes("''")) {
            const prefix = out.length === 0
              ? str.slice(0, i)
              : out.join('') + str.slice(plainStart, i);
            const pb = prefix.lastIndexOf('\n\n');
            const recentPara = pb === -1 ? prefix : prefix.slice(pb + 2);
            if (isInsideUnclosedMathPrefix(recentPara)) {
              i += 2;
              continue;
            }
          }
          if (i > plainStart) out.push(str.slice(plainStart, i));
          out.push(str.slice(i, close + n).replace(/[^\r\n]/g, ' '));
          i = close + n;
          plainStart = i;
          continue;
        }
        i += n;
        continue;
      }
      i++;
    }
    if (out.length === 0) return str;
    if (plainStart < str.length) out.push(str.slice(plainStart));
    return out.join('');
  }

  function hasUnbalancedDelims(s) {
    let parens = 0;
    let brackets = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '(') parens++;
      else if (ch === ')' && --parens < 0) return true;
      else if (ch === '[') brackets++;
      else if (ch === ']' && --brackets < 0) return true;
    }
    return parens !== 0 || brackets !== 0;
  }

  const SCAN_MATH_RE = new RegExp(CORE.MATH_SEGMENT_PATTERN_SOURCE, 'g');

  function scanMathInText(text, baseOffset) {
    const base = baseOffset || 0;
    if (!text) return [];
    if (!text.includes('$') && !text.includes('\\(') && !text.includes('\\[')) {
      return [{ kind: 'prose', text, start: base, end: base + text.length }];
    }
    const masked = maskInlineCode(text);
    const pattern = SCAN_MATH_RE;
    pattern.lastIndex = 0;
    const items = [];
    let cursor = 0;
    let match;
    // When a candidate is rejected (escaped delimiter, currency, digit-follow),
    // resume one char later instead of after the match: the rejected closing
    // `$` may be the opening `$` of a real formula (e.g. `\$5 元 $x$ 好`).
    const reject = () => {
      pattern.lastIndex = match.index + 1;
    };
    while ((match = pattern.exec(masked)) !== null) {
      const segment = match[0];
      let original = text.slice(match.index, match.index + segment.length);
      let kind = null;
      let body = '';
      let display = false;
      if (segment.startsWith('$$')) {
        if (isEscapedAtLocal(text, match.index)) { reject(); continue; }
        body = original.slice(2, -2);
        if (!body.trim()) { reject(); continue; }
        kind = 'math';
        display = true;
      } else if (segment.startsWith('\\[') || segment.startsWith('\\(')) {
        if (isEscapedAtLocal(text, match.index)) { reject(); continue; }
        body = original.slice(2, -2);
        if (!body.trim()) { reject(); continue; }
        kind = 'math';
        display = segment.startsWith('\\[');
      } else {
        const closing = match.index + segment.length - 1;
        if (isEscapedAtLocal(text, match.index) || isEscapedAtLocal(text, closing)) { reject(); continue; }
        body = original.slice(1, -1);
        const trimmedBody = body.trim();
        if (!trimmedBody) { reject(); continue; }
        // Currency / stray-dollar guard: keep valid numeric math like `$0$`, `$1$`,
        // while rejecting `$5 and $10` / `$1$2` (digit-follow) and stray price
        // prefixes followed by prose before a real formula (e.g. `$5，公式 $x$`).
        const following = text[match.index + segment.length] || '';
        if (/^\d/.test(trimmedBody) && /^\d/.test(following)) { reject(); continue; }
        if (
          /^\d[\d.,]*(?:\s|[，。；：！？,.;:!?])/.test(body) &&
          (/\s$/.test(body) || /[\u4e00-\u9fff]/.test(body) || hasUnbalancedDelims(body)) &&
          !/[\\^_=<>+\-*/|{}]/.test(body)
        ) {
          reject();
          continue;
        }
        kind = 'math';
        display = false;
      }
      if (display && body.includes('\n')) {
        const lineStart = text.lastIndexOf('\n', match.index - 1) + 1;
        const linePrefix = text.slice(lineStart, match.index);
        const quoteDepth = countQuotePrefix(linePrefix);
        if (quoteDepth > 0 && /^\s*(?:>\s?)+$/.test(linePrefix)) {
          body = body.split(/\r?\n/).map((line) => stripQuotePrefix(line, quoteDepth)).join('\n');
          original = segment.startsWith('$$') ? `$$${body}$$` : `\\[${body}\\]`;
        }
      }
      if (match.index > cursor) {
        items.push({ kind: 'prose', text: text.slice(cursor, match.index), start: base + cursor, end: base + match.index });
      }
      items.push({ kind, text: original, body, display, start: base + match.index, end: base + match.index + segment.length });
      cursor = match.index + segment.length;
    }
    if (cursor < text.length) {
      items.push({ kind: 'prose', text: text.slice(cursor), start: base + cursor, end: base + text.length });
    }
    return items;
  }

  function splitRaw(raw) {
    const source = String(raw || '');
    const parts = splitFencedParts(source);
    const items = [];
    const fences = [];
    parts.forEach((part) => {
      if (part.kind === 'fence') {
        const fenceIndex = fences.length;
        fences.push({ lang: part.lang, body: part.body, start: part.start, end: part.end });
        items.push({ kind: 'code', fenceIndex, text: '', start: part.start, end: part.end });
        return;
      }
      scanMathInText(part.text, part.start).forEach((item) => items.push(item));
    });
    return { items, fences };
  }

  function computeAnchors(items) {
    const anchors = [];
    items.forEach((item, itemIndex) => {
      if (item.kind !== 'prose') return;
      const key = compactProse(item.text);
      if (key.length >= MIN_ANCHOR_COMPACT) anchors.push({ itemIndex, key });
    });
    return anchors;
  }

  // ---- DOM virtual model (browser only) ----

  function buildDomModel(container) {
    const doc = container.ownerDocument;
    const tokens = [];
    const codeSpans = [];
    const chunks = [];
    let virtualLength = 0;
    if (container.closest?.(IGNORED_CLOSEST) || container.closest?.('.katex, .katex-display')) {
      return { tokens, codeSpans, virtual: '', doc };
    }
    const startInPre = Boolean(container.closest?.('pre'));
    function pushText(value) {
      chunks.push(value);
      virtualLength += value.length;
    }
    function visit(node, inPre) {
      if (node.nodeType === 3) {
        const value = node.nodeValue || '';
        if (!value) return;
        tokens.push({ type: 'text', node, startVirtual: virtualLength, length: value.length });
        pushText(value);
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node;
      if (el.matches?.(IGNORED_CLOSEST)) return;
      if (el.matches?.('.katex, .katex-display')) {
        tokens.push({ type: 'native', el, startVirtual: virtualLength, length: 1 });
        pushText('\u0001');
        return;
      }
      // Outermost <pre> roots double as code landmarks so math gaps never
      // span across code blocks (which must keep code rendering).
      const isCodeRoot = !inPre && (el.tagName?.toUpperCase?.() === 'PRE' || el.matches?.('pre'));
      const nextInPre = inPre || isCodeRoot;
      const spanStart = virtualLength;
      for (let child = el.firstChild; child; child = child.nextSibling) visit(child, nextInPre);
      if (isCodeRoot) codeSpans.push({ el, startVirtual: spanStart, endVirtual: virtualLength });
    }
    for (let child = container.firstChild; child; child = child.nextSibling) visit(child, startInPre);
    return { tokens, codeSpans, virtual: chunks.join(''), doc };
  }

  function compactWithMap(virtual) {
    const chars = [];
    const map = [];
    for (let i = 0; i < virtual.length; i++) {
      const c = virtual.charCodeAt(i);
      if (c === 32 || (c >= 9 && c <= 13) || (c >= 160 && /\s/.test(virtual[i]))) continue;
      chars.push(virtual[i]);
      map.push(i);
    }
    return { text: chars.join(''), map };
  }

  function lowerBoundMap(map, target) {
    let lo = 0;
    let hi = map.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (map[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function collectMathBetween(items, fromItem, toItem) {
    const out = [];
    for (let idx = fromItem + 1; idx < toItem; idx++) {
      const item = items[idx];
      if (item && item.kind === 'math') out.push(item);
    }
    return out;
  }

  const MIN_LOCAL_ANCHOR_COMPACT = 4;

  // Second-tier split: a gap holding several maths is re-split by its short
  // raw prose (searched only inside the gap span, so even short keys are
  // safe). Returns sub-gaps or null (keep the combined fallback).
  function splitGapByShortProse(compacted, gap) {
    const { items } = gap;
    const internos = [];
    for (let idx = gap.fromItem + 1; idx < gap.toItem; idx++) {
      const item = items[idx];
      if (!item || item.kind !== 'prose') continue;
      const key = compactProse(item.text);
      if (key.length >= MIN_LOCAL_ANCHOR_COMPACT) internos.push({ itemIndex: idx, key });
    }
    if (internos.length === 0) return null;
    const { text, map } = compacted;
    const vcStart = lowerBoundMap(map, gap.start);
    const vcEnd = lowerBoundMap(map, gap.end);
    const bounds = [];
    let cursor = vcStart;
    for (const prosa of internos) {
      const position = text.indexOf(prosa.key, cursor);
      if (position === -1 || position + prosa.key.length > vcEnd) return null;
      bounds.push({
        endVirtual: map[position],
        resumeVirtual: map[position + prosa.key.length - 1] + 1,
        itemIndex: prosa.itemIndex
      });
      cursor = position + prosa.key.length;
    }
    const subGaps = [];
    let prevEnd = gap.start;
    let prevItem = gap.fromItem;
    bounds.forEach(({ endVirtual, resumeVirtual, itemIndex }) => {
      subGaps.push({
        start: prevEnd,
        end: endVirtual,
        maths: collectMathBetween(gap.items, prevItem, itemIndex),
        items: gap.items,
        fromItem: prevItem,
        toItem: itemIndex
      });
      prevEnd = resumeVirtual;
      prevItem = itemIndex;
    });
    subGaps.push({
      start: prevEnd,
      end: gap.end,
      maths: collectMathBetween(gap.items, prevItem, gap.toItem),
      items: gap.items,
      fromItem: prevItem,
      toItem: gap.toItem
    });
    return subGaps;
  }

  function locateAnchors(anchors, compacted) {
    const { text, map } = compacted;
    const located = [];
    let cursor = 0;
    anchors.forEach((anchor) => {
      const position = text.indexOf(anchor.key, cursor);
      if (position === -1) {
        located.push(null);
        return;
      }
      located.push({
        startVirtual: map[position],
        endVirtual: map[position + anchor.key.length - 1] + 1
      });
      cursor = position + anchor.key.length;
    });
    return located;
  }

  function boundaryConnected(boundary) {
    if (!boundary) return false;
    if (boundary.node) return Boolean(boundary.node.isConnected);
    return Boolean((boundary.before || boundary.after)?.isConnected);
  }

  function findTokenAt(tokens, probe) {
    if (probe < 0 || tokens.length === 0) return null;
    let lo = 0;
    let hi = tokens.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const token = tokens[mid];
      if (probe < token.startVirtual) hi = mid - 1;
      else if (probe >= token.startVirtual + token.length) lo = mid + 1;
      else return token;
    }
    return null;
  }

  function boundaryFor(model, virtualPos, isEnd) {
    const { tokens, virtual } = model;
    if (virtualPos <= 0 && !isEnd) {
      const first = tokens[0];
      if (!first) return null;
      if (first.type === 'text') return { node: first.node, offset: 0 };
      return { before: first.el };
    }
    if (virtualPos >= virtual.length && isEnd) {
      const last = tokens[tokens.length - 1];
      if (!last) return null;
      if (last.type === 'text') return { node: last.node, offset: (last.node.nodeValue || '').length };
      return { after: last.el };
    }
    const probe = isEnd ? virtualPos - 1 : virtualPos;
    const token = findTokenAt(tokens, probe);
    if (!token) return null;
    if (token.type === 'native') return isEnd ? { after: token.el } : { before: token.el };
    const offset = Math.max(0, Math.min((token.node.nodeValue || '').length, virtualPos - token.startVirtual));
    return { node: token.node, offset };
  }

  function setRangePoint(range, boundary, isEnd) {
    if (boundary.node) {
      if (isEnd) range.setEnd(boundary.node, boundary.offset);
      else range.setStart(boundary.node, boundary.offset);
    } else if (boundary.before) {
      if (isEnd) range.setEndBefore(boundary.before);
      else range.setStartBefore(boundary.before);
    } else if (boundary.after) {
      if (isEnd) range.setEndAfter(boundary.after);
      else range.setStartAfter(boundary.after);
    }
  }

  function boundaryElement(boundary) {
    const node = boundary?.node || boundary?.before || boundary?.after || null;
    return node ? (node.nodeType === 1 ? node : node.parentElement) : null;
  }

  function gapBoundaries(model, gapStart, gapEnd) {
    if (!(gapEnd > gapStart)) return null;
    const startBoundary = boundaryFor(model, gapStart, false);
    const endBoundary = boundaryFor(model, gapEnd, true);
    if (!boundaryConnected(startBoundary) || !boundaryConnected(endBoundary)) return null;
    try {
      const startCell = boundaryElement(startBoundary)?.closest?.('td, th');
      const endCell = boundaryElement(endBoundary)?.closest?.('td, th');
      if ((startCell || endCell) && startCell !== endCell) return null;
    } catch {
      return null;
    }
    return { startBoundary, endBoundary };
  }

  function tempRangeFor(doc, startBoundary, endBoundary) {
    const range = doc.createRange();
    setRangePoint(range, startBoundary, false);
    setRangePoint(range, endBoundary, true);
    return range;
  }

  function rangeTouchesCode(doc, startBoundary, endBoundary, hasCode = true) {
    if (!hasCode) return false;
    try {
      if (boundaryElement(startBoundary)?.closest?.('pre, code') || boundaryElement(endBoundary)?.closest?.('pre, code')) {
        return true;
      }
      if (startBoundary?.node && startBoundary.node === endBoundary?.node) return false;
      const probe = tempRangeFor(doc, startBoundary, endBoundary).cloneContents();
      if (probe.querySelector?.('pre, code')) return true;
    } catch {
      return true;
    }
    return false;
  }

  const CROSS_BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, div';

  function boundaryBlockElement(boundary) {
    return boundaryElement(boundary)?.closest?.(CROSS_BLOCK_SELECTOR) || null;
  }

  function isBlockElementNode(node) {
    return Boolean(
      node &&
      node.nodeType === 1 &&
      node.matches?.('p, div, ul, ol, li, blockquote, pre, table, hr, h1, h2, h3, h4, h5, h6')
    );
  }

  function restoreHolderNode(holder) {
    if (!holder) return;
    const parent = holder.parentNode;
    if (!parent) {
      holder.remove();
      return;
    }
    if (holder.dataset?.crossBlock === '1') {
      const startBlock = holder.parentElement?.closest?.(CROSS_BLOCK_SELECTOR);
      if (startBlock && !startBlock.matches?.(CORE.CONTAINER_SELECTOR)) {
        const tailBlock = startBlock.nextElementSibling;
        const firstEl = holder.firstElementChild;
        if (firstEl && firstEl === holder.firstChild && firstEl.tagName === startBlock.tagName) {
          while (firstEl.firstChild) parent.insertBefore(firstEl.firstChild, holder);
          firstEl.remove();
        }
        const lastEl = holder.lastElementChild;
        if (lastEl && lastEl === holder.lastChild && tailBlock && lastEl.tagName === tailBlock.tagName) {
          while (lastEl.lastChild) tailBlock.insertBefore(lastEl.lastChild, tailBlock.firstChild);
          lastEl.remove();
        }
        const blockParent = startBlock.parentNode;
        const insertAnchor = tailBlock || startBlock.nextSibling;
        while (holder.firstChild) {
          const node = holder.firstChild;
          if (
            isBlockElementNode(node) &&
            blockParent &&
            (holder.parentElement !== startBlock || startBlock.matches('p, h1, h2, h3, h4, h5, h6'))
          ) {
            blockParent.insertBefore(node, insertAnchor);
          } else {
            parent.insertBefore(node, holder);
          }
        }
        holder.remove();
        return;
      }
    }
    while (holder.firstChild) parent.insertBefore(holder.firstChild, holder);
    holder.remove();
  }

  // Insert-first extraction: the holder is anchored at the live start point
  // BEFORE anything is removed, because Chromium collapses a cross-block
  // extractContents() range up to the common ancestor (inserting afterwards
  // would strand the replacement at container level).
  function extractRangeToHolder(doc, startBoundary, endBoundary) {
    const startBlock = boundaryBlockElement(startBoundary);
    const endBlock = boundaryBlockElement(endBoundary);
    const crossBlock = Boolean(startBlock && endBlock && startBlock !== endBlock);
    const holder = doc.createElement('span');
    holder.className = FULL_ORIGINAL_CLASS;
    holder.style.display = 'none';
    if (crossBlock) holder.dataset.crossBlock = '1';
    const anchorRange = doc.createRange();
    try {
      setRangePoint(anchorRange, startBoundary, false);
      anchorRange.collapse(true);
      anchorRange.insertNode(holder);
    } catch {
      return null;
    }
    // The insertion may have split the start text node; translate an end
    // point living in the same node to the right-hand part.
    let endNode = null;
    let endOffset = 0;
    let endBefore = null;
    let endAfter = null;
    if (endBoundary.node) {
      if (endBoundary.node === startBoundary.node && startBoundary.node) {
        const right = holder.nextSibling;
        if (!right || right.nodeType !== 3) {
          holder.remove();
          return null;
        }
        endOffset = endBoundary.offset - startBoundary.offset;
        if (endOffset < 0 || endOffset > (right.nodeValue || '').length) {
          holder.remove();
          return null;
        }
        endNode = right;
      } else {
        endNode = endBoundary.node;
        endOffset = endBoundary.offset;
      }
    } else if (endBoundary.before) {
      endBefore = endBoundary.before;
    } else if (endBoundary.after) {
      endAfter = endBoundary.after;
    } else {
      holder.remove();
      return null;
    }
    const contentRange = doc.createRange();
    try {
      contentRange.setStartAfter(holder);
      if (endNode) contentRange.setEnd(endNode, endOffset);
      else if (endBefore) contentRange.setEndBefore(endBefore);
      else contentRange.setEndAfter(endAfter);
      if (contentRange.collapsed) return holder;
      holder.appendChild(contentRange.extractContents());
    } catch {
      holder.remove();
      return null;
    }
    return holder;
  }


  function hasAcceptableFullResult(root) {
    const errors = Array.from(root.querySelectorAll('.katex-error'));
    if (errors.some((node) => !CORE.isBenignKatexError(node))) return false;
    if (root.querySelector('.katex')) return true;
    return errors.length > 0;
  }

  function isCandidateMathAllowed(combined) {
    if (!combined || combined.length > MAX_FULL_MATH_LENGTH) return false;
    if (CORE?.isSafeMixedTextMath && !CORE.isSafeMixedTextMath(combined, { allowUndefinedCommands: true })) {
      return false;
    }
    return true;
  }

  function renderAndVerifyMathNode(rendered, rollback) {
    try {
      CORE.renderMathInto(rendered);
    } catch {
      rollback();
      return false;
    }
    if (!hasAcceptableFullResult(rendered)) {
      rollback();
      return false;
    }
    return true;
  }

  function hideEmptiedBlocks(container) {
    container.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li').forEach((el) => {
      if (el.classList.contains(FULL_HIDDEN_CLASS)) return;
      if ((el.textContent || '').trim()) return;
      if (el.querySelector(`.${FULL_RENDERED_CLASS}, .${FULL_BLOCK_CLASS}, .katex, img, svg, video, audio, canvas, iframe, hr, input, object, embed, math`)) return;
      el.dataset.elmMathOriginalDisplay = el.style.display;
      el.classList.add(FULL_HIDDEN_CLASS);
      el.style.display = 'none';
    });
  }

  function renderGapMath(container, model, startBoundary, endBoundary, mathItems, cacheKey) {
    const combined = mathItems.map((item) => item.text).join('\n');
    if (!isCandidateMathAllowed(combined)) return false;
    const doc = model.doc;
    const holder = extractRangeToHolder(doc, startBoundary, endBoundary);
    if (!holder) return false;
    const isDisplay = mathItems.some((item) => item.display) || /^\s*(\$\$|\\\[)/.test(combined);
    const insideTextBlock = Boolean(holder.parentElement?.matches?.('p, h1, h2, h3, h4, h5, h6'));
    const rendered = doc.createElement(isDisplay && !insideTextBlock ? 'div' : 'span');
    rendered.className = isDisplay ? FULL_BLOCK_CLASS : FULL_RENDERED_CLASS;
    if (isDisplay) {
      if (insideTextBlock) rendered.style.display = 'block';
      rendered.style.margin = '1em 0';
    }
    rendered.dataset.rawText = combined;
    rendered.dataset.fullGen = cacheKey;
    rendered.textContent = combined;
    holder.after(rendered);
    if (!renderAndVerifyMathNode(rendered, () => { rendered.remove(); restoreHolderNode(holder); })) {
      return false;
    }
    return true;
  }

  function renderWholeContainerFallback(container, mathItems, cacheKey, items) {
    // Never swallow prose or code blocks: this fallback is only for pure-math
    // messages with no non-whitespace prose; anything else yields to fast.
    if (Array.isArray(items) && hasNonEmptyProse(items)) return 'no-anchors';
    if (container.querySelector('pre, code')) return 'no-anchors';
    const combined = mathItems.map((item) => item.text).join('\n');
    if (!isCandidateMathAllowed(combined)) return 'no-anchors';
    const doc = container.ownerDocument;
    const holder = doc.createElement('span');
    holder.className = FULL_ORIGINAL_CLASS;
    holder.style.display = 'none';
    while (container.firstChild) holder.appendChild(container.firstChild);
    const rendered = doc.createElement('div');
    rendered.className = FULL_BLOCK_CLASS;
    rendered.style.margin = '1em 0';
    rendered.dataset.rawText = combined;
    rendered.dataset.fullGen = cacheKey;
    rendered.textContent = combined;
    container.append(holder, rendered);
    const ok = renderAndVerifyMathNode(rendered, () => {
      rendered.remove();
      while (holder.firstChild) container.appendChild(holder.firstChild);
      holder.remove();
    });
    if (!ok) return 'no-anchors';
    container.dataset.fullGen = cacheKey;
    container.dataset.fullEngine = 'gaps';
    return 'rendered';
  }

  // Code fences: text-only correction, shell (dark theme + Copy button) kept.
  function strippedCode(value) {
    return String(value || '').replace(/\s+/g, '').replace(/\\\\/g, '\\');
  }

  function streamIndexByFence(items) {
    const map = new Map();
    (items || []).forEach((item, itemIndex) => {
      if (item.kind === 'code') map.set(item.fenceIndex, itemIndex);
    });
    return map;
  }

  function filterMonotonicAnchors(list) {
    if (!Array.isArray(list) || list.length <= 1) return list ? list.slice() : [];
    const n = list.length;
    let alreadyMonotonic = true;
    for (let i = 1; i < n; i++) {
      if (!(list[i - 1].endVirtual <= list[i].startVirtual)) {
        alreadyMonotonic = false;
        break;
      }
    }
    if (alreadyMonotonic) return list.slice();
    const dp = new Array(n).fill(1);
    const prev = new Array(n).fill(-1);
    let bestEnd = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) {
        if (list[j].endVirtual <= list[i].startVirtual && dp[j] + 1 > dp[i]) {
          dp[i] = dp[j] + 1;
          prev[i] = j;
        }
      }
      if (dp[i] > dp[bestEnd]) bestEnd = i;
    }
    const kept = [];
    for (let cur = bestEnd; cur !== -1; cur = prev[cur]) kept.push(list[cur]);
    kept.reverse();
    return kept;
  }

  function stripTrailingNewlines(value) {
    return String(value || '').replace(/[\r\n]+$/, '');
  }

  // Match raw fences to live <pre> blocks (stripped equality: whitespace and
  // backslash doubling ignored). Matches double as code landmarks so math gaps
  // never span across code, and as the basis for text-only code correction.
  function matchCodeBlocks(container, fences, items) {
    const candidates = [];
    (fences || []).forEach((fence, fenceIndex) => {
      if (fence && fence.body) {
        candidates.push({
          fenceIndex,
          rawFence: { ...fence, fenceIndex },
          trimmedBody: stripTrailingNewlines(fence.body),
          strippedBody: null
        });
      }
    });
    if (candidates.length === 0) return [];
    const pres = Array.from(container.querySelectorAll('pre')).filter(
      (el) => !el.closest?.(`.${FULL_ORIGINAL_CLASS}, .${FULL_RENDERED_CLASS}, .${FULL_BLOCK_CLASS}`)
    );
    if (pres.length === 0) return [];
    const byFence = streamIndexByFence(items);
    const used = new Set();
    const matches = [];
    pres.forEach((pre) => {
      const codeEl = pre.querySelector?.('code') || pre;
      const current = codeEl.textContent || '';
      const trimmedCurrent = stripTrailingNewlines(current);
      const hasBackslash = current.includes('\\');
      let strippedCurrent = null;
      for (const cand of candidates) {
        if (used.has(cand.fenceIndex)) continue;
        let matched = trimmedCurrent === cand.trimmedBody;
        if (!matched && hasBackslash) {
          if (strippedCurrent === null) strippedCurrent = strippedCode(current);
          if (cand.strippedBody === null) cand.strippedBody = strippedCode(cand.rawFence.body);
          matched = strippedCurrent === cand.strippedBody;
        }
        if (matched) {
          const itemIndex = byFence.get(cand.fenceIndex);
          // Exact-equal and non-fixable blocks still landmark (split gaps)
          // even though they need no text fix.
          if (itemIndex !== undefined) matches.push({ pre, fence: cand.rawFence, itemIndex });
          used.add(cand.fenceIndex);
          return;
        }
      }
    });
    return matches;
  }

  function fixCodeBlocks(matches) {
    let fixed = 0;
    (matches || []).forEach(({ pre, fence }) => {
      if (!CODE_FENCE_FIXABLE_LANGS.has(fence.lang)) return;
      const code = pre.querySelector?.('code') || pre;
      if (code.dataset.fullCodeOriginal) return;
      const current = code.textContent || '';
      if (stripTrailingNewlines(current) === stripTrailingNewlines(fence.body)) return;
      code.dataset.fullCodeOriginal = current;
      code.dataset.fullCodeFixed = '1';
      code.textContent = fence.body;
      fixed++;
    });
    return fixed;
  }

  function restoreFullSubtree(scope, rootIsContainer) {
    if (!scope) return;
    scope.querySelectorAll(`.${FULL_RENDERED_CLASS}, .${FULL_BLOCK_CLASS}, .elm-math-full-doc`).forEach((el) => el.remove());
    scope.querySelectorAll(`.${FULL_ORIGINAL_CLASS}`).forEach(restoreHolderNode);
    scope.querySelectorAll(`.${FULL_HIDDEN_CLASS}`).forEach((el) => {
      el.style.display = el.dataset.elmMathOriginalDisplay || '';
      delete el.dataset.elmMathOriginalDisplay;
      el.classList.remove(FULL_HIDDEN_CLASS);
    });
    scope.querySelectorAll('[data-full-code-original]').forEach((el) => {
      el.textContent = el.dataset.fullCodeOriginal;
      delete el.dataset.fullCodeOriginal;
      delete el.dataset.fullCodeFixed;
    });
    if (rootIsContainer) {
      delete scope.dataset.fullGen;
      delete scope.dataset.fullEngine;
    } else {
      scope.querySelectorAll('[data-full-gen], [data-full-engine]').forEach((el) => {
        if (el.dataset && 'fullGen' in el.dataset) delete el.dataset.fullGen;
        if (el.dataset && 'fullEngine' in el.dataset) delete el.dataset.fullEngine;
      });
    }
    scope.normalize?.();
  }

  const touchedFullContainers = new WeakSet();

  function restoreContainerFull(container) {
    if (!container) return;
    if (
      !touchedFullContainers.has(container) &&
      !container.querySelector?.(
        `.${FULL_ORIGINAL_CLASS}, .${FULL_RENDERED_CLASS}, .${FULL_BLOCK_CLASS}, .elm-math-full-doc, .${FULL_HIDDEN_CLASS}, [data-full-code-original]`
      )
    ) {
      if (container.dataset && 'fullGen' in container.dataset) delete container.dataset.fullGen;
      if (container.dataset && 'fullEngine' in container.dataset) delete container.dataset.fullEngine;
      return;
    }
    restoreFullSubtree(container, true);
    touchedFullContainers.delete(container);
  }

  function restoreAllFull(root) {
    const scope = root || (typeof document !== 'undefined' ? document : null);
    restoreFullSubtree(scope, false);
  }

  function processContainerFull(container, raw, cacheKey, preSplit = null) {
    if (!container?.isConnected) return 'skipped';
    const key = cacheKey || 'full';
    if (
      container.dataset.fullGen === key &&
      container.dataset.fullEngine !== 'doc' &&
      (
        container.dataset.fullEngine === 'gaps-no-op' ||
        Boolean(container.querySelector('.elm-math-full-rendered, .elm-math-full-block, [data-full-code-fixed]'))
      )
    ) {
      return 'stamped';
    }
    restoreContainerFull(container);
    try {
      globalThis.ELMMathFixerRepair?.restoreContainerRescuedMath?.(container);
    } catch {
      // Fast-path teardown is best-effort; alignment works on whatever remains.
    }
    const { items, fences } = preSplit || splitRaw(raw);
    const mathItems = items.filter((item) => item.kind === 'math');
    if (mathItems.length === 0 && fences.length === 0) {
      container.dataset.fullGen = key;
      container.dataset.fullEngine = 'gaps-no-op';
      return 'no-math';
    }
    const codeMatches = matchCodeBlocks(container, fences, items);
    const codeFixed = fixCodeBlocks(codeMatches);
    if (codeFixed > 0) touchedFullContainers.add(container);
    const model = buildDomModel(container);
    if (!model.virtual.trim()) {
      if (codeFixed > 0) restoreContainerFull(container);
      return 'no-anchors';
    }
    if (mathItems.length === 0) {
      if (codeFixed > 0) touchedFullContainers.add(container);
      container.dataset.fullGen = key;
      container.dataset.fullEngine = codeFixed > 0 ? 'gaps' : 'gaps-no-op';
      return codeFixed > 0 ? 'rendered' : 'no-math';
    }
    const anchors = computeAnchors(items);
    const compacted = compactWithMap(model.virtual);
    const located = locateAnchors(anchors, compacted);
    const good = [];
    anchors.forEach((anchor, index) => {
      if (located[index]) good.push({ ...anchor, ...located[index] });
    });
    codeMatches.forEach(({ pre, itemIndex }) => {
      const span = model.codeSpans.find((entry) => entry.el === pre);
      if (!span || !(span.endVirtual > span.startVirtual)) return;
      good.push({ itemIndex, startVirtual: span.startVirtual, endVirtual: span.endVirtual, code: true });
    });
    // Raw order decides math distribution; drop anchors that violate DOM
    // monotonicity (should not happen unless ELM reordered content).
    good.sort((a, b) => a.itemIndex - b.itemIndex || a.startVirtual - b.startVirtual);
    const monotonic = filterMonotonicAnchors(good);
    good.length = 0;
    good.push(...monotonic);
    if (good.length === 0) {
      if (hasNonEmptyProse(items)) {
        if (codeFixed > 0) restoreContainerFull(container);
        return 'no-anchors';
      }
      return renderWholeContainerFallback(container, mathItems, key, items);
    }
    const makeGap = (start, end, fromItem, toItem) => ({
      start,
      end,
      maths: collectMathBetween(items, fromItem, toItem),
      items,
      fromItem,
      toItem
    });
    const hasCodeEl = Boolean(container.closest?.('pre, code') || container.querySelector?.('pre, code'));
    let renderedAny = false;
    let skippedMathGap = false;
    let needsNormalize = false;
    const gaps = [];
    gaps.push(makeGap(0, good[0].startVirtual, -1, good[0].itemIndex));
    for (let i = 0; i + 1 < good.length; i++) {
      gaps.push(makeGap(good[i].endVirtual, good[i + 1].startVirtual, good[i].itemIndex, good[i + 1].itemIndex));
    }
    gaps.push(makeGap(
      good[good.length - 1].endVirtual,
      model.virtual.length,
      good[good.length - 1].itemIndex,
      items.length
    ));
    const renderOneGap = (gap) => {
      if (gap.maths.length === 0) return;
      if (!(gap.end > gap.start) || hasNonEmptyProse(gap.items, gap.fromItem, gap.toItem)) {
        skippedMathGap = true;
        return;
      }
      const bounds = gapBoundaries(model, gap.start, gap.end);
      if (!bounds || rangeTouchesCode(model.doc, bounds.startBoundary, bounds.endBoundary, hasCodeEl)) {
        skippedMathGap = true;
        return;
      }
      if (renderGapMath(container, model, bounds.startBoundary, bounds.endBoundary, gap.maths, key)) {
        renderedAny = true;
      } else {
        skippedMathGap = true;
        needsNormalize = true;
      }
    };
    // Replace from the end so earlier virtual offsets stay valid: each
    // replacement only touches DOM at/after its own gap.
    for (let i = gaps.length - 1; i >= 0; i--) {
      const gap = gaps[i];
      if (gap.maths.length <= 1 && !hasNonEmptyProse(gap.items, gap.fromItem, gap.toItem)) {
        renderOneGap(gap);
        continue;
      }
      const subGaps = splitGapByShortProse(compacted, gap);
      if (!subGaps) {
        renderOneGap(gap);
        continue;
      }
      for (let j = subGaps.length - 1; j >= 0; j--) renderOneGap(subGaps[j]);
    }
    if (needsNormalize) container.normalize?.();
    if (renderedAny) {
      hideEmptiedBlocks(container);
      touchedFullContainers.add(container);
      container.dataset.fullGen = key;
      container.dataset.fullEngine = skippedMathGap ? 'gaps-partial' : 'gaps';
      return skippedMathGap ? 'rendered-partial' : 'rendered';
    }
    restoreContainerFull(container);
    return 'rendered-none';
  }

  globalThis.ELMMathFixerFull = {
    splitRaw,
    compactProse,
    computeAnchors,
    processContainerFull,
    restoreContainerFull,
    restoreAllFull,
    MIN_ANCHOR_COMPACT,
    _debug: {
      hasNonEmptyProse,
      matchCodeBlocks,
      filterMonotonicAnchors
    }
  };
})();
