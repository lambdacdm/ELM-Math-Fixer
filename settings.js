(function () {
  'use strict';

  const STORAGE_KEY = 'elmMathFixerSettings';
  const MAX_MACRO_EXPANSION_LENGTH = 500;
  const MAX_MACROS_COUNT = 200;

  const DEFAULT_SETTINGS = Object.freeze({
    userCopyButton: true,
    userCopyMode: 'follow',
    selectionCopyTex: true,
    selectionCopyMode: 'follow',
    selectionCopyDelimiters: 'dollar',
    macros: []
  });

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
  const listeners = new Set();

  let memoryStorageFallback = null;
  let cachedSettings = null;
  let cachedDiagnostics = null;
  let cachedActiveMap = {};
  let cachedActiveSignature = '';
  let macroRevision = 0;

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
    if (katex && typeof katex.renderToString === 'function') {
      // Build active map of all structurally valid + non-cyclic enabled macros,
      // then test each one independently; remove failures so one bad macro never
      // breaks valid macros (nor causes indirect Undefined control sequence on others
      // iteratively).
      const candidateMap = {};
      for (const item of preliminary) {
        if (item.enabled && item.valid) {
          candidateMap[item.name] = item.expansion;
        }
      }

      let changed = true;
      while (changed) {
        changed = false;
        for (const item of preliminary) {
          if (!item.enabled || !item.valid) continue;
          const args = item.argCount > 0 ? '{x}'.repeat(item.argCount) : '';
          const probe = `${item.name}${args}`;
          try {
            katex.renderToString(probe, {
              throwOnError: true,
              strict: 'ignore',
              output: 'mathml',
              maxExpand: 100,
              macros: { ...candidateMap }
            });
          } catch (error) {
            item.valid = false;
            item.error = cleanKatexError(error);
            delete candidateMap[item.name];
            changed = true;
          }
        }
      }

      // Also validate disabled macros individually so users see errors before enabling.
      for (const item of preliminary) {
        if (item.enabled || !item.valid) continue;
        const args = item.argCount > 0 ? '{x}'.repeat(item.argCount) : '';
        const probe = `${item.name}${args}`;
        try {
          katex.renderToString(probe, {
            throwOnError: true,
            strict: 'ignore',
            output: 'mathml',
            maxExpand: 100,
            macros: { ...candidateMap, [item.name]: item.expansion }
          });
        } catch (error) {
          item.valid = false;
          item.error = cleanKatexError(error);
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
        if (raw) return JSON.parse(raw);
      }
    } catch {
      // Ignore storage access or parse errors; fall back below.
    }
    return memoryStorageFallback;
  }

  function writeRawStorage(settings) {
    const serialized = JSON.stringify(settings);
    memoryStorageFallback = JSON.parse(serialized);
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
    cachedActiveMap = activeMap;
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

  function cloneSettings(settings) {
    return {
      userCopyButton: settings.userCopyButton,
      userCopyMode: settings.userCopyMode,
      selectionCopyTex: settings.selectionCopyTex,
      selectionCopyMode: settings.selectionCopyMode,
      selectionCopyDelimiters: settings.selectionCopyDelimiters,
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

  function updateSettings(patch) {
    ensureLoaded();
    const next = sanitizeSettings({
      ...cachedSettings,
      ...(patch && typeof patch === 'object' ? patch : {})
    });
    const prevSig = cachedActiveSignature;
    cachedSettings = next;
    writeRawStorage(next);
    recomputeDiagnostics(next, true);
    const macrosChanged = cachedActiveSignature !== prevSig;
    notifyListeners({ macrosChanged });
    return cloneSettings(cachedSettings);
  }

  function resetGeneralSettings() {
    return updateSettings({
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

  function readBracedGroup(str, startIndex) {
    let i = skipSpaces(str, startIndex);
    if (str[i] !== '{') return null;
    let depth = 0;
    const contentStart = i + 1;
    while (i < str.length) {
      if (str[i] === '\\' && i + 1 < str.length) {
        i += 2;
        continue;
      }
      if (str[i] === '{') depth++;
      else if (str[i] === '}') {
        depth--;
        if (depth === 0) {
          return { content: str.slice(contentStart, i), nextIndex: i + 1 };
        }
      }
      i++;
    }
    return null;
  }

  function readBracketGroup(str, startIndex) {
    let i = skipSpaces(str, startIndex);
    if (str[i] !== '[') return null;
    let depth = 0;
    const contentStart = i + 1;
    while (i < str.length) {
      if (str[i] === '\\' && i + 1 < str.length) {
        i += 2;
        continue;
      }
      if (str[i] === '[') depth++;
      else if (str[i] === ']') {
        depth--;
        if (depth === 0) {
          return { content: str.slice(contentStart, i), nextIndex: i + 1 };
        }
      }
      i++;
    }
    return null;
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

  function lineNumberAt(str, index) {
    let line = 1;
    for (let i = 0; i < index && i < str.length; i++) {
      if (str[i] === '\n') line++;
    }
    return line;
  }

  function braceBalanceStats(str) {
    let depth = 0;
    let sawOpen = false;
    for (let i = 0; i < str.length; i++) {
      if (str[i] === '\\' && i + 1 < str.length) {
        i++;
        continue;
      }
      if (str[i] === '{') {
        depth++;
        sawOpen = true;
      } else if (str[i] === '}' && depth > 0) {
        depth--;
      }
    }
    return { depth, sawOpen };
  }

  function parseDirectiveBlock(cleaned, lineOffset = 0) {
    const macros = [];
    const errors = [];
    let i = 0;

    while (i < cleaned.length) {
      i = skipSpaces(cleaned, i);
      if (i >= cleaned.length) break;

      const rest = cleaned.slice(i);
      const newCmdMatch = rest.match(/^\\(?:newcommand|renewcommand|providecommand)\*?(?=[\s{\\])/);
      if (newCmdMatch) {
        const line = lineOffset + lineNumberAt(cleaned, i);
        let cursor = i + newCmdMatch[0].length;
        const cmd = readCommandToken(cleaned, cursor);
        if (!cmd) {
          errors.push(`Line ${line}: expected command name after ${newCmdMatch[0]}`);
          const nl = cleaned.indexOf('\n', cursor);
          i = nl === -1 ? cleaned.length : nl + 1;
          continue;
        }
        cursor = cmd.nextIndex;
        // Optional [argCount] and optional [defaultValue]
        const firstBracket = readBracketGroup(cleaned, cursor);
        if (firstBracket) {
          cursor = firstBracket.nextIndex;
          const secondBracket = readBracketGroup(cleaned, cursor);
          if (secondBracket) cursor = secondBracket.nextIndex;
        }
        const body = readBracedGroup(cleaned, cursor);
        if (!body) {
          errors.push(`Line ${line}: missing or unclosed {...} body for ${cmd.name}`);
          const nl = cleaned.indexOf('\n', cursor);
          i = nl === -1 ? cleaned.length : nl + 1;
          continue;
        }
        macros.push({
          id: makeId(),
          name: normalizeMacroName(cmd.name),
          expansion: body.content.trim(),
          enabled: true
        });
        i = body.nextIndex;
        continue;
      }

      const opMatch = rest.match(/^\\DeclareMathOperator(\*?)(?=[\s{\\])/);
      if (opMatch) {
        const line = lineOffset + lineNumberAt(cleaned, i);
        const starred = opMatch[1] === '*';
        let cursor = i + opMatch[0].length;
        const cmd = readCommandToken(cleaned, cursor);
        if (!cmd) {
          errors.push(`Line ${line}: expected command name after ${opMatch[0]}`);
          const nl = cleaned.indexOf('\n', cursor);
          i = nl === -1 ? cleaned.length : nl + 1;
          continue;
        }
        cursor = cmd.nextIndex;
        const body = readBracedGroup(cleaned, cursor);
        if (!body) {
          errors.push(`Line ${line}: missing or unclosed {...} body for ${cmd.name}`);
          const nl = cleaned.indexOf('\n', cursor);
          i = nl === -1 ? cleaned.length : nl + 1;
          continue;
        }
        macros.push({
          id: makeId(),
          name: normalizeMacroName(cmd.name),
          expansion: `\\operatorname${starred ? '*' : ''}{${body.content.trim()}}`,
          enabled: true
        });
        i = body.nextIndex;
        continue;
      }

      const defMatch = rest.match(/^\\(?:def|gdef)(?=[\s\\])/);
      if (defMatch) {
        const line = lineOffset + lineNumberAt(cleaned, i);
        let cursor = i + defMatch[0].length;
        const cmd = readCommandToken(cleaned, cursor);
        if (!cmd) {
          errors.push(`Line ${line}: expected command name after ${defMatch[0]}`);
          const nl = cleaned.indexOf('\n', cursor);
          i = nl === -1 ? cleaned.length : nl + 1;
          continue;
        }
        cursor = skipSpaces(cleaned, cmd.nextIndex);
        // Consume optional TeX parameter pattern (#1#2...) up to first '{'
        while (cursor < cleaned.length && cleaned[cursor] !== '{' && cleaned[cursor] !== '\n') {
          cursor++;
        }
        const body = readBracedGroup(cleaned, cursor);
        if (!body) {
          errors.push(`Line ${line}: missing or unclosed {...} body for ${cmd.name}`);
          const nl = cleaned.indexOf('\n', cursor);
          i = nl === -1 ? cleaned.length : nl + 1;
          continue;
        }
        macros.push({
          id: makeId(),
          name: normalizeMacroName(cmd.name),
          expansion: body.content.trim(),
          enabled: true
        });
        i = body.nextIndex;
        continue;
      }

      const line = lineOffset + lineNumberAt(cleaned, i);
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
      let normalReady = true;
      if (normalLines.length > 0) {
        const cleanedNormal = stripLatexComments(normalLines.join('\n'));
        normalReady = braceBalanceStats(cleanedNormal).depth === 0 &&
          parseDirectiveBlock(cleanedNormal, 0).errors.length === 0;
      }
      if (normalReady && /^\s*%/.test(line)) {
        const uncommented = line.replace(/^\s*%+[ \t]?/, '');
        if (COMMENTED_DIRECTIVE_RE.test(uncommented)) {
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
      if (cachedSettings && JSON.stringify(cachedSettings) === JSON.stringify(next)) return;
      cachedSettings = next;
      recomputeDiagnostics(next, true);
      const macrosChanged = cachedActiveSignature !== prevSig;
      notifyListeners({ macrosChanged, fromStorage: true });
    });
  }

  globalThis.ELMMathFixerSettings = {
    DEFAULT_SETTINGS,
    DEMO_MACROS,
    MAX_MACROS_COUNT,
    STORAGE_KEY,
    getSettings,
    updateSettings,
    resetGeneralSettings,
    resetSettings,
    getMacros,
    setMacros,
    getActiveMacroMap,
    getMacroRevision,
    getMacroDiagnostics,
    validateMacros,
    normalizeMacroName,
    countMacroArgs,
    isBuiltinKatexCommand,
    parsePreambleToMacros,
    formatMacrosAsPreamble,
    onChange
  };
})();
