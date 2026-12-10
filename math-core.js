(function () {
  'use strict';

  const MULTILINE_MATH_ENVIRONMENTS = new Set([
    'align', 'aligned', 'alignedat', 'alignat', 'array', 'bmatrix', 'Bmatrix',
    'cases', 'CD', 'darray', 'dcases', 'drcases', 'flalign', 'gather',
    'gathered', 'matrix', 'multline', 'pmatrix', 'rcases', 'smallmatrix',
    'split', 'subarray', 'Vmatrix', 'vmatrix'
  ]);
  const MULTILINE_IMPLYING_COMMANDS = new Set(['substack']);
  const CONTAINER_SELECTOR = 'markdown, .markdown, .markdown-container, .response-ai, .message-content';
  const HIDDEN_BACKUP_SELECTOR = '.elm-math-full-original, .elm-math-hidden-original, .elm-math-split-original, .elm-math-local-original, .elm-math-native-brace-original, .elm-math-code-original';
  const FULL_EXCLUDE_SELECTOR = '.elm-math-full-original, .elm-math-full-rendered, .elm-math-full-block, .elm-math-full-hidden, .elm-math-full-doc';
  const FAST_RENDERED_SELECTOR = '.elm-math-rescued-code-rendered, .elm-math-rescued-wrapper, .elm-math-rescued-block, .elm-math-local-rendered, .elm-math-native-brace-repair';
  const MATH_SEGMENT_PATTERN_SOURCE = '\\$\\$[\\s\\S]*?\\$\\$|\\\\\\[(?:\\\\[\\s\\S]|[^\\\\])*?\\\\\\]|\\\\\\((?:\\\\[\\s\\S]|[^\\\\])*?\\\\\\)|\\$(?!\\$)(?:\\\\.|[^$\\\\\\r\\n])+?\\$';
  const RAW_MATH_SEGMENT_SOURCE = '\\$\\$[\\s\\S]*?\\$\\$|\\\\\\([\\s\\S]*?\\\\\\)|\\\\\\[[\\s\\S]*?\\\\\\]|\\$(?!\\$)[^$\\r\\n]+?\\$';
  const MD_ESCAPE_RE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;
  const ROW_BREAK_DIMEN_RE = /^\[[ \t]*[+-]?(?:\d+(?:\.\d*)?|\.\d+)[ \t]*(?:pt|pc|in|bp|cm|mm|dd|cc|sp|ex|em|mu)[ \t]*\]/;
  const VALIDATION_CACHE_LIMIT = 500;

  const MULTILINE_IMPLYING_PATTERNS = Array.from(MULTILINE_IMPLYING_COMMANDS).map((name) => ({
    needle: `\\${name}{`,
    pattern: new RegExp(`\\\\${name}\\{`, 'g')
  }));
  const MIXED_TEXT_MATH_RE = new RegExp(MATH_SEGMENT_PATTERN_SOURCE, 'g');
  const DELIM_TRIM_MATH_RE = new RegExp(MATH_SEGMENT_PATTERN_SOURCE, 'g');
  const BOUNDARY_WS_MATH_RE = new RegExp(MATH_SEGMENT_PATTERN_SOURCE, 'g');
  const CMD_STICKY_RE = /[A-Za-z]+/y;
  const ENV_ALL_RE = /\\(begin|end)\{([^{}]+)\}/g;
  const ENV_UNESCAPED_RE = /(?<!\\)\\(begin|end)\{([^{}]+)\}/g;

  function createLruCache(limit) {
    const map = new Map();
    return {
      get(key) {
        if (!map.has(key)) return undefined;
        const cached = map.get(key);
        map.delete(key);
        map.set(key, cached);
        return cached;
      },
      set(key, value) {
        map.set(key, value);
        if (map.size > limit) {
          map.delete(map.keys().next().value);
        }
      },
      clear() {
        map.clear();
      },
      get size() {
        return map.size;
      }
    };
  }

  const KNOWN_LATEX_COMMAND_CACHE = createLruCache(VALIDATION_CACHE_LIMIT);
  const VALIDATION_CACHE = createLruCache(VALIDATION_CACHE_LIMIT);
  const SEGMENT_VALIDATION_CACHE = createLruCache(VALIDATION_CACHE_LIMIT);
  const LITERAL_VALIDATION_CACHE = createLruCache(VALIDATION_CACHE_LIMIT);
  const STRICT_FN_IDS = new WeakMap();
  let nextStrictFnId = 1;
  let lastValidationMacroRev = -1;
  let lastLiteralRenderFn = null;
  let lastLiteralMacroRev = -1;
  let lastLiteralMacroRef = null;

  const EMPTY_MACROS = Object.freeze({});

  function getUserMacrosReadonly() {
    try {
      const settings = globalThis.ELMMathFixerSettings;
      if (!settings) return EMPTY_MACROS;
      if (typeof settings.getActiveMacroMapReadonly === 'function') {
        return settings.getActiveMacroMapReadonly() || EMPTY_MACROS;
      }
      return settings.getActiveMacroMap?.() || EMPTY_MACROS;
    } catch {
      return EMPTY_MACROS;
    }
  }

  function getUserMacros() {
    return { ...getUserMacrosReadonly() };
  }

  function getMacroRevision() {
    try {
      return globalThis.ELMMathFixerSettings?.getMacroRevision?.() || 0;
    } catch {
      return 0;
    }
  }

  function runKatexValidation(renderer, source, options, macrosCopy) {
    try {
      // Validation only needs the success/failure boolean, which is decided at
      // parse time. Skipping the HTML tree build (output: 'mathml') is ~8x
      // faster and empirically throws identically across output modes.
      renderer.renderToString(source, {
        throwOnError: true,
        strict: 'error',
        output: 'mathml',
        maxExpand: 100,
        ...options,
        macros: macrosCopy
      });
      return { ok: true, error: null };
    } catch (error) {
      return { ok: false, error };
    }
  }

  function validateLatex(source, options = {}) {
    const renderer = globalThis.katex;
    if (!renderer || typeof renderer.renderToString !== 'function') {
      return { ok: false, error: null };
    }
    const macros = { ...getUserMacrosReadonly(), ...(options.macros || {}) };
    return runKatexValidation(renderer, source, options, macros);
  }

  function getUndefinedCommand(error) {
    return String(error?.message || '').match(/Undefined control sequence:\s*(\\[A-Za-z]+)/)?.[1] || null;
  }

  function literalUnknownCommandMacro(command) {
    return `\\mathord{\\backslash\\mathrm{${command.slice(1)}}}`;
  }

  function isCacheableLiteralOptions(options, initialMacros) {
    if (initialMacros && Object.keys(initialMacros).length > 0) return false;
    if (!options) return true;
    if (options.macros && Object.keys(options.macros).length > 0) return false;
    for (const key in options) {
      if (
        Object.prototype.hasOwnProperty.call(options, key) &&
        key !== 'displayMode' &&
        key !== 'strict' &&
        key !== 'maxExpand' &&
        key !== 'initialCommand'
      ) {
        return false;
      }
    }
    return true;
  }

  function getStrictCacheId(strict) {
    if (strict === undefined) return 'u';
    if (typeof strict === 'function') {
      let id = STRICT_FN_IDS.get(strict);
      if (!id) {
        id = nextStrictFnId++;
        STRICT_FN_IDS.set(strict, id);
      }
      return `f:${id}`;
    }
    return `v:${String(strict)}`;
  }

  function validateWithLiteralUnknownCommands(source, options = {}, initialMacros = {}) {
    const renderer = globalThis.katex;
    const renderFn = typeof renderer?.renderToString === 'function' ? renderer.renderToString : null;
    const settings = globalThis.ELMMathFixerSettings;
    const readonlyMap = getUserMacrosReadonly();
    const canCache = Boolean(
      renderFn &&
      (!settings || typeof settings.getActiveMacroMapReadonly === 'function') &&
      isCacheableLiteralOptions(options, initialMacros)
    );
    let cacheKey = null;
    if (canCache) {
      const macroRev = getMacroRevision();
      if (
        renderFn !== lastLiteralRenderFn ||
        macroRev !== lastLiteralMacroRev ||
        readonlyMap !== lastLiteralMacroRef
      ) {
        LITERAL_VALIDATION_CACHE.clear();
        lastLiteralRenderFn = renderFn;
        lastLiteralMacroRev = macroRev;
        lastLiteralMacroRef = readonlyMap;
      }
      const displayKey = options?.displayMode ? '1' : '0';
      const maxExpandKey = options?.maxExpand !== undefined ? String(options.maxExpand) : '100';
      cacheKey = `${displayKey}\u0000${getStrictCacheId(options?.strict)}\u0000${maxExpandKey}\u0000${source}`;
      const hit = LITERAL_VALIDATION_CACHE.get(cacheKey);
      if (hit !== undefined) {
        return {
          ok: hit.ok,
          macros: { ...hit.macros },
          ...(hit.ok ? {} : { error: hit.error })
        };
      }
    }

    const macros = { ...readonlyMap, ...(options.macros || {}), ...initialMacros };
    if (
      typeof options?.initialCommand === 'string' &&
      /^\\[A-Za-z]+$/.test(options.initialCommand) &&
      !macros[options.initialCommand]
    ) {
      macros[options.initialCommand] = literalUnknownCommandMacro(options.initialCommand);
    }
    if (!renderFn) {
      return { ok: false, macros, error: null };
    }
    for (let attempt = 0; attempt < 16; attempt++) {
      const result = runKatexValidation(renderer, source, { maxExpand: 100, ...options }, { ...macros });
      if (result.ok) {
        if (cacheKey !== null) {
          LITERAL_VALIDATION_CACHE.set(cacheKey, { ok: true, macros: { ...macros }, error: null });
        }
        return { ok: true, macros };
      }
      const command = getUndefinedCommand(result.error);
      if (!command || macros[command]) {
        if (cacheKey !== null) {
          LITERAL_VALIDATION_CACHE.set(cacheKey, { ok: false, macros: { ...macros }, error: result.error });
        }
        return { ok: false, macros, error: result.error };
      }
      macros[command] = literalUnknownCommandMacro(command);
    }
    const overflowErr = new Error('too many undefined control sequences');
    if (cacheKey !== null) {
      LITERAL_VALIDATION_CACHE.set(cacheKey, { ok: false, macros: { ...macros }, error: overflowErr });
    }
    return { ok: false, macros, error: overflowErr };
  }

  function isMultilineMathEnvironment(name) {
    return MULTILINE_MATH_ENVIRONMENTS.has(name.replace(/\*$/, ''));
  }

  function isKnownLatexCommand(command) {
    const full = '\\' + command;
    const settings = globalThis.ELMMathFixerSettings;
    if (settings && typeof settings.hasActiveMacro === 'function') {
      if (settings.hasActiveMacro(full)) return true;
    } else if (Object.prototype.hasOwnProperty.call(getUserMacrosReadonly(), full)) {
      return true;
    }
    if (!globalThis.katex?.renderToString) return false;
    const cached = KNOWN_LATEX_COMMAND_CACHE.get(command);
    if (cached !== undefined) return cached;
    const result = validateLatex(full, { strict: 'ignore' });
    const known = result.ok ||
      Boolean(result.error && !String(result.error.message).includes('Undefined control sequence'));
    KNOWN_LATEX_COMMAND_CACHE.set(command, known);
    return known;
  }

  function collectMultilineEnvIntervals(source, unescapedOnly = false) {
    const pattern = unescapedOnly ? ENV_UNESCAPED_RE : ENV_ALL_RE;
    pattern.lastIndex = 0;
    const intervals = [];
    const stack = [];
    let multilineDepth = 0;
    let intervalStart = 0;
    let match;
    while ((match = pattern.exec(source)) !== null) {
      const command = match[1];
      const name = match[2];
      if (command === 'begin') {
        stack.push(name);
        if (isMultilineMathEnvironment(name)) {
          if (multilineDepth === 0) intervalStart = match.index + 1;
          multilineDepth++;
        }
      } else {
        const index = stack.lastIndexOf(name);
        if (index !== -1) {
          const removed = stack.splice(index, 1)[0];
          if (isMultilineMathEnvironment(removed)) {
            multilineDepth--;
            if (multilineDepth === 0) {
              intervals.push([intervalStart, match.index + 1]);
            }
          }
        }
      }
    }
    if (multilineDepth > 0) {
      intervals.push([intervalStart, source.length + 1]);
    }
    return intervals;
  }

  function isInsideIntervals(intervals, offset) {
    for (let i = 0; i < intervals.length; i++) {
      const pair = intervals[i];
      if (offset < pair[0]) return false;
      if (offset < pair[1]) return true;
    }
    return false;
  }

  function normalizePairedEscapedSetBraces(source) {
    if (!source || !source.includes('\\\\')) return source;
    const openStack = [];
    const replaceAt = new Set();
    let envIntervals = null;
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
        if (envIntervals === null) envIntervals = collectMultilineEnvIntervals(source, false);
        if (!isInsideIntervals(envIntervals, start)) {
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

  function normalizeLatexBackslashes(source) {
    if (!source || !source.includes('\\\\')) return source;
    const impliedIntervals = collectMultilineImpliedIntervals(source);
    let envIntervals = null;
    const commands = source.replace(
      /(?<!\\)\\{2}(?=([A-Za-z]+))/g,
      (slashes, command, offset) => {
        if (envIntervals === null) envIntervals = collectMultilineEnvIntervals(source, true);
        if (
          isInsideIntervals(envIntervals, offset) ||
          isInsideIntervals(impliedIntervals, offset)
        ) {
          return slashes;
        }
        return isKnownLatexCommand(command) ? '\\' : slashes;
      }
    );
    return normalizePairedEscapedSetBraces(commands);
  }

  function unwrapEscapedLatexLayer(source, options = {}) {
    if (!source || !source.includes('\\\\')) return source;
    const runs = [];
    let knownCommands = 0;
    for (let i = 0; i < source.length;) {
      if (source[i] !== '\\') { i++; continue; }
      const start = i;
      while (source[i] === '\\') i++;
      const length = i - start;
      runs.push({ start, length });
      if (length === 2) {
        CMD_STICKY_RE.lastIndex = i;
        const cmdMatch = CMD_STICKY_RE.exec(source);
        if (cmdMatch && isKnownLatexCommand(cmdMatch[0])) knownCommands++;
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
    const parsed = parseDelimitedMath(candidate);
    let displayMode = parsed ? parsed.displayMode : Boolean(options.displayMode);
    const validationSource = parsed ? parsed.body : candidate;
    if (/\\begin\{(?:align|alignat|flalign|gather|multline|equation)\*?\}/.test(validationSource)) {
      displayMode = true;
    }
    return validateWithLiteralUnknownCommands(validationSource, { displayMode }).ok ? candidate : source;
  }

  function collectMultilineImpliedIntervals(source) {
    const intervals = [];
    for (let p = 0; p < MULTILINE_IMPLYING_PATTERNS.length; p++) {
      const { needle, pattern } = MULTILINE_IMPLYING_PATTERNS[p];
      if (!source.includes(needle)) continue;
      pattern.lastIndex = 0;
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
    if (intervals.length > 1) intervals.sort((a, b) => a[0] - b[0]);
    return intervals;
  }

  function hasUnresolvedDoubledBackslash(source) {
    if (!source || !source.includes('\\\\')) return false;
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
        if (!isInsideIntervals(impliedIntervals, offset + run.index)) return true;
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
    if (!text || !text.includes('\\\\')) return text;
    const pattern = /\\{2,}\[[\s\S]*?\\{2,}\]|\\{2,}\([\s\S]*?\\{2,}\)|\$\$[\s\S]*?\$\$|\\\[(?:\\[\s\S]|[^\\])*?\\\]|\\\((?:\\[\s\S]|[^\\])*?\\\)|\$(?:\\.|[^$\\\r\n])*?\$/g;
    return text.replace(pattern, (segment) => {
      if (!segment.includes('\\\\')) return segment;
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
    if (!text || !text.includes('\\\\')) return text;
    return normalizeLatexBackslashes(normalizeMathBackslashes(text));
  }

  function normalizeCodeBlockLatexLayer(text) {
    if (!text || !text.includes('\\\\')) return text;
    const impliedIntervals = collectMultilineImpliedIntervals(text);
    let envIntervals = null;
    const commandsFixed = text.replace(
      /(?<!\\)((?:\\{2})+)(?=[A-Za-z\[\]\(\)\{\}])/g,
      (match, slashes, offset) => {
        if (slashes.length === 2) {
          if (envIntervals === null) envIntervals = collectMultilineEnvIntervals(text, true);
          if (
            ROW_BREAK_DIMEN_RE.test(text.slice(offset + 2)) ||
            isInsideIntervals(envIntervals, offset) ||
            isInsideIntervals(impliedIntervals, offset)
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

  function hasPotentialMathDelimiter(text) {
    return typeof text === 'string' && (text.includes('$') || text.includes('\\(') || text.includes('\\['));
  }

  function normalizeMathDelimiterWhitespace(text) {
    if (!hasPotentialMathDelimiter(text)) return text;
    DELIM_TRIM_MATH_RE.lastIndex = 0;
    return text.replace(DELIM_TRIM_MATH_RE, (segment) => {
      const length = segment.startsWith('$') && !segment.startsWith('$$') ? 1 : 2;
      return `${segment.slice(0, length)}${safeTrimMathBody(segment.slice(length, -length))}${segment.slice(-length)}`;
    });
  }

  function protectMathBoundaryWhitespace(text) {
    if (!hasPotentialMathDelimiter(text)) return text;
    BOUNDARY_WS_MATH_RE.lastIndex = 0;
    let characters = null;
    let match;
    while ((match = BOUNDARY_WS_MATH_RE.exec(text)) !== null) {
      const before = match.index - 1;
      const after = match.index + match[0].length;
      const bChar = before >= 0 ? (characters ? characters[before] : text[before]) : '';
      const aChar = after < text.length ? (characters ? characters[after] : text[after]) : '';
      if (bChar === ' ' || bChar === '\t') {
        if (!characters) characters = text.split('');
        characters[before] = '\u00a0';
      }
      if (aChar === ' ' || aChar === '\t') {
        if (!characters) characters = text.split('');
        characters[after] = '\u00a0';
      }
    }
    return characters ? characters.join('') : text;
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
    if (!hasPotentialMathDelimiter(text)) return false;
    if (!globalThis.katex?.renderToString) return false;
    const { allowUndefinedCommands = false } = options;
    const macroRev = getMacroRevision();
    if (macroRev !== lastValidationMacroRev) {
      VALIDATION_CACHE.clear();
      SEGMENT_VALIDATION_CACHE.clear();
      lastValidationMacroRev = macroRev;
    }
    const cacheKey = `${macroRev}\u0000${text}\u0000${allowUndefinedCommands ? '1' : '0'}`;
    const cachedResult = VALIDATION_CACHE.get(cacheKey);
    if (cachedResult !== undefined) return cachedResult;

    const result = (() => {
      MIXED_TEXT_MATH_RE.lastIndex = 0;
      const ranges = [];
      let found = false;
      let match;
      while ((match = MIXED_TEXT_MATH_RE.exec(text)) !== null) {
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
        const cachedValidation = SEGMENT_VALIDATION_CACHE.get(segmentCacheKey);
        const validation = cachedValidation !== undefined
          ? { ok: cachedValidation }
          : allowUndefinedCommands
            ? validateWithLiteralUnknownCommands(normalized, { displayMode })
            : validateLatex(normalized, { displayMode });
        if (cachedValidation === undefined) SEGMENT_VALIDATION_CACHE.set(segmentCacheKey, validation.ok);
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
    return result;
  }

  function isConnectedSafe(node) {
    try {
      return Boolean(node && node.isConnected);
    } catch {
      return false;
    }
  }

  function isSimpleSelectorList(selector) {
    const parts = selector.split(',');
    for (let i = 0; i < parts.length; i++) {
      if (/[\s>+~]/.test(parts[i].trim())) return false;
    }
    return true;
  }

  function collectTextExcludingWalker(el, selector) {
    const chunks = [];
    const visit = (node) => {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        const type = child.nodeType;
        if (type === 3 || type === 4) {
          if (child.nodeValue) chunks.push(child.nodeValue);
        } else if (type === 1) {
          if (typeof child.matches === 'function' && child.matches(selector)) continue;
          visit(child);
        }
      }
    };
    visit(el);
    return chunks.join('');
  }

  function getTextExcluding(el, selector, options = {}) {
    if (!el) return '';
    const { rethrow = false, fallbackOnError } = options;
    try {
      if (selector && typeof el.querySelector === 'function' && el.querySelector(selector)) {
        if ('firstChild' in el && isSimpleSelectorList(selector)) {
          return collectTextExcludingWalker(el, selector);
        }
        if (typeof el.cloneNode === 'function') {
          const clone = el.cloneNode(true);
          clone.querySelectorAll?.(selector).forEach((node) => node.remove());
          return clone.textContent || '';
        }
      }
      return el.textContent || '';
    } catch (error) {
      if (rethrow) throw error;
      return fallbackOnError !== undefined ? fallbackOnError : (el.textContent || '');
    }
  }

  function getPreviewText(el, selector = HIDDEN_BACKUP_SELECTOR, maxLen = 16) {
    if (!el || maxLen === 0) return '';
    if (
      maxLen > 0 &&
      'firstChild' in el &&
      (!selector || (typeof el.querySelector === 'function' && isSimpleSelectorList(selector)))
    ) {
      try {
        let out = '';
        let pendingSpace = false;
        let done = false;
        const pushStr = (s) => {
          for (let i = 0; i < s.length; i++) {
            const ch = s[i];
            if (/\s/.test(ch)) {
              if (out.length > 0) pendingSpace = true;
            } else {
              if (pendingSpace) {
                out += ' ';
                pendingSpace = false;
                if (out.length >= maxLen) {
                  done = true;
                  return;
                }
              }
              out += ch;
              if (out.length >= maxLen) {
                done = true;
                return;
              }
            }
          }
        };
        const visit = (node) => {
          for (let child = node.firstChild; child && !done; child = child.nextSibling) {
            const type = child.nodeType;
            if (type === 3 || type === 4) {
              if (child.nodeValue) pushStr(child.nodeValue);
            } else if (type === 1) {
              if (selector && typeof child.matches === 'function' && child.matches(selector)) continue;
              visit(child);
            }
          }
        };
        visit(el);
        return out;
      } catch {
        return '';
      }
    }
    return String(getTextExcluding(el, selector, { fallbackOnError: '' }))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function stripMarkdownSyntax(text, options = {}) {
    const { stripBoundaryEmphasis = false } = options;
    const lines = String(text || '').split(/\r?\n/).map((line) => {
      let s = line.replace(/^\s*(?:>\s?)+/, '');
      if (/^\s*#{1,6}\s+/.test(s)) {
        s = s.replace(/^\s*#{1,6}\s+/, '').replace(/\s+#+\s*$/, '');
      } else if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(s)) {
        s = s.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '');
      } else if (/^\s*([*_-])\1{2,}\s*$/.test(s) || /^\s*={3,}\s*$/.test(s)) {
        s = '';
      } else if (/^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(s)) {
        s = '';
      }
      if (/^\s*\|.*\|\s*$/.test(s)) {
        s = s.replace(/\|/g, ' ');
      }
      return s;
    });
    let s = lines.join('\n');
    s = s.replace(/!\[([^\]]*)\]\([^)\n]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)\n]*\)/g, '$1');
    s = s.replace(/<(https?:\/\/[^<>\s]+)>/g, '$1');
    s = s.replace(/`+/g, '');
    s = s.replace(/\*\*(.+?)\*\*/g, '$1');
    s = s.replace(/__(.+?)__/g, '$1');
    s = s.replace(/~~(.+?)~~/g, '$1');
    s = s.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '$1');
    s = s.replace(/(?<![A-Za-z0-9_])_([^_\n]+?)_(?![A-Za-z0-9_])/g, '$1');
    s = s.replace(/(?<!\\)\*\*/g, '');
    s = s.replace(/(?<!\\)~~/g, '');
    if (stripBoundaryEmphasis) {
      s = s.replace(/(^|\s)__(?=\S)/g, '$1').replace(/(?<=\S)__(?=$|[\s.,;:!?，。；：！？）)])/g, '');
      s = s.replace(/^\s*\*(?=\S)/, '').replace(/(?<=\S)\*\s*$/, '');
    }
    return s.replace(MD_ESCAPE_RE, '$1');
  }

  function parseDelimitedMath(text) {
    const s = String(text ?? '');
    if (/^\$\$[\s\S]+\$\$$/.test(s) || /^\\\[[\s\S]+\\\]$/.test(s)) {
      return { body: s.slice(2, -2), displayMode: true, singleDollar: false };
    }
    if (/^\\\([\s\S]+\\\)$/.test(s)) {
      return { body: s.slice(2, -2), displayMode: false, singleDollar: false };
    }
    if (/^\$(?!\$)[^$\r\n]+\$$/.test(s)) {
      return { body: s.slice(1, -1), displayMode: false, singleDollar: true };
    }
    return null;
  }

  function isBenignKatexError(node) {
    const message = String(node?.getAttribute?.('title') || node?.textContent || '');
    return /Undefined control sequence/.test(message);
  }

  function renderMathInto(el) {
    el.normalize();
    const doc = el.ownerDocument || globalThis.document;
    const showText = (globalThis.NodeFilter && globalThis.NodeFilter.SHOW_TEXT) || 4;
    const walker = doc.createTreeWalker(el, showText);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) textNodes.push(node);
    textNodes.forEach((textNode) => {
      const normalized = protectMathBoundaryWhitespace(
        normalizeEscapedLatexText(textNode.textContent || '')
      );
      if (normalized !== textNode.textContent) textNode.textContent = normalized;
    });
    const macros = getUserMacrosReadonly();
    globalThis.renderMathInElement(el, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '\\[', right: '\\]', display: true },
        { left: '\\(', right: '\\)', display: false },
        { left: '$', right: '$', display: false }
      ],
      throwOnError: false,
      macros: { ...macros },
      maxExpand: 100
    });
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
    CONTAINER_SELECTOR,
    HIDDEN_BACKUP_SELECTOR,
    FULL_EXCLUDE_SELECTOR,
    FAST_RENDERED_SELECTOR,
    MATH_SEGMENT_PATTERN_SOURCE,
    RAW_MATH_SEGMENT_SOURCE,
    MD_ESCAPE_RE,
    getUserMacros,
    getUserMacrosReadonly,
    isConnectedSafe,
    getTextExcluding,
    getPreviewText,
    stripMarkdownSyntax,
    parseDelimitedMath,
    isBenignKatexError,
    renderMathInto,
    validateWithLiteralUnknownCommands,
    normalizePairedEscapedSetBraces,
    normalizeMathBackslashes,
    normalizeEscapedLatexText,
    normalizeCodeBlockLatexLayer,
    unwrapEscapedLatexLayer,
    normalizeMathDelimiterWhitespace,
    isEscapedAt,
    hasPotentialMathDelimiter,
    getMathSegmentDetails,
    isSafeMixedTextMath,
    getCacheStats
  };
})();
