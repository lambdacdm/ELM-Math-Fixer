// Full mode (node + browser): raw-anchored replacement repairs cross-element
// math per the raw ground truth while keeping ELM shells (code theme,
// blockquote, table); without raw it falls back to fast with a degraded dot.
// Standalone: node tests/full-mode.test.js (same harness as browser.test.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const repoRoot = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'manifest.json'), 'utf8'));

function findPlaywrightChrome() {
  const bases = [
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright')
  ];
  if (fs.existsSync('/mnt/c/Users')) {
    for (const name of fs.readdirSync('/mnt/c/Users')) {
      if (name === 'Public' || name === 'Default') continue;
      bases.push(path.join('/mnt/c/Users', name, 'AppData', 'Local', 'ms-playwright'));
    }
  }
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

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    findPlaywrightChrome()
  ].filter(Boolean);

  return candidates.find((candidate) => fs.existsSync(candidate));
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

const DOC_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
<main>
  <section class="markdown" id="full-fixture">
    <p>中文指纹测试甲乙丙丁散文前缀内容</p>
    <p id="full-inline">公式 $L<em>n(z</em>1)$ 中文指纹测试甲乙丙丁结束</p>
    <h1 id="full-split-head">$$ E_2 =</h1>
    <p id="full-split-tail">\\operatorname{Ext}^1(\\mathbb{Q}) $$</p>
    <p id="full-currency">价格是 $5 别修我</p>
    <blockquote id="full-quote"><p>命题 $P<em>er</em>$ 成立</p></blockquote>
    <pre id="full-code-pre"><code class="language-latex">\\\\frac{a}{b}</code></pre>
  </section>
</main>
</body></html>`;

const RAW_MD = [
  '中文指纹测试甲乙丙丁散文前缀内容',
  '',
  '公式 $L_n(z_1)$ 中文指纹测试甲乙丙丁结束',
  '',
  '$$ E_2 =',
  '\\operatorname{Ext}^1(\\mathbb{Q}) $$',
  '',
  '价格是 $5 别修我',
  '',
  '命题 $P_{er}$ 成立',
  '',
  '> 引用中文指纹测试甲乙丙丁引用很长 $Q_{ed}$ 结束',
  '',
  '```latex',
  '\\frac{a}{b}',
  '```'
].join('\n');

async function setupPage(browser, apiHandler) {
  const page = await browser.newPage();
  await page.route('https://elm.edina.ac.uk/**', (route) => {
    const url = route.request().url();
    if (url.includes('/api/chat-history')) return apiHandler(route);
    return route.fulfill({ status: 200, contentType: 'text/html', body: DOC_HTML });
  });
  await page.goto('https://elm.edina.ac.uk/c/test-chat');
  await loadContentScripts(page);
  return page;
}

(async () => {
  const executablePath = findChrome();
  if (!executablePath) throw new Error('Chrome was not found. Set CHROME_PATH to run browser tests.');

  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    // Case 1: raw pairs — full-mode replacement per raw, shells preserved.
    let currentRaw = RAW_MD;
    const hitPage = await setupPage(browser, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        chatId: 'chat-1',
        reply: [{ reply: currentRaw, id: 'r1', replyType: 'assistant', modelId: 'm', timestamp: 1 }]
      })
    }));
    await hitPage.waitForFunction(
      () => {
        const key = globalThis.ELMMathFixerRaw?.getCacheKey();
        return key != null && document.querySelector('#full-fixture')?.dataset.fullGen === key;
      },
      null,
      { timeout: 15000 }
    );
    await hitPage.waitForTimeout(1200);
    const hit = await hitPage.evaluate(() => {
      const toggle = document.querySelector('#elm-math-fixer-toggle');
      const doc = document.querySelector('#full-fixture > .elm-math-full-doc');
      return {
        docCount: document.querySelectorAll('#full-fixture > .elm-math-full-doc').length,
        tex: Array.from(doc?.querySelectorAll('annotation[encoding="application/x-tex"]') || [])
          .map((node) => node.textContent || '').join('|'),
        displays: doc?.querySelectorAll('.katex-display').length || 0,
        bodyText: doc?.textContent || '',
        codeText: doc?.querySelector('pre > code')?.textContent,
        codeClass: doc?.querySelector('pre > code')?.className,
        hasQuote: Boolean(doc?.querySelector('blockquote')),
        leftoverHeads: document.querySelectorAll('#full-fixture > h1').length,
        mode: toggle?.dataset.mode,
        degraded: toggle?.dataset.degraded,
        selectedFull: document.querySelector('#elm-math-fixer-toggle .elm-mf-mode[data-mode="full"]')?.getAttribute('aria-checked')
      };
    });
    assert(hit.docCount === 1, `expected one rebuilt doc, got ${hit.docCount}`);
    assert(hit.tex.includes('L_n(z_1)'), `em-split inline missing from doc: ${hit.tex}`);
    assert(hit.displays >= 1 && /E_2/.test(hit.tex) && hit.tex.includes('Ext'),
      `split display missing from doc: ${hit.tex}`);
    assert(hit.tex.includes('P_{er}') && hit.hasQuote, 'blockquote formula missing from doc');
    assert(hit.bodyText.includes('$5'), 'currency $5 text lost from doc');
    assert(!hit.tex.split('|').some((segment) => /^\s*\d[\d.,]*\s*$/.test(segment)),
      `currency rendered as math: ${hit.tex}`);
    assert(hit.codeText === '\\frac{a}{b}' && (hit.codeClass || '').includes('language-latex'),
      `fence not rebuilt as ELM-native code: ${hit.codeText} / ${hit.codeClass}`);
    assert(hit.leftoverHeads === 0, 'original split heads leaked outside the holder');
    assert(hit.mode === 'full' && hit.degraded === 'false', `mode/degraded wrong: ${hit.mode}/${hit.degraded}`);
    assert(hit.selectedFull === 'true', 'full radio not selected');

    const previousStamp = await hitPage.locator('#full-fixture').getAttribute('data-full-gen');
    assert(previousStamp != null, 'initial full stamp missing before raw refresh');
    currentRaw = RAW_MD.replace('L_n(z_1)', 'L_n(z_2)');
    await hitPage.evaluate(() => globalThis.ELMMathFixerRuntime.scan([document], true, { rawForce: true }));
    await hitPage.waitForFunction((oldStamp) => {
      const key = globalThis.ELMMathFixerRaw.getCacheKey();
      const fixture = document.querySelector('#full-fixture');
      const tex = Array.from(fixture.querySelectorAll('.elm-math-full-doc annotation[encoding="application/x-tex"]'))
        .map((node) => node.textContent);
      return key != null && key !== oldStamp && fixture.dataset.fullGen === key &&
        tex.includes('L_n(z_2)') && !tex.includes('L_n(z_1)');
    }, previousStamp, { timeout: 15000 });
    await hitPage.waitForTimeout(1200);
    const refreshed = await hitPage.evaluate(() => ({
      docs: document.querySelectorAll('#full-fixture .elm-math-full-doc').length,
      originals: document.querySelectorAll('#full-fixture .elm-math-full-original').length,
      stamp: document.querySelector('#full-fixture').dataset.fullGen,
      key: globalThis.ELMMathFixerRaw.getCacheKey(),
      raw: globalThis.ELMMathFixerRaw.getRawReplies(),
      tex: Array.from(document.querySelectorAll('#full-fixture .elm-math-full-doc annotation[encoding="application/x-tex"]'))
        .map((node) => node.textContent)
    }));
    assert(refreshed.docs === 1 && refreshed.originals === 1, 'raw refresh duplicated full-mode holders');
    assert(refreshed.key != null && refreshed.stamp === refreshed.key && refreshed.stamp !== previousStamp,
      'same-reply raw refresh did not retain a changed current stamp');
    assert(refreshed.raw.length === 1 && refreshed.raw[0] === currentRaw, 'same-reply raw response was not refreshed');
    assert(refreshed.tex.includes('L_n(z_2)') && !refreshed.tex.includes('L_n(z_1)'),
      'same-reply raw refresh reverted to the old annotation');

    // Off restores everything full mode touched.
    await hitPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle .elm-mf-mode[data-mode="off"]').click());
    await hitPage.waitForTimeout(900);
    const restored = await hitPage.evaluate(() => ({
      holders: document.querySelectorAll('#full-fixture .elm-math-full-original, #full-fixture .elm-math-full-doc').length,
      headVisible: getComputedStyle(document.querySelector('#full-split-head')).display !== 'none',
      codeText: document.querySelector('#full-code-pre code')?.textContent,
      stamp: document.querySelector('#full-fixture')?.dataset.fullGen || null
    }));
    assert(restored.holders === 0, 'off did not dismantle full-mode DOM');
    assert(restored.headVisible, 'off left the split head hidden');
    assert((restored.codeText || '').includes('\\\\frac'), 'off did not restore code doubling');
    assert(restored.stamp === null || restored.stamp === undefined, 'off left a stale full stamp');
    await hitPage.close();

    const devPage = await setupPage(browser, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        chatId: 'chat-dev',
        reply: [{ reply: RAW_MD, id: 'r-dev', replyType: 'assistant', timestamp: 1 }]
      })
    }));
    const devPanel = devPage.locator('#elm-math-fixer-dev-panel');
    const devToggle = devPage.locator('#elm-math-fixer-toggle');
    assert(!await devPanel.isVisible(), 'diagnostics auto-opened without localStorage opt-in');
    const modeBeforeAlt = await devPage.evaluate(() => ({
      mode: globalThis.ELMMathFixerUI.getFixerMode(),
      stored: localStorage.getItem('elmMathFixerMode'),
      radios: Array.from(document.querySelectorAll('#elm-math-fixer-toggle [role="radio"]'))
        .map((radio) => radio.getAttribute('aria-checked'))
    }));
    for (const target of ['off', 'fast', 'full', 'padding']) {
      for (const open of [true, false]) {
        if (target === 'padding') {
          const point = await devToggle.evaluate((toggle) => {
            const rect = toggle.getBoundingClientRect();
            const radios = toggle.querySelectorAll('[role="radio"]');
            const first = radios[0].getBoundingClientRect();
            const second = radios[1].getBoundingClientRect();
            const x = (first.right + second.left) / 2;
            const y = rect.top + rect.height / 2;
            const target = document.elementFromPoint(x, y);
            return { x, y, isPadding: target === toggle, target: target?.outerHTML.slice(0, 300) };
          });
          assert(point.isPadding, `Alt-click padding point must target the group, not a radio: ${JSON.stringify(point)}`);
          await devPage.keyboard.down('Alt');
          try {
            await devPage.mouse.click(point.x, point.y);
          } finally {
            await devPage.keyboard.up('Alt');
          }
        } else {
          await devToggle.locator(`[data-mode="${target}"]`).click({ modifiers: ['Alt'] });
        }
        await devPanel.waitFor({ state: open ? 'visible' : 'hidden' });
        const state = await devPage.evaluate(() => ({
          mode: globalThis.ELMMathFixerUI.getFixerMode(),
          stored: localStorage.getItem('elmMathFixerMode'),
          radios: Array.from(document.querySelectorAll('#elm-math-fixer-toggle [role="radio"]'))
            .map((radio) => radio.getAttribute('aria-checked')),
          uiMode: document.querySelector('#elm-math-fixer-toggle').dataset.mode,
          hidden: document.querySelector('#elm-math-fixer-dev-panel').hidden,
          display: getComputedStyle(document.querySelector('#elm-math-fixer-dev-panel')).display
        }));
        assert(state.mode === modeBeforeAlt.mode && state.uiMode === modeBeforeAlt.mode &&
          state.stored === modeBeforeAlt.stored && JSON.stringify(state.radios) === JSON.stringify(modeBeforeAlt.radios),
        `Alt-click ${target} changed mode while ${open ? 'opening' : 'closing'} diagnostics`);
        assert(state.hidden === !open && (state.display !== 'none') === open,
          `Alt-click ${target} did not ${open ? 'show' : 'hide'} diagnostics`);
      }
    }
    await devToggle.locator('[data-mode="full"]').click({ modifiers: ['Alt'] });
    const panelStyle = await devPanel.evaluate((panel) => {
      const style = getComputedStyle(panel);
      const rect = panel.getBoundingClientRect();
      return {
        display: style.display,
        visibility: style.visibility,
        position: style.position,
        background: style.backgroundColor,
        color: style.color,
        border: style.borderTopWidth,
        padding: style.paddingTop,
        zIndex: style.zIndex,
        overflow: style.overflowY,
        width: rect.width,
        height: rect.height
      };
    });
    assert(panelStyle.display !== 'none' && panelStyle.visibility === 'visible' &&
      panelStyle.width > 0 && panelStyle.height > 0, 'open diagnostics has no visible layout');
    assert(panelStyle.position === 'fixed' && panelStyle.background === 'rgb(255, 255, 255)' &&
      panelStyle.color === 'rgb(31, 41, 51)' && parseFloat(panelStyle.border) > 0 &&
      parseFloat(panelStyle.padding) > 0 && Number(panelStyle.zIndex) >= 9999 && panelStyle.overflow === 'auto',
    `diagnostics computed styling missing: ${JSON.stringify(panelStyle)}`);

    const diagnosticPreview = '<img id="diagnostic-preview"> literal diagnostic text';
    await devPage.evaluate((preview) => {
      const raw = globalThis.ELMMathFixerRaw;
      const originalReport = raw.getPairingReport;
      const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      globalThis.restoreDiagnosticStubs = () => {
        raw.getPairingReport = originalReport;
        if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
        else delete navigator.clipboard;
        delete globalThis.diagnosticCopiedText;
        delete globalThis.restoreDiagnosticStubs;
      };
      raw.getPairingReport = () => ({
        ...originalReport(),
        decisions: [{ preview, replyId: 'r-dev', paired: true, score: 100, orderOk: true, reason: 'aligned' }]
      });
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text) => { globalThis.diagnosticCopiedText = text; } }
      });
    }, diagnosticPreview);
    try {
      assert(!(await devPanel.textContent()).includes(diagnosticPreview), 'diagnostic preview appeared before refresh');
      await devPanel.getByRole('button', { name: 'Refresh snapshot', exact: true }).click();
      assert((await devPanel.textContent()).includes(diagnosticPreview), 'refresh did not render the diagnostic preview as text');
      assert(await devPanel.locator('img, #diagnostic-preview').count() === 0, 'diagnostic preview created an HTML element');
      await devPanel.getByRole('button', { name: 'Copy JSON', exact: true }).click();
      await devPage.waitForFunction(() => typeof globalThis.diagnosticCopiedText === 'string');
      const copied = JSON.parse(await devPage.evaluate(() => globalThis.diagnosticCopiedText));
      assert(copied.pairing.decisions[0].preview === diagnosticPreview, 'copy did not preserve the literal diagnostic preview');
      assert(copied.mode === modeBeforeAlt.mode, 'copy reported a changed mode');
      assert(await devPanel.getByRole('button', { name: 'Copied', exact: true }).isVisible(), 'copy success feedback missing');
      assert(await devPage.locator('#diagnostic-preview').count() === 0, 'copy created an HTML element from the preview');
    } finally {
      await devPage.evaluate(() => globalThis.restoreDiagnosticStubs());
    }
    await devPanel.getByRole('button', { name: 'Refresh snapshot', exact: true }).click();
    assert(!(await devPanel.textContent()).includes(diagnosticPreview), 'diagnostic report stub was not restored');
    await devPanel.getByRole('button', { name: 'Close diagnostics panel', exact: true }).click();
    await devPanel.waitFor({ state: 'hidden' });
    await devPage.evaluate(() => localStorage.setItem('elmMathFixerDev', '1'));
    await devPage.reload();
    await loadContentScripts(devPage);
    await devPanel.waitFor({ state: 'visible' });
    assert(await devPanel.count() === 1, 'localStorage opt-in created duplicate diagnostics panels');
    assert(await devToggle.getAttribute('data-mode') === modeBeforeAlt.mode, 'diagnostics opt-in reload changed mode');
    await devPanel.getByRole('button', { name: 'Close diagnostics panel', exact: true }).click();
    await devPanel.waitFor({ state: 'hidden' });
    await devPage.evaluate(() => {
      globalThis.ELMMathFixerRuntime.scan();
      globalThis.ELMMathFixerUI.ensurePromptLauncher();
      window.dispatchEvent(new Event('resize'));
    });
    await devPage.waitForTimeout(1200);
    assert(await devPanel.count() === 1 && !await devPanel.isVisible(), 'opt-in diagnostics reopened after being closed in the same load');
    assert(await devPage.evaluate(() => localStorage.getItem('elmMathFixerDev')) === '1', 'closing diagnostics removed the opt-in');
    await devPage.close();

    // Case 2: raw unavailable — fast fallback with degraded dot.
    const missPage = await setupPage(browser, (route) => route.fulfill({ status: 500, body: 'err' }));
    await missPage.waitForFunction(
      () => document.querySelectorAll('#full-inline .katex').length > 0,
      null,
      { timeout: 15000 }
    );
    const miss = await missPage.evaluate(() => ({
      degraded: document.querySelector('#elm-math-fixer-toggle')?.dataset.degraded,
      stamps: document.querySelectorAll('#full-fixture[data-full-gen]').length,
      katex: document.querySelectorAll('#full-inline .katex').length
    }));
    assert(miss.degraded === 'true', 'missing raw did not flag the degraded dot');
    assert(miss.stamps === 0, 'missing raw must not stamp full containers');
    assert(miss.katex > 0, 'fast fallback lost a repair it used to make');
    await missPage.close();

    // Case 3: platform-rendered native math inside the container must not crash
    // the virtual model (native placeholder branch) and neighbors still heal.
    const nativePage = await browser.newPage();
    await nativePage.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body><main>
      <section class="markdown" id="native-fixture">
        <p>\u6b63\u786e\u516c\u5f0f\u4e2d\u6587\u6307\u7eb9\u6d4b\u8bd5\u7532\u4e59\u4e19\u4e01\u524d\u8a00\u5f88\u957f\u5f88\u957f <span id="native-slot"></span> \u4e2d\u6587\u6307\u7eb9\u6d4b\u8bd5\u7532\u4e59\u4e19\u4e01\u95f4\u9694\u5f88\u957f\u5f88\u957f</p>
        <p id="native-neighbor">\u574f\u516c\u5f0f $Q<em>w</em>$ \u4e2d\u6587\u6307\u7eb9\u6d4b\u8bd5\u7532\u4e59\u4e19\u4e01\u5c3e\u5df4\u5f88\u957f\u5f88\u957f</p>
      </section>
    </main></body></html>`);
    for (const relativePath of [
      'katex/katex.min.js',
      'katex/contrib/auto-render.min.js',
      'math-core.js',
      'math-repair.js',
      'full-math.js'
    ]) {
      await nativePage.addScriptTag({ path: path.join(repoRoot, relativePath) });
    }
    const nativeRaw = '\u6b63\u786e\u516c\u5f0f\u4e2d\u6587\u6307\u7eb9\u6d4b\u8bd5\u7532\u4e59\u4e19\u4e01\u524d\u8a00\u5f88\u957f\u5f88\u957f $R_1$ \u4e2d\u6587\u6307\u7eb9\u6d4b\u8bd5\u7532\u4e59\u4e19\u4e01\u95f4\u9694\u5f88\u957f\u5f88\u957f\n\n\u574f\u516c\u5f0f $Q_w$ \u4e2d\u6587\u6307\u7eb9\u6d4b\u8bd5\u7532\u4e59\u4e19\u4e01\u5c3e\u5df4\u5f88\u957f\u5f88\u957f';
    const native = await nativePage.evaluate((raw) => {
      document.querySelector('#native-slot').innerHTML =
        globalThis.katex.renderToString('R_1', { throwOnError: false });
      let status = null;
      let error = null;
      try {
        status = globalThis.ELMMathFixerFull.processContainerFull(
          document.querySelector('#native-fixture'), raw, 'native-key'
        );
      } catch (e) {
        error = e.message;
      }
      return {
        status,
        error,
        tex: Array.from(document.querySelectorAll(
          '#native-fixture annotation[encoding="application/x-tex"]'
        )).map((node) => node.textContent || '').join('|'),
        stamped: document.querySelector('#native-fixture')?.dataset.fullGen || null
      };
    }, nativeRaw);
    assert(native.error === null, `native placeholder branch threw: ${native.error}`);
    assert(native.tex.includes('R_1') && native.tex.includes('Q_w'),
      `native mix incorrect: ${native.tex}`);
    assert(native.stamped === 'native-key', 'native container was not stamped');
    await nativePage.close();

    // Case 4: doc rebuild — h1-split display runs become ONE vanilla block.
    const DOC4_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
<main>
  <section class="markdown" id="doc-fixture">
    <h1>$$ E_2 =</h1>
    <p>\\operatorname{Ext}^1(\\mathbb{Q}) $$ 中文指纹测试甲乙丙丁散文很长很长很长</p>
    <h1>定义中文指纹测试甲乙丙丁标题很长很长</h1>
    <p>$$G_S^{\\mathrm{cris}}$$ 才是 $\\mathcal{G}_S$ 的规范商中文指纹测试甲乙丙丁结束很长</p>
    <ul><li>残留列表中文指纹测试甲乙丙丁列表很长</li></ul>
    <pre><code class="language-latex">\\\\frac{a}{b}</code></pre>
    <table><tr><td>残留表格中文指纹测试甲乙丙丁表格很长</td></tr></table>
  </section>
  <div id="doc-footer">Search results used for answer: <a href="https://example.com/x">example</a></div>
  <section class="markdown" id="doc-foreign">
    <p>正文中文指纹测试甲乙丙丁外文很长很长很长 $v_1$ 结束</p>
    <div class="search-box">Search results used for answer: <a href="https://example.com/y">other</a></div>
  </section>
</main>
</body></html>`;
    const DOC4_RAW = [
      '$$ E_2 =',
      '\\operatorname{Ext}^1(\\mathbb{Q}) $$ 中文指纹测试甲乙丙丁散文很长很长很长',
      '',
      '定义中文指纹测试甲乙丙丁标题很长很长',
      '',
      '$$G_S^{\\mathrm{cris}}$$ 才是 $\\mathcal{G}_S$ 的规范商中文指纹测试甲乙丙丁结束很长',
      '',
      '- 残留列表中文指纹测试甲乙丙丁列表很长',
      '',
      '```latex',
      '\\frac{a}{b}',
      '```',
      '',
      '| 甲 | 乙 |',
      '| -- | -- |',
      '| 中文指纹测试甲乙丙丁表格很长 | $t_1$ |'
    ].join('\n');
    const FOREIGN_RAW = '正文中文指纹测试甲乙丙丁外文很长很长很长 $v_1$ 结束';
    const docPage = await browser.newPage();
    await docPage.route('https://elm.edina.ac.uk/**', (route) => {
      const url = route.request().url();
      if (url.includes('/api/chat-history')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            chatId: 'chat-4',
            reply: [
              { reply: DOC4_RAW, id: 'r4', replyType: 'assistant', modelId: 'm', timestamp: 1 },
              { reply: FOREIGN_RAW, id: 'r5', replyType: 'assistant', modelId: 'm', timestamp: 2 }
            ]
          })
        });
      }
      return route.fulfill({ status: 200, contentType: 'text/html', body: DOC4_HTML });
    });
    await docPage.goto('https://elm.edina.ac.uk/c/test-doc');
    await loadContentScripts(docPage);
    await docPage.waitForFunction(
      () => {
        const key = globalThis.ELMMathFixerRaw?.getCacheKey();
        return key != null && document.querySelector('#doc-fixture')?.dataset.fullGen === key;
      },
      null,
      { timeout: 15000 }
    );
    await docPage.waitForTimeout(1200);
    const rebuilt = await docPage.evaluate(() => {
      const fixture = document.querySelector('#doc-fixture');
      const docs = fixture.querySelectorAll(':scope > .elm-math-full-doc');
      const classes = Array.from(fixture.querySelectorAll('.elm-math-full-doc [class]'))
        .flatMap((el) => (el.getAttribute('class') || '').split(/\s+/).filter(Boolean));
      return {
        docCount: docs.length,
        displays: fixture.querySelectorAll('.elm-math-full-doc .katex-display').length,
        inlineTex: Array.from(fixture.querySelectorAll('.elm-math-full-doc annotation[encoding="application/x-tex"]'))
          .map((node) => node.textContent || '').join('|'),
        codeText: fixture.querySelector('.elm-math-full-doc pre > code')?.textContent,
        codeClass: fixture.querySelector('.elm-math-full-doc pre > code')?.className,
        hasTable: Boolean(fixture.querySelector('.elm-math-full-doc table')),
        hasList: Boolean(fixture.querySelector('.elm-math-full-doc ul')),
        foreignClasses: classes.filter((one) =>
          !/^(katex|katex-display|katex-mathml|katex-html|base|strut|vlist|vlist-r|vlist-s|vlist-t|vlist-t2|sizing|pstrut|mord|mop|mbin|mrel|mopen|mclose|mpunct|minner|mspace|mtight|delimsizing|reset-size6|size3|mathnormal|mathrm|mathbb|mathcal|boldsymbol|amsrm|mainrm|mainit|mainbf|textit|textbf|mfrac|msupsub|msubsup|delimcenter|sizingreset|language-latex)$/.test(one)),
        footerIntact: document.querySelector('#doc-footer a')?.getAttribute('href'),
        footerOutside: !document.querySelector('#doc-footer')?.closest('.elm-math-full-doc'),
        foreignDoc: document.querySelectorAll('#doc-foreign .elm-math-full-doc').length,
        foreignStamped: Boolean(document.querySelector('#doc-foreign[data-full-gen]')),
        foreignBoxVisible: Boolean(document.querySelector('#doc-foreign .search-box')?.offsetParent),
        foreignMath: Array.from(document.querySelectorAll('#doc-foreign annotation[encoding="application/x-tex"]'))
          .map((node) => node.textContent || '').join('|')
      };
    });
    assert(rebuilt.docCount === 1, `expected one rebuilt doc block, got ${rebuilt.docCount}`);
    assert(rebuilt.displays >= 2, `display formulas missing: ${rebuilt.displays}`);
    assert(rebuilt.inlineTex.includes('\\mathcal{G}_S') && rebuilt.inlineTex.includes('t_1'),
      `inline math missing: ${rebuilt.inlineTex}`);
    assert(rebuilt.codeText === '\\frac{a}{b}' && (rebuilt.codeClass || '').includes('language-latex'),
      `fence not rebuilt as ELM-native code: ${rebuilt.codeText} / ${rebuilt.codeClass}`);
    assert(rebuilt.hasTable && rebuilt.hasList, 'table/list missing from rebuilt doc');
    assert(rebuilt.foreignClasses.length === 0,
      `non-ELM classes leaked: ${rebuilt.foreignClasses.join(', ')}`);
    assert(rebuilt.footerIntact === 'https://example.com/x' && rebuilt.footerOutside,
      'sibling footer was swallowed or altered by the rebuild');
    assert(rebuilt.foreignDoc === 0 && !rebuilt.foreignStamped,
      'foreign-chrome container must skip full surgery entirely');
    assert(rebuilt.foreignBoxVisible, 'foreign-chrome container hid injected content');
    assert(rebuilt.foreignMath.includes('v_1'), 'foreign-chrome container lost fast repair');

    // Off restores the doc rebuild byte-faithfully enough to re-navigate.
    await docPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle .elm-mf-mode[data-mode="off"]').click());
    await docPage.waitForTimeout(900);
    const docRestored = await docPage.evaluate(() => ({
      docs: document.querySelectorAll('#doc-fixture .elm-math-full-doc').length,
      heads: document.querySelectorAll('#doc-fixture h1').length,
      footer: document.querySelector('#doc-footer a')?.getAttribute('href')
    }));
    assert(docRestored.docs === 0 && docRestored.heads >= 1, 'off did not dismantle the rebuilt doc');
    assert(docRestored.footer === 'https://example.com/x', 'off touched the footer');
    await docPage.close();

    // Case 5: Markdown-heavy reply where every >=12-char prose chunk carries
    // Markdown syntax must still align via doc rebuild and never lose prose.
    const MD_HEAVY_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
<main>
  <section class="markdown" id="md-heavy">
    <h3>1. <strong>核心定理</strong></h3>
    <p><strong>对于任意连续函数</strong> $f<em>x(t</em>1)$ 满足</p>
    <ul><li><strong>第一步</strong>：计算 $$a_1 + b_1$$</li></ul>
  </section>
</main>
</body></html>`;
    const MD_HEAVY_RAW = [
      '### 1. **核心定理**',
      '',
      '**对于任意连续函数** $f_x(t_1)$ 满足',
      '',
      '- **第一步**：计算 $$a_1 + b_1$$'
    ].join('\n');
    const mdPage = await browser.newPage();
    await mdPage.route('https://elm.edina.ac.uk/**', (route) => {
      const url = route.request().url();
      if (url.includes('/api/chat-history')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            chatId: 'chat-md',
            reply: [{ reply: MD_HEAVY_RAW, id: 'r-md', replyType: 'assistant', modelId: 'm', timestamp: 1 }]
          })
        });
      }
      return route.fulfill({ status: 200, contentType: 'text/html', body: MD_HEAVY_HTML });
    });
    await mdPage.goto('https://elm.edina.ac.uk/c/test-md');
    await loadContentScripts(mdPage);
    await mdPage.waitForFunction(
      () => {
        const key = globalThis.ELMMathFixerRaw?.getCacheKey();
        return key != null && document.querySelector('#md-heavy')?.dataset.fullGen === key;
      },
      null,
      { timeout: 15000 }
    );
    const mdResult = await mdPage.evaluate(() => {
      const doc = document.querySelector('#md-heavy > .elm-math-full-doc');
      return {
        docCount: document.querySelectorAll('#md-heavy > .elm-math-full-doc').length,
        text: doc?.textContent || '',
        tex: Array.from(doc?.querySelectorAll('annotation[encoding="application/x-tex"]') || [])
          .map((n) => n.textContent || '').join('|')
      };
    });
    assert(mdResult.docCount === 1, `markdown-heavy reply did not rebuild via doc: ${mdResult.docCount}`);
    assert(
      mdResult.text.includes('核心定理') && mdResult.text.includes('对于任意连续函数') && mdResult.text.includes('第一步'),
      `markdown-heavy reply lost prose: ${mdResult.text}`
    );
    assert(mdResult.tex.includes('f_x(t_1)') && mdResult.tex.includes('a_1 + b_1'),
      `markdown-heavy reply lost math: ${mdResult.tex}`);
    await mdPage.close();

    // Case 6: Dense-math reply where every prose chunk is < 12 chars (yet pairs
    // via a 4-char CJK run) must keep all prose and render all formulas.
    const DENSE_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
<main>
  <section class="markdown" id="dense-fixture">
    <p>设 $a<em>1=1$，则有 $b</em>1=2$，代入得</p>
    <p>$$c_1=3$$</p>
    <p>，因此可知。</p>
  </section>
</main>
</body></html>`;
    const DENSE_RAW = '设 $a_1=1$，则有 $b_1=2$，代入得 $$c_1=3$$，因此可知。';
    const densePage = await browser.newPage();
    await densePage.route('https://elm.edina.ac.uk/**', (route) => {
      const url = route.request().url();
      if (url.includes('/api/chat-history')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            chatId: 'chat-dense',
            reply: [{ reply: DENSE_RAW, id: 'r-dense', replyType: 'assistant', modelId: 'm', timestamp: 1 }]
          })
        });
      }
      return route.fulfill({ status: 200, contentType: 'text/html', body: DENSE_HTML });
    });
    await densePage.goto('https://elm.edina.ac.uk/c/test-dense');
    await loadContentScripts(densePage);
    await densePage.waitForFunction(
      () => {
        const key = globalThis.ELMMathFixerRaw?.getCacheKey();
        return key != null && document.querySelector('#dense-fixture')?.dataset.fullGen === key;
      },
      null,
      { timeout: 15000 }
    );
    const denseResult = await densePage.evaluate(() => {
      const fixture = document.querySelector('#dense-fixture');
      return {
        text: fixture?.textContent || '',
        tex: Array.from(fixture?.querySelectorAll('annotation[encoding="application/x-tex"]') || [])
          .map((n) => n.textContent || '').join('|')
      };
    });
    assert(
      ['设', '则有', '代入得', '因此可知'].every((w) => denseResult.text.includes(w)),
      `dense-math reply lost prose: ${denseResult.text}`
    );
    assert(
      denseResult.tex.includes('a_1=1') && denseResult.tex.includes('b_1=2') && denseResult.tex.includes('c_1=3'),
      `dense-math reply lost math: ${denseResult.tex}`
    );
    await densePage.close();

    // Case 7: Direct processContainerFull safety + pure-math vs short-prose fallback.
    const safetyPage = await browser.newPage();
    await safetyPage.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
<header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
<main>
  <section class="markdown" id="short-prose-direct"><p>解：$x_1 = 2$</p></section>
  <section class="markdown" id="gap-prose-direct">
    <p>前置长文中文指纹测试甲乙丙丁</p>
    <p>$u_1$ 干 $v_1$</p>
    <p>后置长文中文指纹测试甲乙丙丁</p>
  </section>
  <section class="markdown" id="pure-math-direct"><p>$$E = mc^2$$</p></section>
</main>
</body></html>`);
    for (const relativePath of [
      'katex/katex.min.js',
      'katex/contrib/auto-render.min.js',
      'math-core.js',
      'math-repair.js',
      'full-math.js'
    ]) {
      await safetyPage.addScriptTag({ path: path.join(repoRoot, relativePath) });
    }
    const safety = await safetyPage.evaluate(() => {
      const shortEl = document.querySelector('#short-prose-direct');
      const shortStatus = globalThis.ELMMathFixerFull.processContainerFull(shortEl, '解：$x_1 = 2$', 'k1');
      const gapEl = document.querySelector('#gap-prose-direct');
      const gapStatus = globalThis.ELMMathFixerFull.processContainerFull(
        gapEl,
        '前置长文中文指纹测试甲乙丙丁 $u_1$ 干 $v_1$ 后置长文中文指纹测试甲乙丙丁',
        'k2'
      );
      const pureEl = document.querySelector('#pure-math-direct');
      const pureStatus = globalThis.ELMMathFixerFull.processContainerFull(pureEl, '$$E = mc^2$$', 'k3');
      return {
        shortStatus,
        shortVisibleText: Array.from(shortEl.querySelectorAll('p'))
          .filter((p) => getComputedStyle(p).display !== 'none')
          .map((p) => p.textContent || '').join(''),
        shortBlocks: shortEl.querySelectorAll('.elm-math-full-block').length,
        gapStatus,
        gapText: Array.from(gapEl.querySelectorAll('p'))
          .filter((p) => getComputedStyle(p).display !== 'none')
          .map((p) => p.textContent || '').join(''),
        pureStatus,
        pureDisplay: pureEl.querySelectorAll('.elm-math-full-block .katex-display').length
      };
    });
    assert(safety.shortStatus === 'no-anchors', `short prose did not refuse whole fallback: ${safety.shortStatus}`);
    assert(safety.shortVisibleText.includes('解：') && safety.shortBlocks === 0,
      `short prose was hidden/replaced: ${safety.shortVisibleText}`);
    assert(safety.gapText.includes('干'), `gap patch swallowed unanchored short prose: ${safety.gapText}`);
    assert(safety.pureStatus === 'rendered' && safety.pureDisplay === 1,
      `pure math fallback stopped working: ${safety.pureStatus} / ${safety.pureDisplay}`);
    await safetyPage.close();

    // Case 8: Runtime full-mode falls back to fast when short-prose container is unanchored.
    const TINY_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
<main><section class="markdown" id="tiny-fixture"><p>解：$x_1 = 2$</p></section></main>
</body></html>`;
    const tinyPage = await browser.newPage();
    await tinyPage.route('https://elm.edina.ac.uk/**', (route) => {
      const url = route.request().url();
      if (url.includes('/api/chat-history')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            chatId: 'chat-tiny',
            reply: [{ reply: '解：$x_1 = 2$', id: 'r-tiny', replyType: 'assistant', modelId: 'm', timestamp: 1 }]
          })
        });
      }
      return route.fulfill({ status: 200, contentType: 'text/html', body: TINY_HTML });
    });
    await tinyPage.goto('https://elm.edina.ac.uk/c/test-tiny');
    await loadContentScripts(tinyPage);
    await tinyPage.waitForFunction(
      () => document.querySelectorAll('#tiny-fixture .katex').length > 0,
      null,
      { timeout: 15000 }
    );
    const tinyResult = await tinyPage.evaluate(() => ({
      text: document.querySelector('#tiny-fixture')?.textContent || '',
      tex: Array.from(document.querySelectorAll('#tiny-fixture annotation[encoding="application/x-tex"]'))
        .map((n) => n.textContent || '').join('|'),
      blocks: document.querySelectorAll('#tiny-fixture .elm-math-full-block').length
    }));
    assert(tinyResult.text.includes('解：'), `tiny reply lost prose in runtime fallback: ${tinyResult.text}`);
    assert(tinyResult.tex.includes('x_1 = 2'), `tiny reply lost math in runtime fallback: ${tinyResult.tex}`);
    assert(tinyResult.blocks === 0, 'tiny reply must not trigger whole-container math-only block');
    await tinyPage.close();

    // Case 9: Fast -> Full transition + re-scan with new reply + full-doc edge
    // cases (stars in math, CJK in math, unknown cmd in red, list-indented display math).
    const TRANSITION_HTML = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
<main id="chat-main">
  <section class="markdown" id="trans-fixture">
    <p>中文过渡测试甲乙丙丁长散文 Dual $V^*$ and $W^*$ end.</p>
    <p>概率 $P(事件A) = 0.5$ 未知 $\\Ext^1(A, B)$ 结束</p>
    <ol><li>First:<pre><code>$$x_1 = 1$$</code></pre></li><li>Second</li></ol>
  </section>
</main>
</body></html>`;
    const TRANSITION_RAW = [
      '中文过渡测试甲乙丙丁长散文 Dual $V^*$ and $W^*$ end.',
      '',
      '概率 $P(事件A) = 0.5$ 未知 $\\Ext^1(A, B)$ 结束',
      '',
      '1. First:',
      '',
      '    $$x_1 = 1$$',
      '',
      '2. Second'
    ].join('\n');
    const SECOND_RAW = '第二条消息中文指纹甲乙丙丁很长很长 $z_9$ 结束';
    let transReplies = [
      { reply: TRANSITION_RAW, id: 'tr-1', replyType: 'assistant', modelId: 'm', timestamp: 1 }
    ];
    const transPage = await browser.newPage();
    await transPage.route('https://elm.edina.ac.uk/**', (route) => {
      const url = route.request().url();
      if (url.includes('/api/chat-history')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ chatId: 'chat-trans', reply: transReplies })
        });
      }
      return route.fulfill({ status: 200, contentType: 'text/html', body: TRANSITION_HTML });
    });
    await transPage.addInitScript(() => {
      localStorage.setItem('elmMathFixerMode', 'fast');
    });
    await transPage.goto('https://elm.edina.ac.uk/c/test-trans');
    await loadContentScripts(transPage);
    await transPage.waitForFunction(
      () => document.querySelectorAll('#trans-fixture .elm-math-rescued-wrapper').length > 0,
      null,
      { timeout: 15000 }
    );
    // Switch Fast -> Full via UI click.
    await transPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle .elm-mf-mode[data-mode="full"]').click());
    await transPage.waitForFunction(
      () => {
        const key = globalThis.ELMMathFixerRaw?.getCacheKey();
        return key != null && document.querySelector('#trans-fixture')?.dataset.fullGen === key;
      },
      null,
      { timeout: 15000 }
    );
    await transPage.waitForTimeout(400);
    const transFull = await transPage.evaluate(() => {
      const doc = document.querySelector('#trans-fixture > .elm-math-full-doc');
      return {
        docCount: document.querySelectorAll('#trans-fixture > .elm-math-full-doc').length,
        emCount: doc?.querySelectorAll('em').length || 0,
        preCount: doc?.querySelectorAll('pre').length || 0,
        katexCount: doc?.querySelectorAll('.katex').length || 0,
        katexErrorCount: doc?.querySelectorAll('.katex-error').length || 0,
        hasRedExt: Boolean(doc && doc.innerHTML.includes('#cc0000')),
        tex: Array.from(doc?.querySelectorAll('annotation[encoding="application/x-tex"]') || [])
          .map((n) => n.textContent || '').join('|')
      };
    });
    assert(transFull.docCount === 1, `Fast->Full failed to rebuild doc: ${transFull.docCount}`);
    assert(transFull.emCount === 0, `Dual $V^*$ and $W^*$ wrongly created <em>: ${transFull.emCount}`);
    assert(transFull.preCount === 0, `List indented math wrongly created <pre>: ${transFull.preCount}`);
    assert(transFull.katexCount === 5, `Expected 5 KaTeX formulas in doc, got ${transFull.katexCount}`);
    assert(transFull.katexErrorCount === 0, `Unexpected katex-error in doc: ${transFull.katexErrorCount}`);
    assert(transFull.hasRedExt, 'Undefined command \\Ext did not render in red upright text');
    assert(transFull.tex.includes('V^*') && transFull.tex.includes('W^*') && transFull.tex.includes('x_1 = 1'),
      `Missing expected TeX annotations: ${transFull.tex}`);

    // Append a second message and force-rescan: first message must keep pairing
    // cleanly without doubled-annotation score drop.
    transReplies = [
      { reply: TRANSITION_RAW, id: 'tr-1', replyType: 'assistant', modelId: 'm', timestamp: 1 },
      { reply: SECOND_RAW, id: 'tr-2', replyType: 'assistant', modelId: 'm', timestamp: 2 }
    ];
    await transPage.evaluate(() => {
      const sec = document.createElement('section');
      sec.className = 'markdown';
      sec.id = 'trans-second';
      sec.innerHTML = '<p>第二条消息中文指纹甲乙丙丁很长很长 $z_9$ 结束</p>';
      document.querySelector('#chat-main').appendChild(sec);
      globalThis.ELMMathFixerRuntime.scan([document], true, { rawForce: true });
    });
    await transPage.waitForFunction(
      () => {
        const key = globalThis.ELMMathFixerRaw?.getCacheKey();
        return key != null &&
          document.querySelector('#trans-fixture')?.dataset.fullGen === key &&
          document.querySelector('#trans-second')?.dataset.fullGen === key;
      },
      null,
      { timeout: 15000 }
    );
    const afterAppend = await transPage.evaluate(() => ({
      firstDocs: document.querySelectorAll('#trans-fixture > .elm-math-full-doc').length,
      secondDocs: document.querySelectorAll('#trans-second > .elm-math-full-doc').length,
      degraded: document.querySelector('#elm-math-fixer-toggle')?.dataset.degraded
    }));
    assert(afterAppend.firstDocs === 1 && afterAppend.secondDocs === 1 && afterAppend.degraded === 'false',
      `Re-scan after append failed: ${JSON.stringify(afterAppend)}`);
    await transPage.close();

    console.log('Full-mode tests passed: raw-anchored rebuild, shells kept, off restores, miss degrades, native safe, doc rebuild.');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
