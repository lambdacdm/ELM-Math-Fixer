// Convergence locks for the Proposition case (mispaired-native + emphasis
// damage in one paragraph): display/b_p rescues must hold, inter-formula
// prose must stay prose, and repeated scans plus restore+rescan must equal
// the initial scan (the reported off->on divergence). The tail subscript
// underscore itself is raw-or-nothing (unknowable heuristically) and is
// covered by tests/raw-repair.test.js on live-shaped pages.
// Fixture is the PRE-repair DOM reconstructed from a live bad snapshot
// (local-chain unwrapped back to its elm-math-local-original children).
// Standalone: CHROME_PATH=... node tests/toggle-idempotency.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const repoRoot = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'manifest.json'), 'utf8'));

function findChrome() {
  const bases = [
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright')
  ];
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
  ].filter(Boolean);
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (found) return found;
  for (const base of bases) {
    let entries;
    try {
      entries = fs.readdirSync(base);
    } catch (error) {
      continue;
    }
    for (const name of entries.sort().reverse()) {
      if (!name.startsWith('chromium') || name.includes('headless')) continue;
      const dir = path.join(base, name);
      for (const candidate of [
        path.join(dir, 'chrome-win64', 'chrome.exe'),
        path.join(dir, 'chrome-win', 'chrome.exe'),
        path.join(dir, 'chrome-linux', 'chrome')
      ]) {
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function loadContentScripts(page) {
  for (const relativePath of manifest.content_scripts[0].css) {
    await page.addStyleTag({ path: path.join(repoRoot, relativePath) });
  }
  for (const relativePath of manifest.content_scripts[0].js) {
    await page.addScriptTag({ path: path.join(repoRoot, relativePath) });
  }
}

function nativeKatex(source) {
  return `<span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">${source}</annotation></semantics></math></span></span>`;
}

(async () => {
  const executablePath = findChrome();
  if (!executablePath) throw new Error('Chrome was not found. Set CHROME_PATH to run browser tests.');

  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
    <main>
      <section class="markdown" id="prop-case"><blockquote><p id="prop-p"><strong>Proposition\uFF08\u5F85\u8BC1\uFF09.</strong> \u8BBE ${nativeKatex('p\\notin S')}\u3002\u5219 ${nativeKatex('p')}-adic \u5B9E\u73B0\u8BF1\u5BFC\u540C\u6784
$$
\\mathcal G^{\\mathrm{cris},\\mathrm{dR}}<em>{S\\cup\\{p\\}}\\ \\xrightarrow{\\ \\sim\\ }\\ \\mathcal G^{MT}</em>{\\mathbb Q,S}\\otimes\\mathbb Q_p ,
$$
\u4E14\u5728\u6B64\u540C\u6784\u4E0B $ b_p=(\\eta^{\\mathrm{ur}}<em>p)^{-1} $,</em><em>$ s</em>{\\sigma_H} <span>${nativeKatex('\u5BF9\u5E94')}</span> \\mathbb G_m $-\u7B49\u53D8 cocycle \u63CF\u8FF0\u3002\u56E0\u6B64\u672C\u6587\u7684\u4E3B\u5B9A\u7406\u5728 mixed Tate \u60C5\u5F62\u56DE\u5230 [BKL, Thm 3.2] + [CDC20a]\u3002</p></blockquote></section>
    </main>
  </body></html>`);
    await loadContentScripts(page);
    await page.waitForTimeout(800);

    const state = await page.evaluate(() => {
      const root = document.querySelector('#prop-case');
      const chains = [...root.querySelectorAll('.elm-math-local-chain')];
      return {
        em: root.querySelectorAll('em').length,
        chains: chains.length,
        chainRendered: [...root.querySelectorAll('.elm-math-local-rendered annotation[encoding="application/x-tex"]')]
          .map((a) => a.textContent || ''),
        proseKept: (root.textContent || '').includes('对应'),
        katex: root.querySelectorAll('.katex').length,
        annotations: [...root.querySelectorAll('annotation[encoding="application/x-tex"]')]
          .map((a) => a.textContent || '')
      };
    });
    console.log('prop-case state:', JSON.stringify(state, null, 2));

    // Inter-formula prose must stay prose: every formula rendered inside a
    // local-chain must be real math, never pure prose.
    assert(state.chainRendered.length > 0, 'expected a local-chain repair for the tail range');
    assert(state.chainRendered.every((t) => /[A-Za-z0-9\\]/.test(t)),
      `prose leaked into rendered math: ${state.chainRendered.join(' | ')}`);
    assert(state.proseKept, 'inter-formula prose was lost from the paragraph');
    // The display formula's swallowed underscores must be restored.
    assert(state.annotations.some((t) => t.includes('S\\cup') || t.includes('S\\\\cup')),
      `display math was not rescued: ${state.annotations.join(' | ')}`);
    // The b_p subscript must be restored (no dangling emphasis left inside math).
    assert(state.annotations.some((t) => t.includes('b_p')),
      `b_p math was not rescued: ${state.annotations.join(' | ')}`);

    // Idempotency: a second full scan must be byte-identical (this caught a
    // real bug where rescans baked `_` markers into hidden originals).
    const snapA = await page.evaluate(() => document.querySelector('#prop-case').innerHTML);
    await page.evaluate(() => globalThis.ELMMathFixerRuntime.scan());
    await page.waitForTimeout(600);
    const snapB = await page.evaluate(() => document.querySelector('#prop-case').innerHTML);
    assert(snapA === snapB, 'second full scan diverged from the first (not idempotent)');

    // Restore+rescan (off->on) must converge semantically: restore is
    // semantic-level (reconstructed `_` text, not byte-original <em>), so
    // compare rendered state, not bytes.
    const semantic = () => page.evaluate(() => {
      const root = document.querySelector('#prop-case');
      return {
        em: root.querySelectorAll('em').length,
        chains: root.querySelectorAll('.elm-math-local-chain').length,
        katex: root.querySelectorAll('.katex').length,
        annotations: [...root.querySelectorAll('annotation[encoding="application/x-tex"]')]
          .map((a) => a.textContent || '')
      };
    });
    const semA = await semantic();
    await page.evaluate(() => {
      globalThis.ELMMathFixerRepair.restoreAllRescuedMath();
      globalThis.ELMMathFixerRuntime.scan();
    });
    await page.waitForTimeout(600);
    const semC = await semantic();
    assert(JSON.stringify(semA) === JSON.stringify(semC),
      `restore+rescan diverged semantically:\nA=${JSON.stringify(semA)}\nC=${JSON.stringify(semC)}`);

    console.log('Toggle-idempotency tests passed.');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
