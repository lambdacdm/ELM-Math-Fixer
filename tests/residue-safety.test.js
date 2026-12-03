// Residue safety net: bad-state input (chain + raw emphasis, as captured
// live) must heal via scan; the settled residue check must fire only on real
// residue and converge; scans must not self-perpetuate; prose must not flag.
// Standalone: CHROME_PATH=... node tests/residue-safety.test.js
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
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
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

// Full-katex form mirroring ELM's own renderer (copytex attrs + glyph text
// nodes inside .katex-html). Decision points skip .katex subtrees or only
// look at $/delimiters/ems, so derivation must match the compact form.
function fullKatex(source, glyphs) {
  return `<span class="katex copytex-interactive" data-copytex-ready="1" data-copytex-latex="${source}"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mtext>g</mtext></mrow><annotation encoding="application/x-tex">${source}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span class="base"><span class="strut" style="height: 1em;"></span><span class="mord mathnormal">${glyphs}</span></span></span></span>`;
}

// Bad-state shape captured live: display <em>, single b_p <em>, tail chain.
// The display mirrors the live Proposition sup+sub shape (superscript base,
// eaten subscript pair, trailing subscript group) so the `_` reconstruction
// is valid KaTeX: G^{D}_{S∪{p}}…G^{MT}_{Q,S}. A trailing `_` after a plain
// subscript would be a double subscript (invalid) and correctly fall back.
function badParagraph(id) {
  return `<p id="${id}"><strong>Proposition.</strong> Set ${nativeKatex('p\\notin S')}. Then ${nativeKatex('p')}-adic gives
$$
\\mathcal G^{D}<em>{S\\cup\\{p\\}}\\to \\mathcal G^{MT}</em>{\\mathbb Q,S}\\otimes R ,
$$
and $ b_p=(\\eta^{U}<em>p)^{-1} $,</em><span class="elm-math-local-chain" data-raw-text="$ s{H} $ CC $ G_m $"><span class="elm-math-local-original" style="display: none;"><em>$ s</em>{H} <span>${nativeKatex('CC')}</span> G_m $</span><span class="elm-math-local-rendered">${nativeKatex('s{H}')} ${nativeKatex('G_m')}</span></span> tail.</p>`;
}

(async () => {
  const executablePath = findChrome();
  if (!executablePath) throw new Error('Chrome was not found. Set CHROME_PATH to run browser tests.');

  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
    <main>
      <section class="markdown" id="bad-case"><blockquote>${badParagraph('bad-p')}</blockquote></section>
      <section class="markdown" id="full-case"><blockquote><p id="full-p"><strong>Proposition.</strong> Set ${fullKatex('p\\notin S', 'p∉S')}. Then ${fullKatex('p', 'p')}-adic gives
$$
\\mathcal G^{D}<em>{S\\cup\\{p\\}}\\to \\mathcal G^{MT}</em>{\\mathbb Q,S}\\otimes R ,
$$
and $ b_p=(\\eta^{U}<em>p)^{-1} $,</em><span class="elm-math-local-chain" data-raw-text="$ s{H} $ CC $ G_m $"><span class="elm-math-local-original" style="display: none;"><em>$ s</em>{H} <span>${fullKatex('CC', 'CC')}</span> G_m $</span><span class="elm-math-local-rendered">${fullKatex('s{H}', 'sσH')} ${fullKatex('G_m', 'Gm')}</span></span> tail.</p></blockquote></section>
      <section class="markdown" id="cur-case"><p id="cur-p">Tickets $5 and $10.</p></section>
    </main>
  </body></html>`);
    await loadContentScripts(page);
    await page.waitForTimeout(800);

    // T1: bad-state input heals via background scans (derivation reachable).
    const t1 = await page.evaluate(() => {
      const root = document.querySelector('#bad-case');
      return {
        annotations: [...root.querySelectorAll('annotation[encoding="application/x-tex"]')].map((a) => a.textContent || ''),
        chains: root.querySelectorAll('.elm-math-local-chain').length
      };
    });
    console.log('T1 annotations:', JSON.stringify(t1.annotations));
    assert(t1.annotations.some((t) => t.includes('_{S\\cup')),
      `display math did not heal from bad-state input: ${t1.annotations.join(' | ')}`);
    assert(t1.annotations.some((t) => t.includes('b_p=')),
      `b_p math did not heal from bad-state input: ${t1.annotations.join(' | ')}`);

    // D1: full-katex input (ELM's own renderer form, with glyph text nodes)
    // must derive identically to the compact form.
    const t1f = await page.evaluate(() => {
      const root = document.querySelector('#full-case');
      return {
        annotations: [...root.querySelectorAll('annotation[encoding="application/x-tex"]')].map((a) => a.textContent || '')
      };
    });
    console.log('T1-full annotations:', JSON.stringify(t1f.annotations));
    assert(t1f.annotations.some((t) => t.includes('_{S\\cup')),
      `display math did not heal from full-katex input: ${t1f.annotations.join(' | ')}`);
    assert(t1f.annotations.some((t) => t.includes('b_p=')),
      `b_p math did not heal from full-katex input: ${t1f.annotations.join(' | ')}`);

    // T2: detector flags live residue, stays silent on healed/prose content.
    // Insert-then-inspect runs synchronously in one task, so no debounced
    // scan can interleave before the detector reads the damaged DOM.
    const t2 = await page.evaluate(() => {
      const repair = globalThis.ELMMathFixerRepair;
      const section = document.createElement('section');
      section.className = 'markdown';
      section.id = 'det-case';
      section.innerHTML = `<p>Damage $ b_p=(\\eta<em>p)^{-1} $, ok.</p>`;
      document.querySelector('main').appendChild(section);
      const flagged = repair.detectResidueInContainer(section);
      const healed = repair.detectResidueInContainer(document.querySelector('#bad-case'));
      const prose = repair.detectResidueInContainer(document.querySelector('#cur-case'));
      section.remove();
      return {
        flagged: flagged && flagged.kind,
        healed: healed && healed.kind,
        prose: prose && prose.kind
      };
    });
    console.log('T2 detector:', JSON.stringify(t2));
    assert(t2.flagged, 'residue detector missed live emphasis damage');
    assert(!t2.healed, `residue detector flags converged content: ${t2.healed}`);
    assert(!t2.prose, `residue detector flags plain prose: ${t2.prose}`);

    // T3: the settled safety net heals freshly stranded damage end to end.
    const t3 = await page.evaluate(() => {
      const section = document.createElement('section');
      section.className = 'markdown';
      section.id = 'net-case';
      section.innerHTML = `<p>Net $ b_p=(\\eta<em>p)^{-1} $, ok.</p>`;
      document.querySelector('main').appendChild(section);
      globalThis.ELMMathFixerRuntime.__testHooks.runResidueCheck();
      const root = document.querySelector('#net-case');
      const result = {
        annotations: [...root.querySelectorAll('annotation[encoding="application/x-tex"]')].map((a) => a.textContent || ''),
        netMarker: document.documentElement.dataset.elmMfNet || ''
      };
      section.remove();
      return result;
    });
    console.log('T3 net annotations:', JSON.stringify(t3.annotations), 'marker:', t3.netMarker);
    assert(t3.annotations.some((t) => t.includes('b_p=')),
      `safety net did not heal stranded damage: ${t3.annotations.join(' | ')}`);
    assert(t3.netMarker.includes('rescan'),
      `safety net left no DOM-visible activity marker: ${t3.netMarker}`);

    // T4: no self-perpetuating scans (hole filter drops our own writes).
    await page.waitForTimeout(1200);
    const settledBefore = await page.evaluate(() => globalThis.ELMMathFixerRuntime.isScanSettled());
    assert(settledBefore, 'runtime did not settle on a quiet page');
    const htmlBefore = await page.evaluate(() => document.querySelector('#bad-case').innerHTML);
    await page.evaluate(() => globalThis.ELMMathFixerRuntime.scan());
    await page.waitForTimeout(1200);
    const htmlAfter = await page.evaluate(() => document.querySelector('#bad-case').innerHTML);
    const settledAfter = await page.evaluate(() => globalThis.ELMMathFixerRuntime.isScanSettled());
    assert(htmlBefore === htmlAfter, 'a manual scan mutated converged content (self-trigger storm)');
    assert(settledAfter, 'scans keep self-scheduling on a quiet page');

    // T5: returning to the foreground re-checks through the same guarded
    // path (covers timer-throttled background tabs on mutation-quiet pages).
    await page.evaluate(() => {
      const section = document.createElement('section');
      section.className = 'markdown';
      section.id = 'wake-case';
      section.innerHTML = `<p>Wake $ b_p=(\\eta<em>p)^{-1} $, ok.</p>`;
      document.querySelector('main').appendChild(section);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(
      () => [...document.querySelectorAll('#wake-case annotation[encoding="application/x-tex"]')]
        .some((a) => (a.textContent || '').includes('b_p=')),
      null,
      { timeout: 15000 }
    );
    const t5 = await page.evaluate(() => {
      const root = document.querySelector('#wake-case');
      const result = {
        annotations: [...root.querySelectorAll('annotation[encoding="application/x-tex"]')].map((a) => a.textContent || ''),
        netMarker: document.documentElement.dataset.elmMfNet || ''
      };
      root.closest('section').remove();
      return result;
    });
    console.log('T5 wake annotations:', JSON.stringify(t5.annotations), 'marker:', t5.netMarker);
    assert(t5.annotations.some((t) => t.includes('b_p=')),
      `foreground return did not heal stranded damage: ${t5.annotations.join(' | ')}`);
    assert(t5.netMarker.includes('rescan'),
      `wake-up left no DOM-visible activity marker: ${t5.netMarker}`);

    console.log('Residue-safety tests passed.');
    await page.close();
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
