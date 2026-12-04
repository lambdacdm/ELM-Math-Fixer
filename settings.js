(function () {
  'use strict';

  const STORAGE_KEY = 'elmMathFixerSettings';
  const MAX_MACRO_EXPANSION_LENGTH = 500;
  const MAX_MACROS_COUNT = 200;

  const DEFAULT_SETTINGS = Object.freeze({
    repairMode: 'auto',
    topBarControl: 'switch',
    userCopyButton: true,
    userCopyMode: 'follow',
    selectionCopyTex: true,
    selectionCopyMode: 'follow',
    selectionCopyDelimiters: 'dollar',
    macros: []
  });

  function sanitizeRepairMode(value) {
    const str = String(value || '').toLowerCase();
    if (str === 'lite' || str === 'fast') return 'lite';
    if (str === 'raw') return 'raw';
    if (str === 'auto' || str === 'full') return 'auto';
    return DEFAULT_SETTINGS.repairMode;
  }

  const DEMO_MACROS = Object.freeze([
    Object.freeze({ name: '\\R', expansion: '\\mathbb{R}' }),
    Object.freeze({ name: '\\Q', expansion: '\\mathbb{Q}' }),
    Object.freeze({ name: '\\Z', expansion: '\\mathbb{Z}' }),
    Object.freeze({ name: '\\C', expansion: '\\mathbb{C}' })
  ]);

  const RESERVED_COMMANDS = new Set([
    '\\def',
    '\\gdef',
    '\\edef',
    '\\xdef',
    '\\let',
    '\\futurelet',
    '\\global',
    '\\long',
    '\\expandafter',
    '\\newcommand',
    '\\renewcommand',
    '\\providecommand',
    '\\DeclareMathOperator'
  ]);

  const builtinCommandCache = new Map();
  const macroProbeCache = new Map();
  const MACRO_PROBE_CACHE_LIMIT = 500;
  const MACRO_DEF_PRIMITIVE_RE = /\\(?:g?def|e?def|xdef|let|global|newcommand|renewcommand|providecommand)\b/;
  const listeners = new Set();

  let memoryStorageFallback = null;
  let cachedSettings = null;
  let cachedDiagnostics = null;
  let cachedActiveMap = Object.freeze({});
  let cachedActiveSignature = '';
  let macroRevision = 0;
  let lastProbeKatexFn = null;
  let lastValidatedKatexFn = undefined;

  function makeId() {
    return 'm_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  function normalizeMacroName(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    return /^[A-Za-z]+$/.test(trimmed) ? '\\' + trimmed : trimmed;
  }

  function countMacroArgs(expansion) {
    const text = String(expansion || '');
    let maxArg = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\\') {
        i++;
        continue;
      }
      if (text[i] === '#') {
        const next = text[i + 1];
        if (next >= '1' && next <= '9') {
          const n = Number(next);
          if (n > maxArg) maxArg = n;
          i++;
        } else if (next === '#') {
          i++;
        }
      }
    }
    return maxArg;
  }

  function isBuiltinKatexCommand(command) {
    const name = normalizeMacroName(command);
    if (!/^\\[A-Za-z]+$/.test(name)) return false;
    const katex = globalThis.katex;
    if (!katex || typeof katex.renderToString !== 'function') return false;
    if (builtinCommandCache.has(name)) return builtinCommandCache.get(name);
    let builtin = false;
    try {
      katex.renderToString(name, {
        throwOnError: true,
        strict: 'ignore',
        output: 'mathml'
      });
      builtin = true;
    } catch (error) {
      const msg = String(error?.message || error || '');
      builtin = !msg.includes('Undefined control sequence');
    }
    builtinCommandCache.set(name, builtin);
    return builtin;
  }

  function extractCommandRefs(expansion) {
    const text = String(expansion || '');
    const refs = new Set();
    let i = 0;
    while (i < text.length) {
      if (text[i] === '\\') {
        if (i + 1 < text.length && /[A-Za-z]/.test(text[i + 1])) {
          let j = i + 1;
          while (j < text.length && /[A-Za-z]/.test(text[j])) j++;
          refs.add(text.slice(i, j));
          i = j;
          continue;
        }
        i += 2;
        continue;
      }
      i++;
    }
    return refs;
  }

  function detectMacroCycles(entries) {
    const graph = new Map();
    const defined = new Set();
    for (const entry of entries) {
      if (entry.enabled && /^\\[A-Za-z]+$/.test(entry.name) && !RESERVED_COMMANDS.has(entry.name) && !defined.has(entry.name)) {
        defined.add(entry.name);
        graph.set(entry.name, []);
      }
    }
    for (const entry of entries) {
      if (!entry.enabled || !graph.has(entry.name)) continue;
      // Avoid overwriting the primary entry's edges if duplicate name exists.
      if (graph.get(entry.name).length > 0) continue;
      const refs = extractCommandRefs(entry.expansion);
      const edges = [];
      for (const ref of refs) {
        if (defined.has(ref)) edges.push(ref);
      }
      graph.set(entry.name, edges);
    }

    const cycleNodes = new Set();
    let nextIndex = 0;
    const indices = new Map();
    const lowlink = new Map();
    const stack = [];
    const onStack = new Set();

    function strongConnect(node) {
      indices.set(node, nextIndex);
      lowlink.set(node, nextIndex);
      nextIndex++;
      stack.push(node);
      onStack.add(node);

      const neighbors = graph.get(node) || [];
      for (const next of neighbors) {
        if (!indices.has(next)) {
          strongConnect(next);
          lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(next)));
        } else if (onStack.has(next)) {
          lowlink.set(node, Math.min(lowlink.get(node), indices.get(next)));
        }
      }

      if (lowlink.get(node) === indices.get(node)) {
        const component = [];
        while (true) {
          const member = stack.pop();
          onStack.delete(member);
          component.push(member);
          if (member === node) break;
        }
        if (component.length > 1 || (graph.get(node) || []).includes(node)) {
          for (const member of component) cycleNodes.add(member);
        }
      }
    }

    for (const node of graph.keys()) {
      if (!indices.has(node)) strongConnect(node);
    }
    return cycleNodes;
  }

  function cleanKatexError(error) {
    return String(error?.message || error || 'Invalid macro')
      .replace(/^KaTeX parse error:\s*/i, '')
      .trim();
  }

  function hasUnescapedPercent(str) {
    const text = String(str || '');
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '%') continue;
      let backslashes = 0;
      for (let j = i - 1; j >= 0 && text[j] === '\\'; j--) backslashes++;
      if (backslashes % 2 === 0) return true;
    }
    return false;
  }

  function sanitizeMacroEntry(rawEntry) {
    const obj = rawEntry && typeof rawEntry === 'object' ? rawEntry : {};
    return {
      id: typeof obj.id === 'string' && obj.id ? obj.id : makeId(),
      name: normalizeMacroName(obj.name),
      expansion: String(obj.expansion ?? ''),
      enabled: obj.enabled !== false
    };
  }

  function validateMacros(rawList) {
    const list = Array.isArray(rawList) ? rawList.slice(0, MAX_MACROS_COUNT).map(sanitizeMacroEntry) : [];
    const seenEnabled = new Set();
    const preliminary = list.map((entry) => {
      const argCount = countMacroArgs(entry.expansion);
      const overridesBuiltin = /^\\[A-Za-z]+$/.test(entry.name) ? isBuiltinKatexCommand(entry.name) : false;
      let valid = true;
      let error = null;

      if (!entry.name) {
        valid = false;
        error = 'Command name is required (e.g. \\PL)';
      } else if (!/^\\[A-Za-z]+$/.test(entry.name)) {
        valid = false;
        error = 'Command must start with \\ followed by letters only';
      } else if (RESERVED_COMMANDS.has(entry.name)) {
        valid = false;
        error = 'Reserved LaTeX command cannot be redefined';
      } else if (!entry.expansion.trim()) {
        valid = false;
        error = 'Expansion cannot be empty';
      } else if (entry.expansion.length > MAX_MACRO_EXPANSION_LENGTH) {
        valid = false;
        error = `Expansion exceeds ${MAX_MACRO_EXPANSION_LENGTH} characters`;
      } else if (hasUnescapedPercent(entry.expansion)) {
        valid = false;
        error = 'Unescaped % in macro expansion acts as a LaTeX comment (use \\% for a literal percent)';
      } else if (entry.enabled) {
        if (seenEnabled.has(entry.name)) {
          valid = false;
          error = 'Duplicate command name';
        } else {
          seenEnabled.add(entry.name);
        }
      }

      return {
        ...entry,
        argCount,
        overridesBuiltin,
        valid,
        error
      };
    });

    const cycleNodes = detectMacroCycles(
      preliminary.filter((item) => item.enabled && item.valid)
    );
    for (const item of preliminary) {
      if (item.enabled && item.valid && cycleNodes.has(item.name)) {
        item.valid = false;
        item.error = 'Recursive macro definition detected';
      }
    }

    const katex = globalThis.katex;
    const renderFn = katex && typeof katex.renderToString === 'function' ? katex.renderToString : null;
    if (renderFn) {
      if (renderFn !== lastProbeKatexFn) {
        macroProbeCache.clear();
        lastProbeKatexFn = renderFn;
      }
      const probeMacro = (item, macrosMap) => {
        const args = item.argCount > 0 ? '{x}'.repeat(item.argCount) : '';
        try {
          katex.renderToString(`${item.name}${args}`, {
            throwOnError: true,
            strict: 'ignore',
            output: 'mathml',
            maxExpand: 100,
            macros: macrosMap
          });
          return null;
        } catch (error) {
          return cleanKatexError(error);
        }
      };

      const directRefs = new Map();
      const candidateMap = {};
      let builtinOverrideCount = 0;
      let worklist = [];
      for (const item of preliminary) {
        if (item.enabled && item.valid) {
          candidateMap[item.name] = item.expansion;
          directRefs.set(item, extractCommandRefs(item.expansion));
          if (item.overridesBuiltin) builtinOverrideCount++;
          worklist.push(item);
        }
      }

      const itemByName = new Map();
      for (const item of worklist) itemByName.set(item.name, item);

      const probeWithCache = (item) => {
        if (builtinOverrideCount > 0) {
          return probeMacro(item, { ...candidateMap, [item.name]: item.expansion });
        }
        // Fast transitive closure lookup via itemByName
        const visited = new Set([item.name]);
        const closure = { [item.name]: item.expansion };
        const deps = [];
        const queue = Array.from(directRefs.get(item) || extractCommandRefs(item.expansion));
        let hasDefPrimitive = MACRO_DEF_PRIMITIVE_RE.test(item.expansion);
        for (let q = 0; q < queue.length; q++) {
          const ref = queue[q];
          if (visited.has(ref)) continue;
          visited.add(ref);
          if (!Object.prototype.hasOwnProperty.call(candidateMap, ref)) continue;
          const exp = candidateMap[ref];
          closure[ref] = exp;
          deps.push(`${ref}=${exp}`);
          if (MACRO_DEF_PRIMITIVE_RE.test(exp)) hasDefPrimitive = true;
          const refItem = itemByName.get(ref);
          const subRefs = refItem ? directRefs.get(refItem) : null;
          if (subRefs) {
            for (const sub of subRefs) {
              if (!visited.has(sub)) queue.push(sub);
            }
          }
        }
        if (hasDefPrimitive) {
          return probeMacro(item, { ...candidateMap, [item.name]: item.expansion });
        }
        deps.sort();
        const cacheKey = `${item.name}\u0000${item.argCount}\u0000${item.expansion}\u0000${deps.join('\u0001')}`;
        if (macroProbeCache.has(cacheKey)) {
          return macroProbeCache.get(cacheKey);
        }
        const err = probeMacro(item, closure);
        if (macroProbeCache.size >= MACRO_PROBE_CACHE_LIMIT) macroProbeCache.clear();
        macroProbeCache.set(cacheKey, err);
        return err;
      };

      while (worklist.length > 0) {
        const removedNames = new Set();
        let removedBuiltinOverride = false;
        for (const item of worklist) {
          if (!item.enabled || !item.valid) continue;
          const err = probeWithCache(item);
          if (err !== null) {
            item.valid = false;
            item.error = err;
            delete candidateMap[item.name];
            itemByName.delete(item.name);
            if (item.overridesBuiltin) {
              builtinOverrideCount--;
              removedBuiltinOverride = true;
            }
            removedNames.add(item.name);
          }
        }
        if (removedNames.size === 0) break;
        const nextWorklist = [];
        for (const item of preliminary) {
          if (!item.enabled || !item.valid) continue;
          if (removedBuiltinOverride) {
            nextWorklist.push(item);
          } else {
            const refs = directRefs.get(item);
            if (refs) {
              for (const removed of removedNames) {
                if (refs.has(removed)) {
                  nextWorklist.push(item);
                  break;
                }
              }
            }
          }
        }
        worklist = nextWorklist;
      }

      // Also validate disabled macros individually so users see errors before enabling.
      for (const item of preliminary) {
        if (item.enabled || !item.valid) continue;
        const err = probeWithCache(item);
        if (err !== null) {
          item.valid = false;
          item.error = err;
        }
      }
    }

    return preliminary;
  }

  function sanitizeSettings(raw) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    const macros = Array.isArray(obj.macros)
      ? obj.macros.slice(0, MAX_MACROS_COUNT).map(sanitizeMacroEntry)
      : [];
    return {
      repairMode: sanitizeRepairMode(obj.repairMode),
      topBarControl: obj.topBarControl === 'bar' ? 'bar' : DEFAULT_SETTINGS.topBarControl,
      userCopyButton: typeof obj.userCopyButton === 'boolean' ? obj.userCopyButton : DEFAULT_SETTINGS.userCopyButton,
      userCopyMode: obj.userCopyMode === 'always' ? 'always' : DEFAULT_SETTINGS.userCopyMode,
      selectionCopyTex: typeof obj.selectionCopyTex === 'boolean' ? obj.selectionCopyTex : DEFAULT_SETTINGS.selectionCopyTex,
      selectionCopyMode: obj.selectionCopyMode === 'always' ? 'always' : DEFAULT_SETTINGS.selectionCopyMode,
      selectionCopyDelimiters: obj.selectionCopyDelimiters === 'paren' ? 'paren' : DEFAULT_SETTINGS.selectionCopyDelimiters,
      macros
    };
  }

  function readRawStorage() {
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      }
    } catch {
      // Ignore storage access or parse errors; fall back below.
    }
    return memoryStorageFallback;
  }

  function writeRawStorage(settings) {
    const serialized = JSON.stringify(settings);
    memoryStorageFallback = cloneSettings(settings);
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
        localStorage.setItem(STORAGE_KEY, serialized);
      }
    } catch {
      // Ignore storage write errors (private mode / quota / node env).
    }
  }

  function buildActiveMacroSignature(map) {
    return JSON.stringify(Object.entries(map).sort((a, b) => a[0].localeCompare(b[0])));
  }

  function recomputeDiagnostics(settings, bumpRevisionOnDiff) {
    lastValidatedKatexFn = globalThis.katex?.renderToString || null;
    const items = validateMacros(settings.macros);
    const activeMap = {};
    let enabled = 0;
    let valid = 0;
    let invalid = 0;

    for (const item of items) {
      if (!item.valid) invalid++;
      if (item.enabled) {
        enabled++;
        if (item.valid) {
          valid++;
          activeMap[item.name] = item.expansion;
        }
      }
    }

    const sig = buildActiveMacroSignature(activeMap);
    if (bumpRevisionOnDiff && sig !== cachedActiveSignature) {
      macroRevision++;
    }
    cachedActiveSignature = sig;
    cachedActiveMap = Object.freeze(activeMap);
    cachedDiagnostics = {
      total: items.length,
      enabled,
      valid,
      invalid,
      items
    };
  }

  function ensureLoaded() {
    if (cachedSettings) return;
    cachedSettings = sanitizeSettings(readRawStorage());
    recomputeDiagnostics(cachedSettings, false);
  }

  function cloneGeneralSettings(settings) {
    return {
      repairMode: settings.repairMode,
      topBarControl: settings.topBarControl,
      userCopyButton: settings.userCopyButton,
      userCopyMode: settings.userCopyMode,
      selectionCopyTex: settings.selectionCopyTex,
      selectionCopyMode: settings.selectionCopyMode,
      selectionCopyDelimiters: settings.selectionCopyDelimiters
    };
  }

  function cloneSettings(settings) {
    return {
      ...cloneGeneralSettings(settings),
      macros: settings.macros.map((m) => ({ ...m }))
    };
  }

  function notifyListeners(meta) {
    for (const listener of Array.from(listeners)) {
      try {
        listener(cloneSettings(cachedSettings), meta);
      } catch {
        // Listener errors must never break settings persistence.
      }
    }
  }

  function getSettings() {
    ensureLoaded();
    return cloneSettings(cachedSettings);
  }

  function getGeneralSettings() {
    ensureLoaded();
    return cloneGeneralSettings(cachedSettings);
  }

  function updateSettings(patch) {
    ensureLoaded();
    const hasMacrosPatch = Boolean(patch && typeof patch === 'object' && Object.prototype.hasOwnProperty.call(patch, 'macros'));
    const next = sanitizeSettings({
      ...cachedSettings,
      ...(patch && typeof patch === 'object' ? patch : {})
    });
    const prevSig = cachedActiveSignature;
    cachedSettings = next;
    writeRawStorage(next);
    const currentKatexFn = globalThis.katex?.renderToString || null;
    if (hasMacrosPatch || cachedDiagnostics === null || lastValidatedKatexFn !== currentKatexFn) {
      recomputeDiagnostics(next, true);
    }
    const macrosChanged = cachedActiveSignature !== prevSig;
    notifyListeners({ macrosChanged });
    return cloneSettings(cachedSettings);
  }

  function resetGeneralSettings() {
    return updateSettings({
      repairMode: DEFAULT_SETTINGS.repairMode,
      topBarControl: DEFAULT_SETTINGS.topBarControl,
      userCopyButton: DEFAULT_SETTINGS.userCopyButton,
      userCopyMode: DEFAULT_SETTINGS.userCopyMode,
      selectionCopyTex: DEFAULT_SETTINGS.selectionCopyTex,
      selectionCopyMode: DEFAULT_SETTINGS.selectionCopyMode,
      selectionCopyDelimiters: DEFAULT_SETTINGS.selectionCopyDelimiters
    });
  }

  function resetSettings() {
    return updateSettings({
      ...DEFAULT_SETTINGS,
      macros: []
    });
  }

  function getMacros() {
    return getSettings().macros;
  }

  function setMacros(list) {
    return updateSettings({ macros: Array.isArray(list) ? list : [] }).macros;
  }

  function getActiveMacroMap() {
    ensureLoaded();
    return { ...cachedActiveMap };
  }

  function getActiveMacroMapReadonly() {
    ensureLoaded();
    return cachedActiveMap;
  }

  function hasActiveMacro(name) {
    ensureLoaded();
    return Object.prototype.hasOwnProperty.call(cachedActiveMap, name);
  }

  function getMacroRevision() {
    ensureLoaded();
    return macroRevision;
  }

  function getMacroDiagnostics() {
    ensureLoaded();
    return {
      total: cachedDiagnostics.total,
      enabled: cachedDiagnostics.enabled,
      valid: cachedDiagnostics.valid,
      invalid: cachedDiagnostics.invalid,
      items: cachedDiagnostics.items.map((item) => ({ ...item }))
    };
  }

  // ---- Free-form LaTeX preamble parser & formatter ----

  function stripLatexComments(source) {
    return String(source || '')
      .split(/\r?\n/)
      .map((line) => {
        let out = '';
        for (let i = 0; i < line.length; i++) {
          if (line[i] === '\\' && i + 1 < line.length) {
            out += line[i] + line[i + 1];
            i++;
            continue;
          }
          if (line[i] === '%') break;
          out += line[i];
        }
        return out;
      })
      .join('\n');
  }

  function skipSpaces(str, idx) {
    let i = idx;
    while (i < str.length && /\s/.test(str[i])) i++;
    return i;
  }

  function readDelimitedGroup(str, startIndex, open, close) {
    let i = skipSpaces(str, startIndex);
    if (str[i] !== open) return null;
    let depth = 0;
    const contentStart = i + 1;
    while (i < str.length) {
      if (str[i] === '\\' && i + 1 < str.length) {
        i += 2;
        continue;
      }
      if (str[i] === open) depth++;
      else if (str[i] === close) {
        depth--;
        if (depth === 0) {
          return { content: str.slice(contentStart, i), nextIndex: i + 1 };
        }
      }
      i++;
    }
    return null;
  }

  function readBracedGroup(str, startIndex) {
    return readDelimitedGroup(str, startIndex, '{', '}');
  }

  function readBracketGroup(str, startIndex) {
    return readDelimitedGroup(str, startIndex, '[', ']');
  }

  function readCommandToken(str, startIndex) {
    let i = skipSpaces(str, startIndex);
    if (str[i] === '{') {
      const grp = readBracedGroup(str, i);
      if (!grp) return null;
      return { name: grp.content.trim(), nextIndex: grp.nextIndex };
    }
    if (str[i] === '\\') {
      let j = i + 1;
      while (j < str.length && /[A-Za-z]/.test(str[j])) j++;
      if (j > i + 1) return { name: str.slice(i, j), nextIndex: j };
    }
    return null;
  }

  const NEWCMD_STICKY_RE = /\\(?:newcommand|renewcommand|providecommand)\*?(?=[\s{\\])/y;
  const OP_STICKY_RE = /\\DeclareMathOperator(\*?)(?=[\s{\\])/y;
  const DEF_STICKY_RE = /\\(?:def|gdef)(?=[\s\\])/y;

  function braceBalanceDepth(str) {
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
      if (str[i] === '\\' && i + 1 < str.length) {
        i++;
        continue;
      }
      if (str[i] === '{') {
        depth++;
      } else if (str[i] === '}' && depth > 0) {
        depth--;
      }
    }
    return depth;
  }

  function parseDirectiveBlock(cleaned, lineOffset = 0) {
    const macros = [];
    const errors = [];
    let i = 0;
    let lineCursor = 0;
    let currentLine = 1 + lineOffset;
    const lineAt = (idx) => {
      while (lineCursor < idx && lineCursor < cleaned.length) {
        if (cleaned[lineCursor++] === '\n') currentLine++;
      }
      return currentLine;
    };

    const skipAfterError = (cursor, line, message) => {
      errors.push(`Line ${line}: ${message}`);
      const nl = cleaned.indexOf('\n', cursor);
      return nl === -1 ? cleaned.length : nl + 1;
    };

    const parseCommandBody = (headerLen, line, headerName, advanceCursor, formatExpansion) => {
      let cursor = i + headerLen;
      const cmd = readCommandToken(cleaned, cursor);
      if (!cmd) return skipAfterError(cursor, line, `expected command name after ${headerName}`);
      cursor = advanceCursor ? advanceCursor(cmd.nextIndex) : cmd.nextIndex;
      const body = readBracedGroup(cleaned, cursor);
      if (!body) return skipAfterError(cursor, line, `missing or unclosed {...} body for ${cmd.name}`);
      macros.push({
        id: makeId(),
        name: normalizeMacroName(cmd.name),
        expansion: formatExpansion(body.content.trim()),
        enabled: true
      });
      return body.nextIndex;
    };

    while (i < cleaned.length) {
      i = skipSpaces(cleaned, i);
      if (i >= cleaned.length) break;

      const line = lineAt(i);
      NEWCMD_STICKY_RE.lastIndex = i;
      const newCmdMatch = NEWCMD_STICKY_RE.exec(cleaned);
      if (newCmdMatch) {
        i = parseCommandBody(
          newCmdMatch[0].length,
          line,
          newCmdMatch[0],
          (next) => {
            let cursor = next;
            const firstBracket = readBracketGroup(cleaned, cursor);
            if (firstBracket) {
              cursor = firstBracket.nextIndex;
              const secondBracket = readBracketGroup(cleaned, cursor);
              if (secondBracket) cursor = secondBracket.nextIndex;
            }
            return cursor;
          },
          (content) => content
        );
        continue;
      }

      OP_STICKY_RE.lastIndex = i;
      const opMatch = OP_STICKY_RE.exec(cleaned);
      if (opMatch) {
        const starred = opMatch[1] === '*';
        i = parseCommandBody(
          opMatch[0].length,
          line,
          opMatch[0],
          null,
          (content) => `\\operatorname${starred ? '*' : ''}{${content}}`
        );
        continue;
      }

      DEF_STICKY_RE.lastIndex = i;
      const defMatch = DEF_STICKY_RE.exec(cleaned);
      if (defMatch) {
        i = parseCommandBody(
          defMatch[0].length,
          line,
          defMatch[0],
          (next) => {
            let cursor = skipSpaces(cleaned, next);
            while (cursor < cleaned.length && cleaned[cursor] !== '{' && cleaned[cursor] !== '\n') {
              cursor++;
            }
            return cursor;
          },
          (content) => content
        );
        continue;
      }

      const nl = cleaned.indexOf('\n', i);
      const badLine = cleaned.slice(i, nl === -1 ? cleaned.length : nl).trim();
      errors.push(`Line ${line}: unrecognized directive "${badLine.slice(0, 48)}"`);
      i = nl === -1 ? cleaned.length : nl + 1;
    }

    return { macros, errors };
  }

  function parsePreambleToMacros(source) {
    const lines = String(source || '').split(/\r?\n/);
    const macros = [];
    const errors = [];
    const COMMENTED_DIRECTIVE_RE = /^\s*\\(?:newcommand|renewcommand|providecommand|DeclareMathOperator|def|gdef)(?=[*\s{\\])/;

    let normalLines = [];
    let normalStartLine = 0;
    const flushNormal = () => {
      if (normalLines.length === 0) return;
      const cleaned = stripLatexComments(normalLines.join('\n'));
      const parsed = parseDirectiveBlock(cleaned, normalStartLine);
      macros.push(...parsed.macros);
      errors.push(...parsed.errors);
      normalLines = [];
    };

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      if (/^\s*%/.test(line)) {
        const uncommented = line.replace(/^\s*%+[ \t]?/, '');
        if (COMMENTED_DIRECTIVE_RE.test(uncommented)) {
          let normalReady = true;
          if (normalLines.length > 0) {
            const cleanedNormal = stripLatexComments(normalLines.join('\n'));
            normalReady = braceBalanceDepth(cleanedNormal) === 0 &&
              parseDirectiveBlock(cleanedNormal, 0).errors.length === 0;
          }
          if (normalReady) {
            const collected = [uncommented];
            let j = idx + 1;
            let parsed = null;
            while (j <= lines.length) {
              const candidate = stripLatexComments(collected.join('\n'));
              const attempt = parseDirectiveBlock(candidate, idx);
              if (attempt.errors.length === 0 && attempt.macros.length === 1) {
                parsed = attempt;
                break;
              }
              if (j >= lines.length || !/^\s*%/.test(lines[j])) break;
              const nextUncommented = lines[j].replace(/^\s*%+[ \t]?/, '');
              if (COMMENTED_DIRECTIVE_RE.test(nextUncommented)) break;
              collected.push(nextUncommented);
              j++;
            }
            if (parsed) {
              flushNormal();
              macros.push({ ...parsed.macros[0], enabled: false });
              idx = j - 1;
              continue;
            }
          }
        }
      }
      if (normalLines.length === 0) normalStartLine = idx;
      normalLines.push(line);
    }
    flushNormal();

    return { macros, errors };
  }

  function extractSingleBracedArg(expansion, prefix) {
    if (!expansion.startsWith(prefix)) return null;
    const grp = readBracedGroup(expansion, prefix.length);
    if (!grp) return null;
    if (skipSpaces(expansion, grp.nextIndex) !== expansion.length) return null;
    return grp.content;
  }

  function formatMacrosAsPreamble(macros) {
    const list = Array.isArray(macros) ? macros : [];
    return list
      .map((raw) => {
        const entry = sanitizeMacroEntry(raw);
        if (!entry.name) return '';
        let line;
        const argCount = countMacroArgs(entry.expansion);
        const starOp = argCount === 0 ? extractSingleBracedArg(entry.expansion, '\\operatorname*') : null;
        const plainOp = argCount === 0 && starOp === null ? extractSingleBracedArg(entry.expansion, '\\operatorname') : null;
        if (starOp !== null) {
          line = `\\DeclareMathOperator*{${entry.name}}{${starOp}}`;
        } else if (plainOp !== null) {
          line = `\\DeclareMathOperator{${entry.name}}{${plainOp}}`;
        } else {
          line = argCount > 0
            ? `\\newcommand{${entry.name}}[${argCount}]{${entry.expansion}}`
            : `\\newcommand{${entry.name}}{${entry.expansion}}`;
        }
        return entry.enabled
          ? line
          : line.split(/\r?\n/).map((part) => `% ${part}`).join('\n');
      })
      .filter(Boolean)
      .join('\n');
  }

  function onChange(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      if (event && event.key !== null && event.key !== STORAGE_KEY) return;
      try {
        if (event?.storageArea && typeof localStorage !== 'undefined' && event.storageArea !== localStorage) {
          return;
        }
      } catch {
        // Ignore cross-realm storageArea comparison failures.
      }
      const next = sanitizeSettings(readRawStorage());
      const prevSig = cachedActiveSignature;
      const prevRepairMode = cachedSettings?.repairMode;
      if (cachedSettings && JSON.stringify(cachedSettings) === JSON.stringify(next)) return;
      cachedSettings = next;
      recomputeDiagnostics(next, true);
      const macrosChanged = cachedActiveSignature !== prevSig;
      const repairModeChanged = prevRepairMode !== next.repairMode;
      notifyListeners({ macrosChanged, repairModeChanged, fromStorage: true });
    });
  }

  globalThis.ELMMathFixerSettings = {
    DEMO_MACROS,
    MAX_MACROS_COUNT,
    STORAGE_KEY,
    getSettings,
    getGeneralSettings,
    updateSettings,
    resetGeneralSettings,
    resetSettings,
    getMacros,
    setMacros,
    getActiveMacroMap,
    getActiveMacroMapReadonly,
    hasActiveMacro,
    getMacroRevision,
    getMacroDiagnostics,
    validateMacros,
    normalizeMacroName,
    parsePreambleToMacros,
    formatMacrosAsPreamble,
    onChange
  };
})();
