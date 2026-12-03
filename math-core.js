(function () {
  'use strict';

  const MULTILINE_MATH_ENVIRONMENTS = new Set([
    'align', 'aligned', 'alignedat', 'alignat', 'array', 'bmatrix', 'Bmatrix',
    'cases', 'CD', 'darray', 'dcases', 'drcases', 'flalign', 'gather',
    'gathered', 'matrix', 'multline', 'pmatrix', 'rcases', 'smallmatrix',
    'split', 'subarray', 'Vmatrix', 'vmatrix'
  ]);
  const MULTILINE_IMPLYING_COMMANDS = new Set(['substack']);
  const ROW_BREAK_DIMEN_RE = /^\[[ \t]*[+-]?(?:\d+(?:\.\d*)?|\.\d+)[ \t]*(?:pt|pc|in|bp|cm|mm|dd|cc|sp|ex|em|mu)[ \t]*\]/;
  const KNOWN_LATEX_COMMAND_CACHE = new Map();
  const VALIDATION_CACHE_LIMIT = 500;
  const VALIDATION_CACHE = new Map();
  const SEGMENT_VALIDATION_CACHE = new Map();

  function getCachedSegmentValidation(key) {
    if (!SEGMENT_VALIDATION_CACHE.has(key)) return undefined;
    const cached = SEGMENT_VALIDATION_CACHE.get(key);
    SEGMENT_VALIDATION_CACHE.delete(key);
    SEGMENT_VALIDATION_CACHE.set(key, cached);
    return cached;
  }

  function setCachedSegmentValidation(key, result) {
    SEGMENT_VALIDATION_CACHE.set(key, result);
    if (SEGMENT_VALIDATION_CACHE.size > VALIDATION_CACHE_LIMIT) {
      const firstKey = SEGMENT_VALIDATION_CACHE.keys().next().value;
      SEGMENT_VALIDATION_CACHE.delete(firstKey);
    }
  }

  function getUserMacros() {
    try {
      return globalThis.ELMMathFixerSettings?.getActiveMacroMap?.() || {};
    } catch {
      return {};
    }
  }

  function getMacroRevision() {
    try {
      return globalThis.ELMMathFixerSettings?.getMacroRevision?.() || 0;
    } catch {
      return 0;
    }
  }

  function validateLatex(source, options = {}) {
    const renderer = globalThis.katex;
    if (!renderer || typeof renderer.renderToString !== 'function') {
      return { ok: false, error: null };
    }
    try {
      // Validation only needs the success/failure boolean, which is decided at
      // parse time. Skipping the HTML tree build (output: 'mathml') is ~8x
      // faster and empirically throws identically across output modes.
      const macros = { ...getUserMacros(), ...(options.macros || {}) };
      renderer.renderToString(source, {
        throwOnError: true,
        strict: 'error',
        output: 'mathml',
        maxExpand: 100,
        ...options,
        macros
      });
      return { ok: true, error: null };
    } catch (error) {
      return { ok: false, error };
    }
  }

  function getUndefinedCommand(error) {
    return String(error?.message || '').match(/Undefined control sequence:\s*(\\[A-Za-z]+)/)?.[1] || null;
  }

  function literalUnknownCommandMacro(command) {
    return `\\mathord{\\backslash\\mathrm{${command.slice(1)}}}`;
  }

  function validateWithLiteralUnknownCommands(source, options = {}, initialMacros = {}) {
    const macros = { ...getUserMacros(), ...(options.macros || {}), ...initialMacros };
    for (let attempt = 0; attempt < 16; attempt++) {
      const result = validateLatex(source, { maxExpand: 100, ...options, macros });
      if (result.ok) return { ok: true, macros };
      const command = getUndefinedCommand(result.error);
      if (!command || macros[command]) return { ok: false, macros, error: result.error };
      macros[command] = literalUnknownCommandMacro(command);
    }
    return { ok: false, macros, error: new Error('too many undefined control sequences') };
  }

  function isMultilineMathEnvironment(name) {
    return MULTILINE_MATH_ENVIRONMENTS.has(name.replace(/\*$/, ''));
  }

  function isKnownLatexCommand(command) {
    if (Object.prototype.hasOwnProperty.call(getUserMacros(), '\\' + command)) return true;
    if (!globalThis.katex?.renderToString) return false;
    if (KNOWN_LATEX_COMMAND_CACHE.has(command)) {
      const cached = KNOWN_LATEX_COMMAND_CACHE.get(command);
      KNOWN_LATEX_COMMAND_CACHE.delete(command);
      KNOWN_LATEX_COMMAND_CACHE.set(command, cached);
      return cached;
    }
    const result = validateLatex(`\\${command}`, { strict: 'ignore' });
    const known = result.ok ||
      Boolean(result.error && !String(result.error.message).includes('Undefined control sequence'));
    KNOWN_LATEX_COMMAND_CACHE.set(command, known);
    if (KNOWN_LATEX_COMMAND_CACHE.size > VALIDATION_CACHE_LIMIT) {
      const firstKey = KNOWN_LATEX_COMMAND_CACHE.keys().next().value;
      KNOWN_LATEX_COMMAND_CACHE.delete(firstKey);
    }
    return known;
  }

  function isInsideMultilineEnvironmentAt(source, position) {
    const pattern = /\\(begin|end)\{([^{}]+)\}/g;
    const stack = [];
    let match;
    while ((match = pattern.exec(source)) !== null && match.index < position) {
      const [, command, name] = match;
      if (command === 'begin') stack.push(name);
      else {
        const index = stack.lastIndexOf(name);
        if (index !== -1) stack.splice(index, 1);
      }
    }
    return stack.some(isMultilineMathEnvironment);
  }

  function normalizePairedEscapedSetBraces(source) {
    const openStack = [];
    const replaceAt = new Set();
    let i = 0;
    while (i < source.length) {
      if (source[i] !== '\\') {
        i++;
        continue;
      }
      const start = i;
      while (source[i] === '\\') i++;
      const count = i - start;
      const next = source[i];
      if (count === 2 && (next === '{' || next === '}')) {
        if (!isInsideMultilineEnvironmentAt(source, start)) {
          if (next === '{') {
            openStack.push(start);
          } else if (openStack.length > 0) {
            const openPos = openStack.pop();
            replaceAt.add(openPos);
            replaceAt.add(start);
          }
        }
        i++;
      }
    }
    if (replaceAt.size === 0) return source;
    let out = '';
    for (let k = 0; k < source.length; k++) {
      if (!replaceAt.has(k)) out += source[k];
    }
    return out;
  }

  function isInsideUnescapedMultilineAt(source, position) {
    const pattern = /(?<!\\)\\(begin|end)\{([^{}]+)\}/g;
    const stack = [];
    let match;
    while ((match = pattern.exec(source)) !== null && match.index < position) {
      const [, command, name] = match;
      if (command === 'begin') stack.push(name);
      else {
        const index = stack.lastIndexOf(name);
        if (index !== -1) stack.splice(index, 1);
      }
    }
    return stack.some(isMultilineMathEnvironment);
  }

  function normalizeLatexBackslashes(source) {
    const impliedIntervals = collectMultilineImpliedIntervals(source);
    const commands = source.replace(
      /(?<!\\)\\{2}(?=([A-Za-z]+))/g,
      (slashes, command, offset) => {
        if (
          isInsideUnescapedMultilineAt(source, offset) ||
          impliedIntervals.some(([start, end]) => offset >= start && offset < end)
        ) {
          return slashes;
        }
        return isKnownLatexCommand(command) ? '\\' : slashes;
      }
    );
    return normalizePairedEscapedSetBraces(commands);
  }

  function unwrapEscapedLatexLayer(source, options = {}) {
    const runs = [];
    let knownCommands = 0;
    for (let i = 0; i < source.length;) {
      if (source[i] !== '\\') { i++; continue; }
      const start = i;
      while (source[i] === '\\') i++;
      const length = i - start;
      runs.push({ start, length });
      if (length === 2) {
        const command = source.slice(i).match(/^([A-Za-z]+)/)?.[1];
        if (command && isKnownLatexCommand(command)) knownCommands++;
      }
    }
    if (runs.length < 3 || knownCommands < 3 || runs.some((run) => run.length % 2 !== 0)) {
      return source;
    }
    let candidate = '';
    let cursor = 0;
    runs.forEach(({ start, length }) => {
      candidate += source.slice(cursor, start) + '\\'.repeat(length / 2);
      cursor = start + length;
    });
    candidate += source.slice(cursor);
    let displayMode = Boolean(options.displayMode);
    let validationSource = candidate;
    if (/^\$\$[\s\S]+\$\$$/.test(candidate) || /^\\\[[\s\S]+\\\]$/.test(candidate)) {
      displayMode = true;
      validationSource = candidate.slice(2, -2);
    } else if (/^\\\([\s\S]+\\\)$/.test(candidate)) {
      displayMode = false;
      validationSource = candidate.slice(2, -2);
    } else if (/^\$(?!\$)[^$\r\n]+\$$/.test(candidate)) {
      displayMode = false;
      validationSource = candidate.slice(1, -1);
    }
    if (/\\begin\{(?:align|alignat|flalign|gather|multline|equation)\*?\}/.test(validationSource)) {
      displayMode = true;
    }
    return validateWithLiteralUnknownCommands(validationSource, { displayMode }).ok ? candidate : source;
  }

  function collectMultilineImpliedIntervals(source) {
    const intervals = [];
    for (const name of MULTILINE_IMPLYING_COMMANDS) {
      const pattern = new RegExp(`\\\\${name}\\{`, 'g');
      let match;
      while ((match = pattern.exec(source)) !== null) {
        let depth = 1;
        let index = pattern.lastIndex;
        for (; index < source.length && depth > 0; index++) {
          if (source[index] !== '\\') {
            if (source[index] === '{') depth++;
            else if (source[index] === '}') depth--;
            continue;
          }
          const next = source[index + 1];
          if (next === '\\' || next === '{' || next === '}') index++;
        }
        if (depth === 0) intervals.push([match.index, index]);
      }
    }
    intervals.sort((a, b) => a[0] - b[0]);
    return intervals;
  }

  function hasUnresolvedDoubledBackslash(source) {
    const pattern = /\\+(begin|end)\{([^{}]+)\}/g;
    const stack = [];
    let cursor = 0;
    let match;
    const impliedIntervals = collectMultilineImpliedIntervals(source);
    const unsafe = (segment, offset) => {
      if (stack.some(isMultilineMathEnvironment)) return false;
      const runPattern = /\\{2,}(?=\S)/g;
      let run;
      while ((run = runPattern.exec(segment)) !== null) {
        if (run[0].length === 2 && ROW_BREAK_DIMEN_RE.test(segment.slice(run.index + 2))) {
          continue;
        }
        const position = offset + run.index;
        const insideImplied = impliedIntervals.some(
          ([start, end]) => position >= start && position < end
        );
        if (!insideImplied) return true;
      }
      return false;
    };
    while ((match = pattern.exec(source)) !== null) {
      if (unsafe(source.slice(cursor, match.index), cursor)) return true;
      const [, command, name] = match;
      if (command === 'begin') stack.push(name);
      else {
        const index = stack.lastIndexOf(name);
        if (index !== -1) stack.splice(index, 1);
      }
      cursor = pattern.lastIndex;
    }
    return unsafe(source.slice(cursor), cursor);
  }

  function safeTrimMathBody(body) {
    const trimmedStart = String(body || '').replace(/^\s+/, '');
    const trimmedEnd = trimmedStart.replace(/\s+$/, '');
    if (trimmedEnd.length < trimmedStart.length && isEscapedAt(trimmedEnd, trimmedEnd.length)) {
      return trimmedEnd + ' ';
    }
    return trimmedEnd;
  }

  function normalizeDoubledDelimiterSegment(segment) {
    const openMatch = segment.match(/^(\\+)([\[\(])/);
    const closeMatch = segment.match(/(\\+)([\]\)])$/);
    if (!openMatch || !closeMatch) return segment;
    if (openMatch[1].length !== closeMatch[1].length || openMatch[1].length % 2 !== 0) return segment;
    const inner = segment.slice(openMatch[0].length, segment.length - closeMatch[0].length);
    if (/(?<!\\)\\{2,}(?=[\[\(])/.test(inner)) return segment;
    const displayMode = openMatch[2] === '[';
    const unwrapped = unwrapEscapedLatexLayer(segment, { displayMode });
    if (unwrapped !== segment) {
      if (/^\\{2,}[\[\(]/.test(unwrapped)) {
        return normalizeDoubledDelimiterSegment(unwrapped);
      }
      return `${unwrapped.slice(0, 2)}${normalizeLatexBackslashes(unwrapped.slice(2, -2))}${unwrapped.slice(-2)}`;
    }
    const runs = segment.match(/\\+/g) || [];
    if (runs.length !== 2 || runs.some((run) => run.length % 2 !== 0)) return segment;
    const candidate = segment.replace(/(\\+)/g, (match) => '\\'.repeat(match.length / 2));
    if (/^\\{2,}[\[\(]/.test(candidate)) {
      return normalizeDoubledDelimiterSegment(candidate);
    }
    const body = candidate.slice(2, -2);
    if (!/^[\d\s\-+*/=<>.,;:!?()\[\]{}^_\u00a0]+$/.test(body)) return segment;
    return validateWithLiteralUnknownCommands(body, { displayMode }).ok ? candidate : segment;
  }

  function normalizeMathBackslashes(text) {
    const pattern = /\\{2,}\[[\s\S]*?\\{2,}\]|\\{2,}\([\s\S]*?\\{2,}\)|\$\$[\s\S]*?\$\$|\\\[(?:\\[\s\S]|[^\\])*?\\\]|\\\((?:\\[\s\S]|[^\\])*?\\\)|\$(?:\\.|[^$\\\r\n])*?\$/g;
    return text.replace(pattern, (segment) => {
      if (/^\\{2,}[\[\(]/.test(segment)) {
        return normalizeDoubledDelimiterSegment(segment);
      }
      if (segment.startsWith('\\[') || segment.startsWith('\\(')) {
        const displayMode = segment.startsWith('\\[');
        return `${segment.slice(0, 2)}${normalizeLatexBackslashes(unwrapEscapedLatexLayer(segment.slice(2, -2), { displayMode }))}${segment.slice(-2)}`;
      }
      if (segment.startsWith('$$')) {
        return `$$${normalizeLatexBackslashes(unwrapEscapedLatexLayer(segment.slice(2, -2), { displayMode: true }))}$$`;
      }
      return `$${normalizeLatexBackslashes(unwrapEscapedLatexLayer(segment.slice(1, -1)))}$`;
    });
  }

  function normalizeEscapedLatexText(text) {
    return normalizeLatexBackslashes(normalizeMathBackslashes(text));
  }

  function normalizeCodeBlockLatexLayer(text) {
    const impliedIntervals = collectMultilineImpliedIntervals(text);
    const commandsFixed = text.replace(
      /(?<!\\)((?:\\{2})+)(?=[A-Za-z\[\]\(\)\{\}])/g,
      (match, slashes, offset) => {
        if (slashes.length === 2) {
          if (
            ROW_BREAK_DIMEN_RE.test(text.slice(offset + 2)) ||
            isInsideUnescapedMultilineAt(text, offset) ||
            impliedIntervals.some(([start, end]) => offset >= start && offset < end)
          ) {
            return match;
          }
        }
        return '\\'.repeat(slashes.length / 2);
      }
    );
    return commandsFixed.replace(
      /(?<!\\)((?:\\{2}){2,})(?=\s|$)/g,
      (_, slashes) => '\\'.repeat(slashes.length / 2)
    );
  }

  function normalizeMathDelimiterWhitespace(text) {
    const pattern = /\$\$[\s\S]*?\$\$|\\\[(?:\\[\s\S]|[^\\])*?\\\]|\\\((?:\\[\s\S]|[^\\])*?\\\)|\$(?!\$)(?:\\.|[^$\\\r\n])+?\$/g;
    return text.replace(pattern, (segment) => {
      const length = segment.startsWith('$$') ? 2 : 1;
      if (segment.startsWith('\\[') || segment.startsWith('\\(')) {
        return `${segment.slice(0, 2)}${safeTrimMathBody(segment.slice(2, -2))}${segment.slice(-2)}`;
      }
      return `${segment.slice(0, length)}${safeTrimMathBody(segment.slice(length, -length))}${segment.slice(-length)}`;
    });
  }

  function protectMathBoundaryWhitespace(text) {
    const pattern = /\$\$[\s\S]*?\$\$|\\\[(?:\\[\s\S]|[^\\])*?\\\]|\\\((?:\\[\s\S]|[^\\])*?\\\)|\$(?!\$)(?:\\.|[^$\\\r\n])+?\$/g;
    const characters = text.split('');
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const before = match.index - 1;
      const after = match.index + match[0].length;
      if (before >= 0 && /[ \t]/.test(characters[before])) characters[before] = '\u00a0';
      if (after < characters.length && /[ \t]/.test(characters[after])) characters[after] = '\u00a0';
    }
    return characters.join('');
  }

  function isEscapedAt(text, index) {
    let count = 0;
    for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) count++;
    return count % 2 === 1;
  }

  function getMathSegmentDetails(segment) {
    if (segment.startsWith('$$') || segment.startsWith('\\[')) {
      return { body: segment.slice(2, -2), displayMode: true };
    }
    if (segment.startsWith('\\(')) {
      return { body: segment.slice(2, -2), displayMode: false };
    }
    return { body: segment.slice(1, -1), displayMode: false };
  }

  function isSafeMixedTextMath(text, options = {}) {
    if (!globalThis.katex?.renderToString) return false;
    const { allowUndefinedCommands = false } = options;
    const macroRev = getMacroRevision();
    const cacheKey = `${macroRev}\u0000${text}\u0000${allowUndefinedCommands ? '1' : '0'}`;
    if (VALIDATION_CACHE.has(cacheKey)) {
      const cached = VALIDATION_CACHE.get(cacheKey);
      VALIDATION_CACHE.delete(cacheKey);
      VALIDATION_CACHE.set(cacheKey, cached);
      return cached;
    }

    const result = (() => {
      const pattern = /\$\$[\s\S]*?\$\$|\\\[(?:\\[\s\S]|[^\\])*?\\\]|\\\((?:\\[\s\S]|[^\\])*?\\\)|\$(?!\$)(?:\\.|[^$\\\r\n])+?\$/g;
      const ranges = [];
      let found = false;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const segment = match[0];
        const closing = match.index + segment.length - 1;
        const singleDollar = segment.startsWith('$') && !segment.startsWith('$$');
        if (segment.startsWith('$') && (isEscapedAt(text, match.index) || isEscapedAt(text, closing))) return false;
        if ((segment.startsWith('\\[') || segment.startsWith('\\(')) && isEscapedAt(text, match.index)) return false;
        const { body, displayMode } = getMathSegmentDetails(segment);
        if (!body.trim()) return false;
        const following = text[match.index + segment.length] || '';
        if (singleDollar && /^\d/.test(body.trim()) && /^\d/.test(following)) return false;
      const normalized = getMathSegmentDetails(normalizeMathBackslashes(segment)).body;
      if (hasUnresolvedDoubledBackslash(normalized)) return false;
      const segmentCacheKey =
        `${macroRev}\u0000${displayMode ? 'd' : 'i'}\u0000${allowUndefinedCommands ? 'u' : 's'}\u0000${normalized}`;
      const cachedValidation = getCachedSegmentValidation(segmentCacheKey);
      const validation = cachedValidation !== undefined
        ? { ok: cachedValidation }
        : allowUndefinedCommands
          ? validateWithLiteralUnknownCommands(normalized, { displayMode })
          : validateLatex(normalized, { displayMode });
      if (cachedValidation === undefined) setCachedSegmentValidation(segmentCacheKey, validation.ok);
      if (!validation.ok) return false;
        ranges.push({ start: match.index, end: match.index + segment.length });
        found = true;
      }
      if (!found) return false;
      let rangeIndex = 0;
      for (let i = 0; i < text.length; i++) {
        while (ranges[rangeIndex]?.end <= i) rangeIndex++;
        const range = ranges[rangeIndex];
        if (range && i >= range.start && i < range.end) { i = range.end - 1; continue; }
        if (text[i] === '$' && !isEscapedAt(text, i)) return false;
        if (text[i] === '\\' && ['(', '['].includes(text[i + 1]) && !isEscapedAt(text, i)) return false;
      }
      return true;
    })();

    VALIDATION_CACHE.set(cacheKey, result);
    if (VALIDATION_CACHE.size > VALIDATION_CACHE_LIMIT) {
      const firstKey = VALIDATION_CACHE.keys().next().value;
      VALIDATION_CACHE.delete(firstKey);
    }
    return result;
  }

  function getCacheStats() {
    return {
      validationEntries: VALIDATION_CACHE.size,
      segmentEntries: SEGMENT_VALIDATION_CACHE.size,
      knownCommands: KNOWN_LATEX_COMMAND_CACHE.size,
      limit: VALIDATION_CACHE_LIMIT
    };
  }

  globalThis.ELMMathFixerCore = {
    validateWithLiteralUnknownCommands,
    normalizePairedEscapedSetBraces,
    normalizeMathBackslashes,
    normalizeEscapedLatexText,
    normalizeCodeBlockLatexLayer,
    unwrapEscapedLatexLayer,
    normalizeMathDelimiterWhitespace,
    protectMathBoundaryWhitespace,
    isEscapedAt,
    getMathSegmentDetails,
    isSafeMixedTextMath,
    getCacheStats
  };
})();
