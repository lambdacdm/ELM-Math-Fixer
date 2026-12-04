const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); }
  };
}

function loadSettingsEnv() {
  const storage = createMemoryStorage();
  const sandbox = {
    globalThis: null,
    localStorage: storage,
    console,
    Math,
    Date,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    JSON,
    RegExp,
    Error
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'katex/katex.min.js'), 'utf8'), sandbox, { filename: 'katex.min.js' });
  vm.runInContext(fs.readFileSync(path.join(root, 'settings.js'), 'utf8'), sandbox, { filename: 'settings.js' });
  return { sandbox, storage, S: sandbox.ELMMathFixerSettings };
}

{
  const { S, storage } = loadSettingsEnv();

  // 1. Defaults & DEMO_MACROS
  const initial = S.getSettings();
  assert(initial.repairMode === 'auto', `default repairMode should be auto, got ${initial.repairMode}`);
  assert(initial.topBarControl === 'switch', `default topBarControl should be switch, got ${initial.topBarControl}`);
  assert(initial.userCopyButton === true, 'default userCopyButton should be true');
  assert(initial.userCopyMode === 'follow', 'default userCopyMode should be follow');
  assert(initial.selectionCopyTex === true, 'default selectionCopyTex should be true');
  assert(initial.selectionCopyMode === 'follow', 'default selectionCopyMode should be follow');
  assert(initial.selectionCopyDelimiters === 'dollar', 'default selectionCopyDelimiters should be dollar');
  assert(Array.isArray(initial.macros) && initial.macros.length === 0, 'default macros should be empty');

  assert(S.DEMO_MACROS.length === 4, `expected exactly 4 demo macros, got ${S.DEMO_MACROS.length}`);
  assert(
    S.DEMO_MACROS.map((m) => `${m.name}=${m.expansion}`).join(',') ===
      '\\R=\\mathbb{R},\\Q=\\mathbb{Q},\\Z=\\mathbb{Z},\\C=\\mathbb{C}',
    'DEMO_MACROS must be \\R, \\Q, \\Z, \\C'
  );

  // 2. Settings updates, repairMode/topBarControl sanitization, persistence & reset
  S.updateSettings({
    repairMode: 'lite',
    topBarControl: 'bar',
    userCopyButton: false,
    userCopyMode: 'always',
    selectionCopyDelimiters: 'paren'
  });
  const stored = JSON.parse(storage.getItem(S.STORAGE_KEY));
  assert(
    stored.repairMode === 'lite' &&
    stored.topBarControl === 'bar' &&
    stored.userCopyButton === false &&
    stored.userCopyMode === 'always' &&
    stored.selectionCopyDelimiters === 'paren',
    'settings updates should persist to localStorage'
  );
  assert(S.updateSettings({ repairMode: 'fast' }).repairMode === 'lite', 'legacy repairMode fast should map to lite');
  assert(S.updateSettings({ repairMode: 'full' }).repairMode === 'auto', 'legacy repairMode full should map to auto');
  assert(S.updateSettings({ repairMode: 'bogus', topBarControl: 'bogus' }).repairMode === 'auto' &&
    S.getSettings().topBarControl === 'switch', 'invalid repairMode/topBarControl should fall back to defaults');
  S.updateSettings({ repairMode: 'raw', topBarControl: 'bar' });

  // 3. Macro additions, revision tracking, and KaTeX validation
  const rev0 = S.getMacroRevision();
  S.setMacros([
    { name: '\\PL', expansion: '\\mathrm{PL}', enabled: true },
    { name: 'abs', expansion: '\\left|#1\\right|', enabled: true },
    { name: '\\P', expansion: '\\mathbb{P}', enabled: true }
  ]);
  const rev1 = S.getMacroRevision();
  assert(rev1 === rev0 + 1, `expected macroRevision ${rev0 + 1}, got ${rev1}`);

  const active = S.getActiveMacroMap();
  assert(active['\\PL'] === '\\mathrm{PL}', 'missing \\PL active macro');
  assert(active['\\abs'] === '\\left|#1\\right|', 'normalized bare name abs -> \\abs failed');
  assert(active['\\P'] === '\\mathbb{P}', 'built-in override \\P should be active');

  // Mutating returned shallow copy must not mutate internal map
  active['\\PL'] = 'corrupted';
  assert(S.getActiveMacroMap()['\\PL'] === '\\mathrm{PL}', 'getActiveMacroMap must return a fresh shallow copy');

  const diag1 = S.getMacroDiagnostics();
  assert(diag1.total === 3 && diag1.valid === 3 && diag1.invalid === 0, `unexpected diag1: ${JSON.stringify(diag1)}`);
  const pDiag = diag1.items.find((d) => d.name === '\\P');
  const plDiag = diag1.items.find((d) => d.name === '\\PL');
  assert(pDiag && pDiag.overridesBuiltin === true, '\\P should be flagged as overridesBuiltin');
  assert(plDiag && plDiag.overridesBuiltin === false, '\\PL should not be flagged as overridesBuiltin');

  // 4. Reject recursive / invalid macros without breaking valid macros
  S.setMacros([
    { name: '\\PL', expansion: '\\mathrm{PL}', enabled: true },
    { name: '\\loop', expansion: '\\loop + 1', enabled: true },
    { name: '\\a', expansion: '\\b', enabled: true },
    { name: '\\b', expansion: '\\a', enabled: true },
    { name: '\\def', expansion: 'x', enabled: true },
    { name: '\\badName1', expansion: 'x', enabled: true },
    { name: '\\badLatex', expansion: '\\frac{1', enabled: true }
  ]);
  const diag2 = S.getMacroDiagnostics();
  const active2 = S.getActiveMacroMap();
  assert(active2['\\PL'] === '\\mathrm{PL}', 'valid macro \\PL must survive alongside invalid macros');
  assert(!active2['\\loop'] && !active2['\\a'] && !active2['\\b'], 'recursive macros must not enter active map');
  assert(!active2['\\def'] && !active2['\\badName1'] && !active2['\\badLatex'], 'invalid macros must not enter active map');
  assert(diag2.items.find((d) => d.name === '\\loop').error.includes('Recursive'), 'self-recursion error missing');
  assert(diag2.items.find((d) => d.name === '\\a').error.includes('Recursive'), 'mutual recursion error missing');
  assert(diag2.items.find((d) => d.name === '\\b').error.includes('Recursive'), 'mutual recursion error missing');
  assert(diag2.items.find((d) => d.name === '\\badLatex').valid === false, 'unclosed \\frac{1 should fail validation');

  // 5. General reset preserves macros, full reset clears all
  S.resetGeneralSettings();
  const afterGenReset = S.getSettings();
  assert(
    afterGenReset.repairMode === 'auto' &&
    afterGenReset.topBarControl === 'switch' &&
    afterGenReset.userCopyButton === true &&
    afterGenReset.selectionCopyDelimiters === 'dollar',
    'resetGeneralSettings should restore defaults'
  );
  assert(afterGenReset.macros.length === 7, 'resetGeneralSettings must preserve macros');

  S.resetSettings();
  const afterFullReset = S.getSettings();
  assert(afterFullReset.macros.length === 0, 'resetSettings should clear macros');

  // 6. Preamble parser & formatter round-trip
  const preamble = [
    '% User preamble',
    '\\newcommand{\\PL}{\\mathrm{PL}}',
    '\\renewcommand{\\abs}[1]{\\left|#1\\right|}',
    '\\DeclareMathOperator{\\Spec}{Spec}',
    '\\DeclareMathOperator*{\\colim}{colim}',
    '\\def\\R{\\mathbb{R}}',
    '\\invalidline foo'
  ].join('\n');
  const parsed = S.parsePreambleToMacros(preamble);
  assert(parsed.errors.length === 1, `expected 1 parse error, got ${JSON.stringify(parsed.errors)}`);
  assert(parsed.macros.length === 5, `expected 5 parsed macros, got ${parsed.macros.length}`);
  assert(parsed.macros[0].name === '\\PL' && parsed.macros[0].expansion === '\\mathrm{PL}', 'parsed \\PL mismatch');
  assert(parsed.macros[1].name === '\\abs' && parsed.macros[1].expansion === '\\left|#1\\right|', 'parsed \\abs mismatch');
  assert(parsed.macros[2].name === '\\Spec' && parsed.macros[2].expansion === '\\operatorname{Spec}', 'parsed \\Spec mismatch');
  assert(parsed.macros[3].name === '\\colim' && parsed.macros[3].expansion === '\\operatorname*{colim}', 'parsed \\colim mismatch');
  assert(parsed.macros[4].name === '\\R' && parsed.macros[4].expansion === '\\mathbb{R}', 'parsed \\R mismatch');

  const formatted = S.formatMacrosAsPreamble(parsed.macros);
  const roundTrip = S.parsePreambleToMacros(formatted);
  assert(roundTrip.errors.length === 0, `round-trip errors: ${JSON.stringify(roundTrip.errors)}`);
  assert(roundTrip.macros.length === 5, 'round-trip macro count mismatch');
  assert(roundTrip.macros.map((m) => m.name + '=' + m.expansion).join('|') ===
    parsed.macros.map((m) => m.name + '=' + m.expansion).join('|'),
    'round-trip preamble mismatch');

  // 5. MAX_MACROS_COUNT export & prompts.js LaTeX line-break double backslashes
  assert(S.MAX_MACROS_COUNT === 200, `expected MAX_MACROS_COUNT === 200, got ${S.MAX_MACROS_COUNT}`);
  const { sandbox } = loadSettingsEnv();
  vm.runInContext(fs.readFileSync(path.join(root, 'prompts.js'), 'utf8'), sandbox, { filename: 'prompts.js' });
  const prompts = sandbox.ELMMathFixerPrompts;
  assert(Array.isArray(prompts) && prompts[0]?.prompts?.length === 2, 'prompts.js did not load');
  assert(
    prompts[0].prompts[0].text.includes('with \\\\ line breaks') &&
    prompts[0].prompts[1].text.includes('配合 \\\\ 处理'),
    'prompts.js collapsed \\\\ to single backslash'
  );

  // S1 + UI14: Disabled multi-line macros round-trip cleanly via commented directives,
  // while ordinary % comments still produce zero errors.
  const disabledMix = [
    { name: '\\A', expansion: '\\mathbb{A}', enabled: true },
    { name: '\\foo', expansion: 'a\nb', enabled: false },
    { name: '\\opD', expansion: '\\operatorname{Dom}', enabled: false }
  ];
  const disabledPreamble = `% Ordinary comment\n% \\newcommand{\\broken}{unclosed\n${S.formatMacrosAsPreamble(disabledMix)}`;
  const parsedDisabled = S.parsePreambleToMacros(disabledPreamble);
  assert(parsedDisabled.errors.length === 0, `unexpected preamble errors on commented macros: ${JSON.stringify(parsedDisabled.errors)}`);
  assert(parsedDisabled.macros.length === 3, `expected 3 round-tripped macros, got ${parsedDisabled.macros.length}`);
  assert(parsedDisabled.macros[0].enabled === true && parsedDisabled.macros[1].enabled === false && parsedDisabled.macros[2].enabled === false,
    'disabled flag lost in preamble round-trip');
  assert(parsedDisabled.macros[1].expansion === 'a\nb', `multi-line disabled expansion mismatch: ${JSON.stringify(parsedDisabled.macros[1])}`);

  // S2: Tarjan SCC flags ALL members of interlocking/diamond macro cycles.
  const diamondCycle = S.validateMacros([
    { name: '\\nOne', expansion: '\\nTwo + \\nThree', enabled: true },
    { name: '\\nTwo', expansion: '\\nFour', enabled: true },
    { name: '\\nThree', expansion: '\\nFour', enabled: true },
    { name: '\\nFour', expansion: '\\nOne', enabled: true }
  ]);
  assert(
    diamondCycle.length === 4 &&
    diamondCycle.every((item) => item.valid === false && String(item.error).includes('Recursive')),
    `S2 diamond cycle missed nodes: ${JSON.stringify(diamondCycle.map((d) => ({ n: d.name, v: d.valid, e: d.error })))}`
  );

  // S3: Parameterized \operatorname{#1} exports as \newcommand[1], never \DeclareMathOperator.
  const s3Preamble = S.formatMacrosAsPreamble([{ name: '\\op', expansion: '\\operatorname{#1}', enabled: true }]);
  assert(s3Preamble === '\\newcommand{\\op}[1]{\\operatorname{#1}}', `S3 mis-exported parameterized operatorname: ${s3Preamble}`);

  // R6: Multi-line active directives with interspersed comments and multi-line commented disabled macros.
  const r6Preamble = [
    '\\newcommand{\\Act}',
    '% \\newcommand{\\InsideComment}{\\mathbb{B}}',
    '{\\mathbb{A}}',
    '% \\newcommand{\\StandaloneDis}{\\mathbb{C}}',
    '% \\newcommand{\\MultiDis}',
    '% {\\mathbb{R}}',
    '% \\newcommand{\\ArgDis}[1]',
    '% {\\left|#1\\right|}'
  ].join('\n');
  const r6Parsed = S.parsePreambleToMacros(r6Preamble);
  assert(r6Parsed.errors.length === 0, `R6 preamble reported unexpected errors: ${JSON.stringify(r6Parsed.errors)}`);
  assert(
    r6Parsed.macros.length === 4 &&
    r6Parsed.macros.some((m) => m.name === '\\Act' && m.expansion === '\\mathbb{A}' && m.enabled === true) &&
    r6Parsed.macros.some((m) => m.name === '\\StandaloneDis' && m.expansion === '\\mathbb{C}' && m.enabled === false) &&
    r6Parsed.macros.some((m) => m.name === '\\MultiDis' && m.expansion === '\\mathbb{R}' && m.enabled === false) &&
    r6Parsed.macros.some((m) => m.name === '\\ArgDis' && m.expansion === '\\left|#1\\right|' && m.enabled === false),
    `R6 preamble dropped or corrupted directives: ${JSON.stringify(r6Parsed.macros)}`
  );

  // UC4: Reject unescaped % in macro expansion while allowing escaped \%.
  const uc4Validated = S.validateMacros([
    { name: '\\pctBad', expansion: '100%', enabled: true },
    { name: '\\pctGood', expansion: '100\\%', enabled: true }
  ]);
  assert(
    uc4Validated[0].valid === false && String(uc4Validated[0].error).includes('%') &&
    uc4Validated[1].valid === true,
    `UC4 percent validation mismatch: ${JSON.stringify(uc4Validated)}`
  );
}

console.log('Settings tests passed.');
