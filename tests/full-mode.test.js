// Full mode (node + browser): raw-anchored replacement repairs cross-element
// math per the raw ground truth while keeping ELM shells (code theme,
// blockquote, table); without raw it falls back to fast with a degraded dot.
// Standalone: node tests/full-mode.test.js (same harness as browser.test.js).
const path = require('path');
const { chromium } = require('playwright-core');
const {
  repoRoot,
  manifest,
  findChrome,
  assert,
  loadContentScripts
} = require('./helpers/browser-harness');

const bundledKatexVersion = require(path.join(repoRoot, 'katex', 'katex.min.js')).version;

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

async function loadScripts(page, files) {
  for (const relativePath of files) {
    await page.addScriptTag({ path: path.join(repoRoot, relativePath) });
  }
}

async function setupPage(browser, apiOrOptions, maybeOptions) {
  const opts = typeof apiOrOptions === 'function'
    ? { ...(maybeOptions || {}), apiHandler: apiOrOptions }
    : (apiOrOptions || {});
  const page = await browser.newPage(opts.viewport ? { viewport: opts.viewport } : undefined);
  await page.route('https://elm.edina.ac.uk/**', (route) => {
    const url = route.request().url();
    if (opts.routeHandler) return opts.routeHandler(route);
    if (url.includes('/api/chat-history')) {
      if (opts.apiHandler) return opts.apiHandler(route);
      if (opts.json !== undefined) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(opts.json)
        });
      }
    }
    return route.fulfill({ status: 200, contentType: 'text/html', body: opts.html || DOC_HTML });
  });
  for (const entry of opts.initScripts || []) {
    if (Array.isArray(entry)) await page.addInitScript(entry[0], entry[1]);
    else await page.addInitScript(entry);
  }
  await page.goto(opts.url || 'https://elm.edina.ac.uk/c/test-chat');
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
    let hitFetchCount = 0;
    const hitPage = await setupPage(browser, (route) => {
      hitFetchCount += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          chatId: 'chat-1',
          reply: [{ reply: currentRaw, id: 'r1', replyType: 'assistant', modelId: 'm', timestamp: 1 }]
        })
      });
    });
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
        switchRole: toggle?.getAttribute('role'),
        ariaChecked: toggle?.getAttribute('aria-checked'),
        enabledAttr: toggle?.dataset.enabled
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
    assert(hit.mode === 'auto' && hit.degraded === 'false', `mode/degraded wrong: ${hit.mode}/${hit.degraded}`);
    assert(hit.switchRole === 'switch' && hit.ariaChecked === 'true' && hit.enabledAttr === 'true',
      `single switch not active: ${hit.switchRole}/${hit.ariaChecked}/${hit.enabledAttr}`);

    // Unrelated DOM mutations (body tooltip, body/header class/style changes) must not
    // trigger redundant raw fetches, perfStats.scans bumps, cache revisions, or doc rebuilds.
    const idleBaseline = await hitPage.evaluate(() => {
      window.__docRefBeforeUnrelated = document.querySelector('#full-fixture > .elm-math-full-doc');
      return {
        scans: globalThis.ELMMathFixerRuntime?.getPerfStats?.()?.scans || 0,
        key: globalThis.ELMMathFixerRaw?.getCacheKey?.() || null
      };
    });
    const fetchCountBeforeUnrelated = hitFetchCount;
    await hitPage.evaluate(() => {
      const tip = document.createElement('div');
      tip.id = 'unrelated-elm-tooltip';
      tip.textContent = 'Hover tip';
      document.body.appendChild(tip);
      document.body.classList.toggle('elm-idle-hover');
      document.querySelector('header').style.opacity = '0.99';
      tip.remove();
    });
    await hitPage.waitForTimeout(1100);
    const afterUnrelated = await hitPage.evaluate(() => ({
      scans: globalThis.ELMMathFixerRuntime?.getPerfStats?.()?.scans || 0,
      key: globalThis.ELMMathFixerRaw?.getCacheKey?.() || null,
      sameDocRef: document.querySelector('#full-fixture > .elm-math-full-doc') === window.__docRefBeforeUnrelated
    }));
    assert(hitFetchCount === fetchCountBeforeUnrelated,
      `unrelated DOM activity triggered extra raw fetches: ${fetchCountBeforeUnrelated} -> ${hitFetchCount}`);
    assert(afterUnrelated.scans === idleBaseline.scans,
      `unrelated DOM activity incremented perfStats.scans: ${idleBaseline.scans} -> ${afterUnrelated.scans}`);
    assert(afterUnrelated.key === idleBaseline.key,
      `unrelated DOM activity changed cache key: ${idleBaseline.key} -> ${afterUnrelated.key}`);
    assert(afterUnrelated.sameDocRef, 'unrelated DOM activity rebuilt .elm-math-full-doc');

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
    await hitPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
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
      enabled: globalThis.ELMMathFixerUI.isFixerEnabled(),
      mode: globalThis.ELMMathFixerUI.getFixerMode(),
      storedEnabled: localStorage.getItem('elmMathFixerEnabled'),
      storedMode: localStorage.getItem('elmMathFixerMode'),
      ariaChecked: document.querySelector('#elm-math-fixer-toggle')?.getAttribute('aria-checked')
    }));
    for (const selector of ['#elm-math-fixer-toggle', '#elm-math-fixer-toggle .elm-mf-power-icon']) {
      for (const open of [true, false]) {
        await devPage.locator(selector).click({ modifiers: ['Alt'] });
        await devPanel.waitFor({ state: open ? 'visible' : 'hidden' });
        const state = await devPage.evaluate(() => ({
          enabled: globalThis.ELMMathFixerUI.isFixerEnabled(),
          mode: globalThis.ELMMathFixerUI.getFixerMode(),
          storedEnabled: localStorage.getItem('elmMathFixerEnabled'),
          storedMode: localStorage.getItem('elmMathFixerMode'),
          ariaChecked: document.querySelector('#elm-math-fixer-toggle')?.getAttribute('aria-checked'),
          uiMode: document.querySelector('#elm-math-fixer-toggle').dataset.mode,
          hidden: document.querySelector('#elm-math-fixer-dev-panel').hidden,
          display: getComputedStyle(document.querySelector('#elm-math-fixer-dev-panel')).display
        }));
        assert(state.enabled === modeBeforeAlt.enabled && state.mode === modeBeforeAlt.mode &&
          state.uiMode === modeBeforeAlt.mode && state.storedEnabled === modeBeforeAlt.storedEnabled &&
          state.storedMode === modeBeforeAlt.storedMode && state.ariaChecked === modeBeforeAlt.ariaChecked,
        `Alt-click ${selector} changed toggle state while ${open ? 'opening' : 'closing'} diagnostics`);
        assert(state.hidden === !open && (state.display !== 'none') === open,
          `Alt-click ${selector} did not ${open ? 'show' : 'hide'} diagnostics`);
      }
    }
    await devToggle.click({ modifiers: ['Alt'] });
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
    await loadScripts(nativePage, [
      'katex/katex.min.js',
      'katex/contrib/auto-render.min.js',
      'math-core.js',
      'math-repair.js',
      'full-math.js'
    ]);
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
    <h1>于是 $$ p_\\varphi</h1>
    <p>\\eta_\\omega $$</p>
    <p>正文中文指纹测试甲乙丙丁外文很长很长很长 $v_1$ 结束</p>
    <div class="search-box">Search results used for answer: <a href="https://example.com/y">other</a></div>
  </section>
  <section class="markdown" id="doc-foreign-blocked">
    <p>阻塞中文指纹测试甲乙丙丁正文很长很长很长 $w_1$ 结束</p>
    <div class="meta">Generated by GPT-5</div>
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
    const FOREIGN_RAW = [
      '于是 $$ p_\\varphi =',
      '\\eta_\\omega $$',
      '',
      '正文中文指纹测试甲乙丙丁外文很长很长很长 $v_1$ 结束'
    ].join('\n');
    const BLOCKED_RAW = '阻塞中文指纹测试甲乙丙丁正文很长很长很长 $w_1$ 结束';
    const docPage = await setupPage(browser, {
      url: 'https://elm.edina.ac.uk/c/test-doc',
      html: DOC4_HTML,
      json: {
        chatId: 'chat-4',
        reply: [
          { reply: DOC4_RAW, id: 'r4', replyType: 'assistant', modelId: 'm', timestamp: 1 },
          { reply: FOREIGN_RAW, id: 'r5', replyType: 'assistant', modelId: 'm', timestamp: 2 },
          { reply: BLOCKED_RAW, id: 'r6', replyType: 'assistant', modelId: 'm', timestamp: 3 }
        ]
      }
    });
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
      const foreignSearch = document.querySelector('#doc-foreign .search-box');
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
          !/^(katex|katex-display|katex-mathml|katex-html|katex-accent|katex-base|katex-fix|katex-hdashline|katex-hline|katex-inner|katex-newline|katex-overlay|katex-overline|katex-root|katex-rule|katex-sizing|katex-smash|katex-sout|katex-stretchy|katex-strut|katex-tag|katex-thinbox|katex-underline|katex-vbox|reflectbox|base|strut|vlist|vlist-r|vlist-s|vlist-t|vlist-t2|sizing|pstrut|mord|mop|mbin|mrel|mopen|mclose|mpunct|minner|mspace|mtight|delimsizing|reset-size6|size3|mathnormal|mathrm|mathbb|mathcal|boldsymbol|amsrm|mainrm|mainit|mainbf|textit|textbf|mfrac|msupsub|msubsup|delimcenter|sizingreset|language-latex)$/.test(one)),
        footerIntact: document.querySelector('#doc-footer a')?.getAttribute('href'),
        footerOutside: !document.querySelector('#doc-footer')?.closest('.elm-math-full-doc'),
        foreignDoc: document.querySelectorAll('#doc-foreign > .elm-math-full-doc').length,
        foreignEngine: document.querySelector('#doc-foreign')?.dataset.fullEngine || null,
        foreignBoxVisible: Boolean(foreignSearch?.offsetParent),
        foreignBoxOutside: Boolean(foreignSearch && !foreignSearch.closest('.elm-math-full-doc, .elm-math-full-original')),
        foreignMath: Array.from(document.querySelectorAll('#doc-foreign .elm-math-full-doc annotation[encoding="application/x-tex"]'))
          .map((node) => node.textContent || '').join('|'),
        blockedDoc: document.querySelectorAll('#doc-foreign-blocked .elm-math-full-doc').length,
        blockedStamped: Boolean(document.querySelector('#doc-foreign-blocked[data-full-gen]')),
        blockedMetaVisible: Boolean(document.querySelector('#doc-foreign-blocked .meta')?.offsetParent),
        blockedMath: Array.from(document.querySelectorAll('#doc-foreign-blocked annotation[encoding="application/x-tex"]'))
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
    assert(rebuilt.foreignDoc === 1 && rebuilt.foreignEngine === 'doc',
      `trailing search-results container did not rebuild via full-doc: doc=${rebuilt.foreignDoc}, engine=${rebuilt.foreignEngine}`);
    assert(rebuilt.foreignBoxVisible && rebuilt.foreignBoxOutside,
      'trailing search-results box was hidden or swallowed by full-doc');
    assert(rebuilt.foreignMath.includes('p_\\varphi') && rebuilt.foreignMath.includes('v_1'),
      `trailing search-results container missed full-doc Setext/inline math: ${rebuilt.foreignMath}`);
    assert(rebuilt.blockedDoc === 0 && !rebuilt.blockedStamped,
      'blocking-foreign container must skip full surgery entirely');
    assert(rebuilt.blockedMetaVisible, 'blocking-foreign container hid injected content');
    assert(rebuilt.blockedMath.includes('w_1'), 'blocking-foreign container lost fast repair');

    // Off restores the doc rebuild byte-faithfully enough to re-navigate.
    await docPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await docPage.waitForTimeout(900);
    const docRestored = await docPage.evaluate(() => {
      const foreign = document.querySelector('#doc-foreign');
      const kids = foreign ? Array.from(foreign.children).map((el) => el.className || el.tagName) : [];
      return {
        docs: document.querySelectorAll('#doc-fixture .elm-math-full-doc').length,
        heads: document.querySelectorAll('#doc-fixture h1').length,
        footer: document.querySelector('#doc-footer a')?.getAttribute('href'),
        foreignDocs: foreign?.querySelectorAll('.elm-math-full-doc').length || 0,
        foreignLastClass: kids[kids.length - 1] || null,
        foreignHeads: foreign?.querySelectorAll('h1').length || 0
      };
    });
    assert(docRestored.docs === 0 && docRestored.heads >= 1, 'off did not dismantle the rebuilt doc');
    assert(docRestored.footer === 'https://example.com/x', 'off touched the footer');
    assert(docRestored.foreignDocs === 0 && docRestored.foreignHeads >= 1 && docRestored.foreignLastClass === 'search-box',
      `off did not cleanly restore trailing search-results container order: ${JSON.stringify(docRestored)}`);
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
    const mdPage = await setupPage(browser, {
      url: 'https://elm.edina.ac.uk/c/test-md',
      html: MD_HEAVY_HTML,
      json: {
        chatId: 'chat-md',
        reply: [{ reply: MD_HEAVY_RAW, id: 'r-md', replyType: 'assistant', modelId: 'm', timestamp: 1 }]
      }
    });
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
    const densePage = await setupPage(browser, {
      url: 'https://elm.edina.ac.uk/c/test-dense',
      html: DENSE_HTML,
      json: {
        chatId: 'chat-dense',
        reply: [{ reply: DENSE_RAW, id: 'r-dense', replyType: 'assistant', modelId: 'm', timestamp: 1 }]
      }
    });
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
    await loadScripts(safetyPage, [
      'katex/katex.min.js',
      'katex/contrib/auto-render.min.js',
      'math-core.js',
      'math-repair.js',
      'full-math.js'
    ]);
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
    const tinyPage = await setupPage(browser, {
      url: 'https://elm.edina.ac.uk/c/test-tiny',
      html: TINY_HTML,
      json: {
        chatId: 'chat-tiny',
        reply: [{ reply: '解：$x_1 = 2$', id: 'r-tiny', replyType: 'assistant', modelId: 'm', timestamp: 1 }]
      }
    });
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
    const transPage = await setupPage(browser, {
      url: 'https://elm.edina.ac.uk/c/test-trans',
      html: TRANSITION_HTML,
      initScripts: [() => {
        localStorage.setItem('elmMathFixerMode', 'fast');
      }],
      apiHandler: (route) => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ chatId: 'chat-trans', reply: transReplies })
      })
    });
    // Legacy 'fast' migrates to Fixer On and automatically runs Full rebuild.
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
        enabled: globalThis.ELMMathFixerUI.isFixerEnabled(),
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
    assert(transFull.enabled === true && transFull.docCount === 1,
      `Legacy fast migration failed to enable & rebuild doc: ${JSON.stringify(transFull)}`);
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

    // Case 10: Quiet-upgrade dead-zone fix — streaming/hydration bursts leave
    // isMathQuiet() false past 880ms settle; scheduleQuietFullUpgrade must
    // automatically upgrade to .elm-math-full-doc once 1500ms quiet expires.
    const BURST_RAW = '流式刷新自动升级中文指纹甲乙丙丁 **加粗公式 $u_1$ 和 $u_2$** 结束。';
    const burstPage = await setupPage(browser, {
      url: 'https://elm.edina.ac.uk/c/test-burst',
      html: `<!doctype html><html><head><meta charset="utf-8"></head><body>
<header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
<main id="burst-main"><section class="markdown" id="burst-fixture"></section></main>
</body></html>`,
      json: {
        chatId: 'chat-burst',
        reply: [{ reply: BURST_RAW, id: 'b1', replyType: 'assistant', timestamp: 1 }]
      }
    });
    await burstPage.evaluate(async () => {
      const sec = document.querySelector('#burst-fixture');
      const chunks = [
        '<p>流式刷新自动升级中文指纹甲乙丙丁 </p>',
        '<p><strong>加粗公式 $u_1$</strong></p>',
        '<p><strong> 和 </strong></p>',
        '<p><strong>$u_2$</strong></p>',
        '<p> 结束。</p>'
      ];
      for (const html of chunks) {
        sec.insertAdjacentHTML('beforeend', html);
        await new Promise((r) => setTimeout(r, 40));
      }
    });
    await burstPage.waitForFunction(
      () => document.querySelectorAll('#burst-fixture > .elm-math-full-doc').length === 1,
      null,
      { timeout: 6000 }
    );
    const burstResult = await burstPage.evaluate(() => ({
      docs: document.querySelectorAll('#burst-fixture > .elm-math-full-doc').length,
      katex: document.querySelectorAll('#burst-fixture > .elm-math-full-doc .katex').length,
      text: document.querySelector('#burst-fixture > .elm-math-full-doc')?.textContent || ''
    }));
    assert(burstResult.docs === 1 && burstResult.katex === 2 && burstResult.text.includes('流式刷新自动升级'),
      `Quiet-upgrade dead-zone failed to auto-upgrade to Full: ${JSON.stringify(burstResult)}`);
    await burstPage.close();

    // Case 11: Cold-cache Fast-first -> Full upgrade (slow /api/chat-history).
    const COLD_RAW = '冷启动即时渲染测试中文指纹甲乙丙丁 $w_1 + w_2 = w_3$ 结束。';
    let releaseColdFetch;
    const coldFetchGate = new Promise((resolve) => { releaseColdFetch = resolve; });
    const coldPage = await setupPage(browser, {
      url: 'https://elm.edina.ac.uk/c/test-cold',
      html: `<!doctype html><html><head><meta charset="utf-8"></head><body>
<header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
<main><section class="markdown" id="cold-fixture"><p>冷启动即时渲染测试中文指纹甲乙丙丁 $w_1 + w_2 = w_3$ 结束。</p></section></main>
</body></html>`,
      apiHandler: async (route) => {
        await coldFetchGate;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            chatId: 'chat-cold',
            reply: [{ reply: COLD_RAW, id: 'c1', replyType: 'assistant', timestamp: 1 }]
          })
        });
      }
    });
    // While /api/chat-history is gated, Fast should appear immediately.
    await coldPage.waitForFunction(
      () => document.querySelectorAll('#cold-fixture .elm-math-rescued-wrapper .katex').length === 1 &&
        document.querySelectorAll('#cold-fixture > .elm-math-full-doc').length === 0,
      null,
      { timeout: 3000 }
    );
    releaseColdFetch();
    // Once /api/chat-history resolves, it upgrades to Full cleanly.
    await coldPage.waitForFunction(
      () => document.querySelectorAll('#cold-fixture > .elm-math-full-doc .katex').length === 1,
      null,
      { timeout: 5000 }
    );
    // Off cleanly restores everything.
    await coldPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await coldPage.waitForTimeout(300);
    const coldOff = await coldPage.evaluate(() => ({
      docs: document.querySelectorAll('#cold-fixture .elm-math-full-doc, #cold-fixture .elm-math-full-original').length,
      katex: document.querySelectorAll('#cold-fixture .katex').length,
      text: document.querySelector('#cold-fixture')?.textContent || ''
    }));
    assert(coldOff.docs === 0 && coldOff.katex === 0 && coldOff.text.includes('$w_1 + w_2 = w_3$'),
      `Cold-cache Off restore failed: ${JSON.stringify(coldOff)}`);
    await coldPage.close();

    // Case 12: math-repair.js never touches hidden .elm-math-full-original DOM.
    const isoPage = await browser.newPage();
    await isoPage.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
<main><section class="markdown" id="iso-fixture">
  <span class="elm-math-full-original" style="display: none;"><p>Hidden $a_1$</p></span>
  <div class="elm-math-full-doc"><p>Visible doc</p></div>
  <p id="iso-outside">Outside $b_2$</p>
</section></main>
</body></html>`);
    await loadScripts(isoPage, ['katex/katex.min.js', 'katex/contrib/auto-render.min.js', 'math-core.js', 'math-repair.js']);
    const iso = await isoPage.evaluate(() => {
      const container = document.querySelector('#iso-fixture');
      globalThis.ELMMathFixerRepair.processContainer(container, null);
      return {
        hiddenKatex: container.querySelectorAll('.elm-math-full-original .katex, .elm-math-full-original .elm-math-rescued-wrapper').length,
        hiddenText: container.querySelector('.elm-math-full-original')?.textContent,
        outsideKatex: document.querySelectorAll('#iso-outside .katex').length
      };
    });
    assert(iso.hiddenKatex === 0 && iso.hiddenText === 'Hidden $a_1$',
      `math-repair mutated hidden full-original node: ${JSON.stringify(iso)}`);
    assert(iso.outsideKatex === 1, `math-repair failed to patch outside element: ${JSON.stringify(iso)}`);
    await isoPage.close();

    // Case 13: Storage migration priority — newer elmMathFixerMode wins over
    // stale elmMathFixerEnabled left over from v1.4.2, and cleans up the old key.
    for (const pair of [
      { staleEnabled: 'false', newerMode: 'full', expected: true },
      { staleEnabled: 'true', newerMode: 'off', expected: false }
    ]) {
      const migPage = await setupPage(browser, {
        url: 'https://elm.edina.ac.uk/c/test-mig',
        routeHandler: (route) => route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><html><head><meta charset="utf-8"></head><body><main><section class="markdown"><p>Test</p></section></main></body></html>'
        }),
        initScripts: [[({ staleEnabled, newerMode }) => {
          localStorage.setItem('elmMathFixerEnabled', staleEnabled);
          localStorage.setItem('elmMathFixerMode', newerMode);
        }, pair]]
      });
      const migResult = await migPage.evaluate(() => ({
        enabled: globalThis.ELMMathFixerUI.isFixerEnabled(),
        storedEnabled: localStorage.getItem('elmMathFixerEnabled'),
        storedMode: localStorage.getItem('elmMathFixerMode')
      }));
      assert(
        migResult.enabled === pair.expected &&
        migResult.storedEnabled === String(pair.expected) &&
        migResult.storedMode === null,
        `Storage migration mismatch for ${JSON.stringify(pair)}: ${JSON.stringify(migResult)}`
      );
      await migPage.close();
    }

    // Case 14: Code-wrapped-math-only message survives cold-cache Fast->Full
    // upgrade without being reverted, while escaped-dollar prose reverts cleanly.
    let releaseCodeOnlyFetch;
    const codeOnlyFetchGate = new Promise((resolve) => { releaseCodeOnlyFetch = resolve; });
    const codeOnlyPage = await setupPage(browser, {
      url: 'https://elm.edina.ac.uk/c/test-code-only',
      html: `<!doctype html><html><head><meta charset="utf-8"></head><body>
<main>
  <section class="markdown" id="code-only-fixture"><p>The answer is <code>$x^2 + 1$</code>.</p></section>
  <section class="markdown" id="escaped-fixture"><p>Write $x^2$ to escape dollar signs.</p></section>
</main></body></html>`,
      apiHandler: async (route) => {
        await codeOnlyFetchGate;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            chatId: 'chat-code-only',
            reply: [
              { id: 'c1', reply: 'The answer is `$x^2 + 1$`.' },
              { id: 'c2', reply: 'Write \\$x^2\\$ to escape dollar signs.' }
            ]
          })
        });
      }
    });
    await codeOnlyPage.waitForFunction(
      () => document.querySelectorAll('#code-only-fixture .elm-math-rescued-code .katex').length === 1,
      null,
      { timeout: 3000 }
    );
    releaseCodeOnlyFetch();
    await codeOnlyPage.waitForFunction(
      () => document.querySelectorAll('#code-only-fixture > .elm-math-full-doc .katex').length === 1,
      null,
      { timeout: 5000 }
    );
    await codeOnlyPage.waitForTimeout(300);
    const codeOnlyState = await codeOnlyPage.evaluate(() => ({
      codeDocKatex: document.querySelectorAll('#code-only-fixture > .elm-math-full-doc .katex').length,
      codeRemainingCode: document.querySelectorAll('#code-only-fixture > .elm-math-full-doc code').length,
      escapedKatex: document.querySelectorAll('#escaped-fixture .katex').length,
      escapedText: document.querySelector('#escaped-fixture')?.textContent || ''
    }));
    assert(
      codeOnlyState.codeDocKatex === 1 && codeOnlyState.codeRemainingCode === 0,
      `Code-wrapped-math-only message did not stay rendered in Full doc: ${JSON.stringify(codeOnlyState)}`
    );
    assert(
      codeOnlyState.escapedKatex === 0 && codeOnlyState.escapedText.includes('$x^2$'),
      `Escaped-dollar no-math message failed to revert Fast false positive: ${JSON.stringify(codeOnlyState)}`
    );
    await codeOnlyPage.close();

    // Case 15: External links keep ELM target/rel/class/_ngcontent and trailing icons
    // in rebuilt full-doc, including links containing KaTeX math, and Off restores cleanly.
    const linkPage = await setupPage(browser, {
      url: 'https://elm.edina.ac.uk/c/test-links',
      html: `<!doctype html><html><head><meta charset="utf-8"></head><body>
<main>
  <section class="markdown" id="link-fixture">
    <p>关于这条公式的完整文献说明如下：$g(e_0) = ce_0$，参考文献 <a href="https://www.jstor.org/stable/123" target="_blank" rel="noopener" class="ext-link" _ngcontent-abc="">JSTOR 检索<svg class="ext-icon" viewBox="0 0 16 16"></svg></a> 与 <a href="https://numdam.org/item/1" target="_blank" class="ext-link" _ngcontent-abc="">定理 $A_1$<svg class="ext-icon" viewBox="0 0 16 16"></svg></a>。</p>
  </section>
</main></body></html>`,
      json: {
        chatId: 'chat-links',
        reply: [
          {
            id: 'l1',
            reply: '关于这条公式的完整文献说明如下：$g(e_0) = ce_0$，参考文献 [JSTOR 检索](https://www.jstor.org/stable/123) 与 [定理 $A_1$](https://numdam.org/item/1)。'
          }
        ]
      }
    });
    await linkPage.waitForFunction(
      () => document.querySelectorAll('#link-fixture > .elm-math-full-doc a[href]').length === 2,
      null,
      { timeout: 5000 }
    );
    const linkState = await linkPage.evaluate(() => {
      const doc = document.querySelector('#link-fixture > .elm-math-full-doc');
      const links = Array.from(doc.querySelectorAll('a[href]')).map((a) => ({
        href: a.getAttribute('href'),
        target: a.getAttribute('target'),
        rel: a.getAttribute('rel'),
        cls: a.getAttribute('class'),
        ng: a.hasAttribute('_ngcontent-abc'),
        svgs: a.querySelectorAll('svg.ext-icon').length,
        katex: a.querySelectorAll('.katex').length,
        text: a.textContent
      }));
      return { links };
    });
    assert(linkState.links.length === 2, `Expected 2 rebuilt links, got ${JSON.stringify(linkState)}`);
    const [jstor, numdam] = linkState.links;
    assert(
      jstor.href === 'https://www.jstor.org/stable/123' &&
      jstor.target === '_blank' &&
      jstor.rel.includes('noopener') &&
      jstor.rel.includes('noreferrer') &&
      jstor.cls === 'ext-link' &&
      jstor.ng === true &&
      jstor.svgs === 1 &&
      jstor.text.includes('JSTOR 检索'),
      `First link failed attribute/icon preservation: ${JSON.stringify(jstor)}`
    );
    assert(
      numdam.href === 'https://numdam.org/item/1' &&
      numdam.target === '_blank' &&
      numdam.svgs === 1 &&
      numdam.katex === 1,
      `Second link with KaTeX failed icon/math preservation: ${JSON.stringify(numdam)}`
    );
    await linkPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await linkPage.waitForTimeout(300);
    const linkOff = await linkPage.evaluate(() => ({
      docs: document.querySelectorAll('#link-fixture .elm-math-full-doc, #link-fixture .elm-math-full-original').length,
      links: Array.from(document.querySelectorAll('#link-fixture a[href]')).map((a) => ({
        svgs: a.querySelectorAll('svg.ext-icon').length,
        rel: a.getAttribute('rel')
      }))
    }));
    assert(
      linkOff.docs === 0 && linkOff.links.length === 2 &&
      linkOff.links.every((l) => l.svgs === 1) &&
      linkOff.links[0].rel === 'noopener',
      `Link Off restore left duplicate or mutated nodes: ${JSON.stringify(linkOff)}`
    );
    await linkPage.close();

    // Case 16: Full-mode toggle preserves scroll position across On<->Off<->On
    // rebuilds (middle paragraph with math, top pin, bottom pin), reuses warm
    // cache without redundant network fetches, and yields on user wheel.
    const buildScrollMessage = (msgIdx) => {
      const lines = [];
      for (let p = 0; p < 8; p++) {
        lines.push(`第 ${msgIdx} 条回复第 ${p + 1} 段说明包含行内公式 $f_{${msgIdx},${p}}(x) = x^2 + ${p}$ 与正文。\n\n$$\n\\sum_{k=1}^{n} \\frac{a_{${msgIdx},k}}{k^2 + ${p + 1}} = \\int_0^1 x^{${p}} \\, dx\n$$`);
      }
      return lines.join('\n\n');
    };
    const buildScrollDom = (msgIdx) => {
      const blocks = [];
      for (let p = 0; p < 8; p++) {
        blocks.push(`<p>第 ${msgIdx} 条回复第 ${p + 1} 段说明包含行内公式 $f_{${msgIdx},${p}}(x) = x^2 + ${p}$ 与正文。</p>`);
        blocks.push(`<p>$$\\sum_{k=1}^{n} \\frac{a_{${msgIdx},k}}{k^2 + ${p + 1}} = \\int_0^1 x^{${p}} \\, dx$$</p>`);
      }
      return `<section class="markdown" id="scroll-msg-${msgIdx}">${blocks.join('')}</section>`;
    };
    const scrollReplies = [1, 2, 3].map((i) => ({ id: `s${i}`, reply: buildScrollMessage(i) }));
    const scrollHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; }
      body { margin: 0; font-family: Arial, sans-serif; }
      header { height: 60px; }
      #full-scroll { height: 680px; overflow-y: auto; border: 1px solid #ccc; padding: 12px; }
      section.markdown { margin-bottom: 24px; }
      p { margin: 10px 0; line-height: 1.5; }
    </style></head><body>
      <header></header>
      <div id="full-scroll"><main>${[1, 2, 3].map(buildScrollDom).join('')}</main></div>
    </body></html>`;

    let scrollHistoryCalls = 0;
    const scrollPage = await setupPage(browser, {
      viewport: { width: 1280, height: 800 },
      url: 'https://elm.edina.ac.uk/c/test-scroll',
      html: scrollHtml,
      apiHandler: (route) => {
        scrollHistoryCalls++;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ chatId: 'chat-scroll', reply: scrollReplies })
        });
      }
    });
    await scrollPage.waitForFunction(
      () => document.querySelectorAll('.elm-math-full-doc').length === 3,
      null,
      { timeout: 10000 }
    );
    await scrollPage.waitForTimeout(300);

    // 16a. Mid-conversation paragraph containing inline math stays aligned across On->Off->On->Off->On.
    await scrollPage.evaluate(() => {
      const scroller = document.querySelector('#full-scroll');
      const target = Array.from(document.querySelectorAll('#scroll-msg-2 > .elm-math-full-doc p'))
        .find((p) => (p.textContent || '').includes('第 2 条回复第 5 段'));
      const scrollerRect = scroller.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      scroller.scrollTop += (targetRect.top - scrollerRect.top) - 330;
    });
    await scrollPage.waitForTimeout(100);
    const callsBeforeWarmToggle = scrollHistoryCalls;
    const roundTripTops = [];
    roundTripTops.push(await scrollPage.evaluate(() => Math.round(document.querySelector('#full-scroll').scrollTop)));
    for (let step = 0; step < 4; step++) {
      const before = await scrollPage.evaluate(() => {
        const scroller = document.querySelector('#full-scroll');
        const target = Array.from(document.querySelectorAll('#scroll-msg-2 p'))
          .filter((p) => !p.closest('.elm-math-full-original') && (p.textContent || '').includes('第 2 条回复第 5 段'))[0];
        return {
          scrollerTop: Math.round(target.getBoundingClientRect().top - scroller.getBoundingClientRect().top),
          enabled: globalThis.ELMMathFixerUI.isFixerEnabled()
        };
      });
      await scrollPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
      if (before.enabled) {
        await scrollPage.waitForFunction(
          () => document.querySelectorAll('.elm-math-full-doc').length === 0,
          null,
          { timeout: 5000 }
        );
      } else {
        await scrollPage.waitForFunction(
          () => document.querySelectorAll('.elm-math-full-doc').length === 3,
          null,
          { timeout: 5000 }
        );
      }
      await scrollPage.waitForTimeout(350);
      const after = await scrollPage.evaluate(() => {
        const scroller = document.querySelector('#full-scroll');
        const target = Array.from(document.querySelectorAll('#scroll-msg-2 p'))
          .filter((p) => !p.closest('.elm-math-full-original') && (p.textContent || '').includes('第 2 条回复第 5 段'))[0];
        return {
          scrollerTop: Math.round(target.getBoundingClientRect().top - scroller.getBoundingClientRect().top),
          rawScrollTop: Math.round(scroller.scrollTop)
        };
      });
      roundTripTops.push(after.rawScrollTop);
      assert(
        Math.abs(after.scrollerTop - before.scrollerTop) <= 20,
        `Full scroll toggle step ${step} drifted mid-message anchor: ${before.scrollerTop} -> ${after.scrollerTop}`
      );
    }
    assert(
      Math.abs(roundTripTops[2] - roundTripTops[0]) <= 2 &&
      Math.abs(roundTripTops[4] - roundTripTops[0]) <= 2 &&
      Math.abs(roundTripTops[3] - roundTripTops[1]) <= 2,
      `Toggle scroll round-trip failed T^2 = id: ${JSON.stringify(roundTripTops)}`
    );
    assert(
      scrollHistoryCalls === callsBeforeWarmToggle,
      `Warm-cache toggles triggered redundant /api/chat-history requests: ${callsBeforeWarmToggle} -> ${scrollHistoryCalls}`
    );

    // 16b. Top pin stays at top across On->Off->On.
    await scrollPage.evaluate(() => { document.querySelector('#full-scroll').scrollTop = 0; });
    await scrollPage.waitForTimeout(100);
    for (let i = 0; i < 2; i++) {
      await scrollPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
      await scrollPage.waitForTimeout(350);
      const top = await scrollPage.evaluate(() => Math.round(document.querySelector('#full-scroll').scrollTop));
      assert(top <= 40, `Full top pin lost on step ${i}: scrollTop=${top}`);
    }

    // 16c. Bottom pin stays at bottom across On->Off->On.
    await scrollPage.evaluate(() => {
      const s = document.querySelector('#full-scroll');
      s.scrollTop = s.scrollHeight - s.clientHeight;
    });
    await scrollPage.waitForTimeout(100);
    for (let i = 0; i < 2; i++) {
      await scrollPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
      await scrollPage.waitForTimeout(350);
      const rem = await scrollPage.evaluate(() => {
        const s = document.querySelector('#full-scroll');
        return Math.round(s.scrollHeight - s.clientHeight - s.scrollTop);
      });
      assert(rem <= 45, `Full bottom pin lost on step ${i}: remaining=${rem}`);
    }
    await scrollPage.close();

    // 16d. Delayed cold-cache Off->On yields if the user scrolls via wheel mid-fetch.
    let markWheelRouteHit;
    const wheelRouteHit = new Promise((resolve) => { markWheelRouteHit = resolve; });
    let releaseWheelFetch;
    const wheelFetchGate = new Promise((resolve) => { releaseWheelFetch = resolve; });
    const wheelPage = await setupPage(browser, {
      viewport: { width: 1280, height: 800 },
      url: 'https://elm.edina.ac.uk/c/test-wheel',
      html: scrollHtml,
      initScripts: [() => {
        localStorage.setItem('elmMathFixerEnabled', 'false');
      }],
      apiHandler: async (route) => {
        markWheelRouteHit();
        await wheelFetchGate;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ chatId: 'chat-wheel', reply: scrollReplies })
        });
      }
    });
    await wheelPage.evaluate(() => {
      document.querySelector('#full-scroll').scrollTop = 200;
    });
    await wheelPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await wheelRouteHit;
    await wheelPage.evaluate(() => {
      const s = document.querySelector('#full-scroll');
      s.scrollTop = 900;
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: 700, bubbles: true }));
    });
    releaseWheelFetch();
    await wheelPage.waitForFunction(
      () => document.querySelectorAll('.elm-math-full-doc').length === 3,
      null,
      { timeout: 5000 }
    );
    await wheelPage.waitForTimeout(350);
    const wheelTop = await wheelPage.evaluate(() => Math.round(document.querySelector('#full-scroll').scrollTop));
    assert(wheelTop >= 750, `Scroll restore fought user wheel input during cold-cache Off->On: scrollTop=${wheelTop}`);
    await wheelPage.close();

    // 16e. Broken-$ merged paragraph (modeled on Proposition 1) stays pinned
    // to its top line when Full splits it into prose + display math + prose,
    // and Off returns to exact starting scrollTop.
    const propRawLead = Array.from({ length: 10 }, (_, k) => `前置引言第 ${k + 1} 段说明。`).join('\n\n');
    const propRawTail = Array.from({ length: 10 }, (_, k) => `后续证明第 ${k + 1} 步推导。`).join('\n\n');
    const propRawBody = '命题 1. 设 $\\Gamma$ 包含中心元 $z$（特别地成立，因为 $\\Gamma \\subseteq \\mathbb{Z}_p^\\times$ 是阿贝尔群）。则对任意 $\\alpha \\in Z^1(G_T, U_n)$ 都有\n\n$$\nH^1(\\Gamma, Z_{U_n}(\\alpha(N))) = \\{1\\}.\n$$\n\n从而限制映射 $\\mathrm{res}$ 是单射。';
    const propReply = `${propRawLead}\n\n${propRawBody}\n\n${propRawTail}`;
    const propDomLead = Array.from({ length: 10 }, (_, k) => `<p>前置引言第 ${k + 1} 段说明。</p>`).join('');
    const propDomTail = Array.from({ length: 10 }, (_, k) => `<p>后续证明第 ${k + 1} 步推导。</p>`).join('');
    const propHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; }
      body { margin: 0; font-family: Arial, sans-serif; }
      header { height: 60px; }
      #prop-scroll { height: 680px; overflow-y: auto; border: 1px solid #ccc; padding: 12px; }
      p { margin: 12px 0; line-height: 1.6; }
    </style></head><body>
      <header></header>
      <div id="prop-scroll"><main><section class="markdown" id="prop-msg">
        ${propDomLead}
        <p id="prop-off">命题 1. 设 \\(\\Gamma\\) 包含中心元 $ \\Gamma \\subseteq \\mathbb{Z}_p^\\times 是阿贝尔群）。则对任意 \\alpha \\in Z^1(G_T, U_n) $ 都有 $$ H^1(\\Gamma, Z_{U_n}(\\alpha(N))) = \\{1\\}. $$ 从而限制映射 \\mathrm{res} 是单射。</p>
        ${propDomTail}
      </section></main></div>
    </body></html>`;

    const propPage = await setupPage(browser, {
      viewport: { width: 1280, height: 800 },
      url: 'https://elm.edina.ac.uk/c/test-prop-anchor',
      html: propHtml,
      initScripts: [() => {
        localStorage.setItem('elmMathFixerEnabled', 'false');
      }],
      json: { chatId: 'chat-prop', reply: [{ id: 'p1', reply: propReply }] }
    });
    const propStart = await propPage.evaluate(() => {
      const scroller = document.querySelector('#prop-scroll');
      const target = document.querySelector('#prop-off');
      scroller.scrollTop += (target.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - 330;
      return {
        offTop: Math.round(target.getBoundingClientRect().top - scroller.getBoundingClientRect().top),
        offScrollTop: Math.round(scroller.scrollTop)
      };
    });
    await propPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await propPage.waitForFunction(
      () => document.querySelectorAll('#prop-msg > .elm-math-full-doc').length === 1,
      null,
      { timeout: 5000 }
    );
    await propPage.waitForTimeout(350);
    const propOn = await propPage.evaluate(() => {
      const scroller = document.querySelector('#prop-scroll');
      const head = Array.from(document.querySelectorAll('#prop-msg > .elm-math-full-doc p'))
        .find((p) => (p.textContent || '').trim().startsWith('命题 1.'));
      return {
        found: Boolean(head),
        headTop: head ? Math.round(head.getBoundingClientRect().top - scroller.getBoundingClientRect().top) : -1
      };
    });
    assert(
      propOn.found && Math.abs(propOn.headTop - propStart.offTop) <= 20,
      `Broken-$ paragraph drifted on Off->On split: off=${propStart.offTop} -> on=${propOn.headTop}`
    );
    await propPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await propPage.waitForFunction(
      () => document.querySelectorAll('#prop-msg > .elm-math-full-doc').length === 0,
      null,
      { timeout: 5000 }
    );
    await propPage.waitForTimeout(350);
    const propBackScrollTop = await propPage.evaluate(() => Math.round(document.querySelector('#prop-scroll').scrollTop));
    assert(
      Math.abs(propBackScrollTop - propStart.offScrollTop) <= 2,
      `Broken-$ round-trip Off->On->Off did not return cleanly: ${propStart.offScrollTop} -> ${propBackScrollTop}`
    );
    await propPage.close();

    // 16f. Clean merged-<p> (Upper + display math + Lower) <-> split-<p> + <div> + <p>:
    // 1) On->Off with Lower centered pins Lower's exact line inside the merged <p>.
    // 2) Off->On with merged <p> centered pins Upper, not Lower.
    const mergedLeadRaw = Array.from({ length: 10 }, (_, k) => `前面段落第 ${k + 1} 条性质说明。`).join('\n\n');
    const mergedTailRaw = Array.from({ length: 10 }, (_, k) => `后面段落第 ${k + 1} 条推论验证。`).join('\n\n');
    const mergedMidRaw = '具体来说，若元素在这个纤维中，可以先共轭调整，使得限制一致，于是\n$$\n\\delta(g) = \\beta(g)\\alpha(g)^{-1}\n$$\n是扭曲作用下的对象，由恒等式可得陪集性质，因此降为对应商群上的元素。';
    const mergedReply = `${mergedLeadRaw}\n\n${mergedMidRaw}\n\n${mergedTailRaw}`;
    const mergedLeadDom = Array.from({ length: 10 }, (_, k) => `<p>前面段落第 ${k + 1} 条性质说明。</p>`).join('');
    const mergedTailDom = Array.from({ length: 10 }, (_, k) => `<p>后面段落第 ${k + 1} 条推论验证。</p>`).join('');
    const mergedHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; }
      body { margin: 0; font-family: Arial, sans-serif; }
      header { height: 60px; }
      #split-scroll { height: 680px; overflow-y: auto; border: 1px solid #ccc; padding: 12px; }
      p { margin: 12px 0; line-height: 1.6; }
      .katex-display { display: block; margin: 18px 0; height: 70px; text-align: center; }
    </style></head><body>
      <header></header>
      <div id="split-scroll"><main><section class="markdown" id="split-msg">
        ${mergedLeadDom}
        <p id="merged-p">具体来说，若元素在这个纤维中，可以先共轭调整，使得限制一致，于是 <span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">\\delta(g) = \\beta(g)\\alpha(g)^{-1}</annotation></semantics></math></span><span class="katex-html">delta(g)</span></span></span> <span id="merged-lower">是扭曲作用下的对象，由恒等式可得陪集性质，因此降为对应商群上的元素。</span></p>
        ${mergedTailDom}
      </section></main></div>
    </body></html>`;

    // 16f-1: Start On with Lower centered -> toggle Off keeps Lower's line Y stable.
    const splitOnPage = await setupPage(browser, {
      viewport: { width: 1280, height: 800 },
      url: 'https://elm.edina.ac.uk/c/test-split-on',
      html: mergedHtml,
      json: { chatId: 'chat-split-1', reply: [{ id: 'sp1', reply: mergedReply }] }
    });
    await splitOnPage.waitForFunction(
      () => document.querySelectorAll('#split-msg > .elm-math-full-doc').length === 1,
      null,
      { timeout: 5000 }
    );
    const onLowerBefore = await splitOnPage.evaluate(() => {
      const scroller = document.querySelector('#split-scroll');
      const lower = Array.from(document.querySelectorAll('#split-msg > .elm-math-full-doc p'))
        .find((p) => (p.textContent || '').trim().startsWith('是扭曲作用下的'));
      scroller.scrollTop += (lower.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - 330;
      return Math.round(lower.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
    });
    await splitOnPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await splitOnPage.waitForFunction(
      () => document.querySelectorAll('#split-msg > .elm-math-full-doc').length === 0,
      null,
      { timeout: 5000 }
    );
    await splitOnPage.waitForTimeout(350);
    const offLowerAfter = await splitOnPage.evaluate(() => {
      const scroller = document.querySelector('#split-scroll');
      const span = document.querySelector('#merged-lower');
      return Math.round(span.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
    });
    assert(
      Math.abs(offLowerAfter - onLowerBefore) <= 20,
      `Merged-<p> drifted on On->Off from Lower: ${onLowerBefore} -> ${offLowerAfter}`
    );
    await splitOnPage.close();

    // 16f-2: Start Off with merged <p> top centered -> toggle On pins Upper, not Lower.
    const splitOffPage = await setupPage(browser, {
      viewport: { width: 1280, height: 800 },
      url: 'https://elm.edina.ac.uk/c/test-split-off',
      html: mergedHtml,
      initScripts: [() => {
        localStorage.setItem('elmMathFixerEnabled', 'false');
      }],
      json: { chatId: 'chat-split-2', reply: [{ id: 'sp2', reply: mergedReply }] }
    });
    const offUpperBefore = await splitOffPage.evaluate(() => {
      const scroller = document.querySelector('#split-scroll');
      const merged = document.querySelector('#merged-p');
      scroller.scrollTop += (merged.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - 330;
      return Math.round(merged.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
    });
    await splitOffPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await splitOffPage.waitForFunction(
      () => document.querySelectorAll('#split-msg > .elm-math-full-doc').length === 1,
      null,
      { timeout: 5000 }
    );
    await splitOffPage.waitForTimeout(350);
    const onUpperAfter = await splitOffPage.evaluate(() => {
      const scroller = document.querySelector('#split-scroll');
      const upper = Array.from(document.querySelectorAll('#split-msg > .elm-math-full-doc p'))
        .find((p) => (p.textContent || '').trim().startsWith('具体来说，若'));
      return upper ? Math.round(upper.getBoundingClientRect().top - scroller.getBoundingClientRect().top) : -999;
    });
    assert(
      Math.abs(onUpperAfter - offUpperBefore) <= 20,
      `Merged-<p> jumped to Lower on Off->On: ${offUpperBefore} -> ${onUpperAfter}`
    );
    await splitOffPage.close();

    // 17. Persistent user copy button + selection copy-tex (active when On, off when Off).
    const rawPrompt = '好，设 $H^1(\\Gamma, U_{PL})$ 成立。\n\n$$\n\\mathrm{res}: H^1(G, U_{PL}) \\to H^1(N, U_{PL})\n$$\n\n请问 **other fibres** 会怎样？';
    const rawAi = '在正文中考虑行内公式 $x_1 + x_2 = y$ 以及展示公式：\n\n$$\n\\sum_{i=1}^n a_i = S_n\n$$\n\n结束。';
    const copyHtml = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<main>
  <div class="response" id="notice-1">
    <div class="response-icon"><svg aria-label="Information Icon"><title>Info Icon</title></svg></div>
    <div class="markdown-container">
      <div class="markdown markdown-user">
        <markdown><p>Selected documents changed to foo.pdf</p></markdown>
      </div>
    </div>
  </div>
  <div class="response" id="0c2ddb5c-eee2-453e-9f65-bb09d393af63">
    <div class="response-icon"><svg aria-label="Subject Icon"><title>Human Avatar Icon</title></svg></div>
    <div class="markdown-container">
      <div class="markdown markdown-user">
        <!---->
        <markdown clipboard=""><p>好，设 $H^1(\\Gamma, U_{PL})$ 成立。</p><p>$$\\mathrm{res}: H^1(G, U_{PL}) \\to H^1(N, U_{PL})$$</p><p>请问 <strong>other fibres</strong> 会怎样？</p></markdown>
        <!---->
      </div>
      <div class="dynamic-button"><!----></div>
    </div>
  </div>
  <div class="response" id="ai-reply-1">
    <div class="markdown-container">
      <section class="markdown response-ai" id="ai-box">
        <p>在正文中考虑行内公式 $x_1 + x_2 = y$ 以及展示公式：</p>
        <p>$$\\sum_{i=1}^n a_i = S_n$$</p>
        <p>结束。</p>
      </section>
    </div>
  </div>
  <textarea id="copy-input-box">keep $x^2$ raw</textarea>
</main>
</body></html>`;

    const copyPage = await setupPage(browser, {
      viewport: { width: 1280, height: 800 },
      url: 'https://elm.edina.ac.uk/c/test-copy',
      html: copyHtml,
      initScripts: [() => {
        window.__copiedWrites = [];
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (text) => {
              window.__copiedWrites.push(text);
            }
          },
          configurable: true
        });
      }],
      json: {
        chatId: 'chat-copy',
        reply: [
          { id: '0c2ddb5c-eee2-453e-9f65-bb09d393af63', prompt: rawPrompt, replyType: 'user' },
          { id: 'ai-reply-1', reply: rawAi, replyType: 'assistant' }
        ]
      }
    });
    await copyPage.waitForFunction(
      () => document.querySelectorAll('.elm-math-full-doc').length === 2 &&
        document.querySelectorAll('.markdown-container > .elm-mf-user-copy-slot > .elm-mf-user-copy').length === 1,
      null,
      { timeout: 5000 }
    );
    // Re-running scan must not duplicate the user copy button, notice banner must stay clean,
    // and the overlay slot takes 0px height.
    await copyPage.evaluate(() => globalThis.ELMMathFixerRuntime.scan([document], true));
    const slotChecks = await copyPage.evaluate(() => ({
      btnCount: document.querySelectorAll('.markdown-container > .elm-mf-user-copy-slot > .elm-mf-user-copy').length,
      noticeBtnCount: document.querySelectorAll('#notice-1 .elm-mf-user-copy').length,
      slotHeight: document.querySelector('.elm-mf-user-copy-slot')?.getBoundingClientRect().height
    }));
    assert(slotChecks.btnCount === 1, `User copy button duplicated across scans: ${JSON.stringify(slotChecks)}`);
    assert(slotChecks.noticeBtnCount === 0, `System notice wrongly got a copy button: ${JSON.stringify(slotChecks)}`);
    assert(slotChecks.slotHeight === 0, `Copy button slot took extra layout height: ${JSON.stringify(slotChecks)}`);

    // Click user copy button -> copies exact rawPrompt, and after 400ms (past 180ms
    // debounce) the gray .markdown-user bubble is still intact and visible!
    await copyPage.evaluate(() => document.querySelector('.elm-mf-user-copy').click());
    await copyPage.waitForFunction(() => window.__copiedWrites.length === 1, null, { timeout: 3000 });
    await copyPage.waitForTimeout(400);
    const copiedOn = await copyPage.evaluate(() => {
      const bubble = document.querySelector('[id="0c2ddb5c-eee2-453e-9f65-bb09d393af63"] .markdown.markdown-user');
      return {
        text: window.__copiedWrites[0],
        copiedAttr: document.querySelector('.elm-mf-user-copy')?.dataset.copied || '',
        bubbleVisible: Boolean(bubble && bubble.isConnected && bubble.getBoundingClientRect().height > 0),
        bubbleHiddenInOriginal: Boolean(bubble?.closest('.elm-math-full-original')),
        btnStillThere: document.querySelectorAll('[id="0c2ddb5c-eee2-453e-9f65-bb09d393af63"] .elm-mf-user-copy').length === 1
      };
    });
    assert(copiedOn.text === rawPrompt, `User copy button did not copy exact raw prompt: ${JSON.stringify(copiedOn)}`);
    assert(copiedOn.copiedAttr === 'true', 'User copy button missing copied checkmark feedback');
    assert(copiedOn.bubbleVisible && !copiedOn.bubbleHiddenInOriginal && copiedOn.btnStillThere,
      `Clicking user copy swallowed the gray user bubble: ${JSON.stringify(copiedOn)}`);

    // Selection copy-tex across prose + inline math + display math while Fixer is On.
    const selCopyOn = await copyPage.evaluate(() => {
      const doc = document.querySelector('#ai-box > .elm-math-full-doc');
      const range = document.createRange();
      range.selectNodeContents(doc);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const dt = new DataTransfer();
      const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt });
      document.dispatchEvent(ev);
      return { prevented: ev.defaultPrevented, plain: dt.getData('text/plain') };
    });
    assert(selCopyOn.prevented === true, `Selection copy was not intercepted when Fixer is On: ${JSON.stringify(selCopyOn)}`);
    assert(
      selCopyOn.plain.includes('考虑行内公式 $x_1 + x_2 = y$') &&
      selCopyOn.plain.includes('$$\\sum_{i=1}^n a_i = S_n$$') &&
      !selCopyOn.plain.includes('x1​'),
      `Selection copy output unexpected plain text: ${JSON.stringify(selCopyOn)}`
    );

    // Selecting strictly inside a single .katex span returns clean $...$.
    const singleKatexCopy = await copyPage.evaluate(() => {
      const katex = document.querySelector('#ai-box > .elm-math-full-doc .katex');
      const range = document.createRange();
      range.selectNodeContents(katex);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const dt = new DataTransfer();
      const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt });
      document.dispatchEvent(ev);
      return { prevented: ev.defaultPrevented, plain: dt.getData('text/plain') };
    });
    assert(
      singleKatexCopy.prevented === true && singleKatexCopy.plain.trim() === '$x_1 + x_2 = y$',
      `Single KaTeX selection copy failed: ${JSON.stringify(singleKatexCopy)}`
    );

    // Selecting inside a textarea is never intercepted even when Fixer is On.
    const textareaCopy = await copyPage.evaluate(() => {
      const ta = document.querySelector('#copy-input-box');
      ta.focus();
      ta.select();
      const dt = new DataTransfer();
      const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt });
      document.dispatchEvent(ev);
      return { prevented: ev.defaultPrevented };
    });
    assert(textareaCopy.prevented === false, 'Copy interception touched editable textarea');

    // Toggle Fixer Off: user copy button is removed cleanly and copy-tex turns off.
    await copyPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await copyPage.waitForTimeout(300);
    const copyOffCheck = await copyPage.evaluate(() => {
      const remainingBtns = document.querySelectorAll('.elm-mf-user-copy, .elm-mf-user-copy-slot').length;
      const p = document.querySelector('#ai-box');
      const fakeKatex = document.createElement('span');
      fakeKatex.className = 'katex';
      fakeKatex.textContent = 'x';
      p.appendChild(fakeKatex);
      const range = document.createRange();
      range.selectNodeContents(p);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const dt = new DataTransfer();
      const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt });
      document.dispatchEvent(ev);
      fakeKatex.remove();
      return { remainingBtns, preventedWhenOff: ev.defaultPrevented };
    });
    assert(copyOffCheck.remainingBtns === 0, `User copy button persisted when Fixer toggled Off: ${JSON.stringify(copyOffCheck)}`);
    assert(copyOffCheck.preventedWhenOff === false, 'Selection copy interception stayed active when Fixer was Off');

    // Toggle Fixer back On: user copy button reappears and copies exact rawPrompt.
    await copyPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await copyPage.waitForFunction(
      () => document.querySelectorAll('.markdown-container > .elm-mf-user-copy-slot > .elm-mf-user-copy').length === 1,
      null,
      { timeout: 5000 }
    );
    await copyPage.evaluate(() => document.querySelector('.elm-mf-user-copy').click());
    await copyPage.waitForFunction(() => window.__copiedWrites.length === 2, null, { timeout: 3000 });
    const copiedReEnabledText = await copyPage.evaluate(() => window.__copiedWrites[1]);
    assert(copiedReEnabledText === rawPrompt, `User copy button failed after re-enabling Fixer: ${copiedReEnabledText}`);
    await copyPage.close();

    // Fresh page initialized with Fixer Off: zero user copy buttons while Off;
    // toggling On mounts it and clicking copies exact rawPrompt from /api/chat-history.
    const lazyCopyPage = await setupPage(browser, {
      viewport: { width: 1280, height: 800 },
      url: 'https://elm.edina.ac.uk/c/test-lazy-copy',
      html: copyHtml,
      initScripts: [() => {
        localStorage.setItem('elmMathFixerEnabled', 'false');
        window.__copiedWrites = [];
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: async (text) => { window.__copiedWrites.push(text); } },
          configurable: true
        });
      }],
      json: {
        chatId: 'chat-lazy-copy',
        reply: [{ id: '0c2ddb5c-eee2-453e-9f65-bb09d393af63', prompt: rawPrompt, replyType: 'user' }]
      }
    });
    await lazyCopyPage.waitForTimeout(300);
    const initialOffBtns = await lazyCopyPage.evaluate(
      () => document.querySelectorAll('.elm-mf-user-copy, .elm-mf-user-copy-slot').length
    );
    assert(initialOffBtns === 0, `User copy button appeared while page initialized Off: ${initialOffBtns}`);
    await lazyCopyPage.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await lazyCopyPage.waitForFunction(
      () => document.querySelectorAll('.markdown-container > .elm-mf-user-copy-slot > .elm-mf-user-copy').length === 1,
      null,
      { timeout: 5000 }
    );
    await lazyCopyPage.evaluate(() => document.querySelector('.elm-mf-user-copy').click());
    await lazyCopyPage.waitForFunction(() => window.__copiedWrites.length === 1, null, { timeout: 3000 });
    const lazyCopied = await lazyCopyPage.evaluate(() => window.__copiedWrites[0]);
    assert(lazyCopied === rawPrompt, `User copy button after Off->On failed: ${lazyCopied}`);
    await lazyCopyPage.close();

    // Case 18: Math Fixer workspace (General settings, custom LaTeX macros + source + 4 demo chips,
    // Prompts cards, Developer tab + Alt+click shared popup, Esc & sidebar auto-close).
    const wsUserRaw = 'Define $\\PL(X)$ on $\\R$.';
    const wsAiRaw = 'Consider $\\PL(X)$ and $\\R$ here.';
    const wsHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
      body { margin: 0; font-family: system-ui, sans-serif; }
      header { display: flex; justify-content: flex-end; align-items: center; height: 56px; padding: 0 20px; border-bottom: 1px solid #ddd; }
      aside { position: fixed; top: 56px; left: 0; width: 240px; bottom: 0; border-right: 1px solid #ddd; }
      nav { display: flex; flex-direction: column; }
      .nav-item { display: flex; align-items: center; height: 48px; padding: 0 20px; border: 0; background: transparent; text-align: left; }
      main { margin-left: 240px; padding: 24px; }
    </style></head><body>
      <header><button id="chat-icon">Chat</button></header>
      <aside><nav>
        <button class="nav-item" id="native-prompts"><span>Prompts</span></button>
        <button class="nav-item" id="model-guide"><span>Model Guide</span></button>
      </nav></aside>
      <main>
        <div class="response" id="ws-u1">
          <div class="markdown-container"><div class="markdown-user"><p>Define $\\PL(X)$ on $\\R$.</p></div></div>
        </div>
        <div class="response" id="ws-a1">
          <div class="markdown-container"><div class="markdown" id="ws-ai-md"><p>Consider $\\PL(X)$ and $\\R$ here.</p></div></div>
        </div>
      </main>
    </body></html>`;
    const wsPage = await setupPage(browser, {
      viewport: { width: 1280, height: 800 },
      url: 'https://elm.edina.ac.uk/c/test-workspace-18',
      html: wsHtml,
      initScripts: [() => {
        localStorage.setItem('elmMathFixerEnabled', 'true');
        localStorage.removeItem('elmMathFixerSettings');
        window.__copiedWrites = [];
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: async (text) => { window.__copiedWrites.push(text); } },
          configurable: true
        });
      }],
      json: {
        chatId: 'chat-ws-18',
        reply: [
          { id: 'ws-u1', prompt: wsUserRaw, replyType: 'user' },
          { id: 'ws-a1', prompt: wsAiRaw, replyType: 'ai' }
        ]
      }
    });
    await wsPage.waitForFunction(
      () => document.querySelectorAll('#ws-ai-md .katex').length >= 2,
      null,
      { timeout: 6000 }
    );

    // Before custom macros: \PL renders with red KaTeX unknown color, while \R is also red.
    const beforeMacroErrors = await wsPage.evaluate(() =>
      document.querySelectorAll('#ws-ai-md .katex [style*="cc0000"]').length
    );
    assert(beforeMacroErrors >= 2, `expected red unknown macro spans before defining \\PL and \\R, got ${beforeMacroErrors}`);

    // Open fx Math Fixer workspace
    await wsPage.click('#elm-math-fixer-prompt-button');
    await wsPage.mouse.move(600, 300);
    const wsMeta = await wsPage.evaluate(() => {
      const ws = document.querySelector('#elm-math-fixer-workspace');
      const tabs = Array.from(ws?.querySelectorAll('.elm-mf-ws-tab') || []).map((t) => t.textContent.trim());
      const activeTab = ws?.querySelector('.elm-mf-ws-tab.is-active')?.dataset.tab;
      const badge = ws?.querySelector('.elm-mf-ws-version')?.textContent?.trim();
      const disclaimer = ws?.querySelector('.elm-mf-ws-disclaimer')?.textContent?.trim() || '';
      const launcher = document.querySelector('#elm-math-fixer-prompt-button');
      return {
        open: Boolean(ws && !ws.hidden),
        tabs,
        activeTab,
        badge,
        disclaimer,
        launcherBg: launcher ? getComputedStyle(launcher).backgroundColor : null,
        scrollbarGutter: ws ? getComputedStyle(ws).scrollbarGutter : null,
        top: Number.parseInt(ws?.style.top || '0', 10),
        left: Number.parseInt(ws?.style.left || '0', 10),
        beforePrompts: launcher?.nextElementSibling?.id === 'native-prompts'
      };
    });
    assert(wsMeta.open, 'workspace should open on clicking fx Math Fixer');
    assert(wsMeta.beforePrompts, 'fx Math Fixer button should sit above Prompts');
    assert(wsMeta.activeTab === 'general', `expected General as default tab, got ${wsMeta.activeTab}`);
    assert(wsMeta.scrollbarGutter === 'stable both-edges', `expected scrollbar-gutter: stable both-edges, got ${wsMeta.scrollbarGutter}`);
    assert(wsMeta.launcherBg === 'rgba(0, 0, 0, 0)', `Math Fixer sidebar button should not keep green active fill, got ${wsMeta.launcherBg}`);
    assert(wsMeta.badge === `v${manifest.version}`, `expected badge v${manifest.version}, got ${wsMeta.badge}`);
    assert(
      wsMeta.disclaimer.includes('not affiliated with ELM') && wsMeta.disclaimer.includes('No user data is collected'),
      `workspace disclaimer line missing third-party/privacy wording: ${wsMeta.disclaimer}`
    );
    assert(
      JSON.stringify(wsMeta.tabs) === JSON.stringify(['General', 'LaTeX Macros', 'Prompts', 'Developer', 'About']),
      `unexpected workspace tabs: ${JSON.stringify(wsMeta.tabs)}`
    );
    assert(wsMeta.top >= 50 && wsMeta.left >= 230, `workspace geometry did not align below header & right of sidebar: ${JSON.stringify(wsMeta)}`);

    // Re-clicking fx Math Fixer while already open stays on the Math Fixer workspace.
    await wsPage.click('#elm-math-fixer-prompt-button');
    const stillOpenOnReclick = await wsPage.evaluate(() => document.querySelector('#elm-math-fixer-workspace')?.hidden === false);
    assert(stillOpenOnReclick, 'clicking fx Math Fixer again should remain on the Math Fixer workspace');

    // General tab is active by default and merges Math Repair (Auto/Lite/Raw + Switch/Mode bar) & Copy Tools.
    const generalMeta = await wsPage.evaluate(() => {
      const ws = document.querySelector('#elm-math-fixer-workspace');
      const guides = Array.from(ws?.querySelectorAll('.elm-mf-mode-guide-item') || []).map((el) => ({
        mode: el.dataset.mode,
        active: el.classList.contains('is-active'),
        text: el.textContent || ''
      }));
      const controls = Array.from(ws?.querySelectorAll('[data-setting="topBarControl"]') || []).map((el) => el.dataset.value);
      const copyControls = ws?.querySelectorAll('[data-setting="userCopyButton"], [data-setting="selectionCopyTex"]').length || 0;
      return { guides, controls, copyControls };
    });
    assert(
      generalMeta.guides.length === 3 &&
      generalMeta.guides.find((g) => g.mode === 'auto')?.active === true &&
      generalMeta.guides.some((g) => g.mode === 'lite' && g.text.includes('Lightweight fix directly on the page')) &&
      generalMeta.guides.some((g) => g.mode === 'raw' && g.text.includes('Re-renders replies from the original Markdown text')) &&
      JSON.stringify(generalMeta.controls) === JSON.stringify(['switch', 'bar']) &&
      generalMeta.copyControls === 2,
      `General tab did not render expected Math Repair & Copy Tools cards: ${JSON.stringify(generalMeta)}`
    );

    // Switch to LaTeX Macros tab
    await wsPage.click('#elm-math-fixer-workspace [data-tab="macros"]');
    const demoChips = await wsPage.evaluate(() =>
      Array.from(document.querySelectorAll('#elm-math-fixer-workspace .elm-mf-demo-chip')).map((c) => c.dataset.demoMacro)
    );
    assert(
      JSON.stringify(demoChips) === JSON.stringify(['\\Q', '\\C']),
      `expected exactly 2 demo chips, got ${JSON.stringify(demoChips)}`
    );

    // Click \Q quick example chip
    await wsPage.locator('#elm-math-fixer-workspace .elm-mf-demo-chip').first().click();
    // Add \PL -> \mathrm{PL} via Table UI
    await wsPage.click('#elm-math-fixer-workspace .elm-mf-macros-actions .elm-mf-btn-primary');
    await wsPage.evaluate(() => {
      const rows = document.querySelectorAll('#elm-math-fixer-workspace .elm-mf-macro-row');
      const last = rows[rows.length - 1];
      const cmd = last.querySelector('.elm-mf-col-cmd input');
      const exp = last.querySelector('.elm-mf-col-exp input');
      cmd.value = '\\PL';
      cmd.dispatchEvent(new Event('input', { bubbles: true }));
      exp.value = '\\mathrm{PL}';
      exp.dispatchEvent(new Event('input', { bubbles: true }));
      exp.dispatchEvent(new Event('blur', { bubbles: true }));
    });

    await wsPage.waitForFunction(
      () => document.querySelectorAll('#ws-ai-md .katex [style*="cc0000"]').length === 0 &&
            document.querySelectorAll('#ws-ai-md .katex-error').length === 0 &&
            (document.querySelector('#ws-ai-md')?.textContent || '').includes('PL'),
      null,
      { timeout: 6000 }
    );

    // Switch to LaTeX Source view, apply valid + recursive macro together
    await wsPage.click('#elm-math-fixer-workspace [data-macro-view="source"]');
    await wsPage.fill(
      '#elm-math-fixer-workspace .elm-mf-macro-source',
      '\\newcommand{\\PL}{\\mathrm{PL}}\n\\newcommand{\\R}{\\mathbb{R}}\n\\newcommand{\\bad}{\\bad}\n\\newcommand{\\id}{\\mathrm{id}}'
    );
    await wsPage.click('#elm-math-fixer-workspace .elm-mf-macros-body .elm-mf-btn-primary');
    const sourceApplyCheck = await wsPage.evaluate(() => {
      const statusText = document.querySelector('#elm-math-fixer-workspace .elm-mf-macro-source-status')?.textContent || '';
      const active = globalThis.ELMMathFixerSettings.getActiveMacroMap();
      return {
        statusText,
        hasPL: active['\\PL'] === '\\mathrm{PL}',
        hasId: active['\\id'] === '\\mathrm{id}',
        hasBad: Boolean(active['\\bad'])
      };
    });
    assert(sourceApplyCheck.hasPL && sourceApplyCheck.hasId && !sourceApplyCheck.hasBad,
      `recursive macro leaked into active map or valid macros dropped: ${JSON.stringify(sourceApplyCheck)}`);
    assert(sourceApplyCheck.statusText.includes('Recursive'), `expected recursion diagnostic in source status: ${sourceApplyCheck.statusText}`);

    // Verify Developer dashboard while Fixer is On (active repairs, KPI grid, breakdown table, Copy JSON)
    await wsPage.click('#elm-math-fixer-workspace [data-tab="developer"]');
    await wsPage.waitForTimeout(150);
    const devActiveCheck = await wsPage.evaluate(() => {
      const ws = document.querySelector('#elm-math-fixer-workspace');
      const kpis = Array.from(ws?.querySelectorAll('.elm-mf-dev-kpi') || []).map((k) => k.textContent || '');
      const text = ws?.querySelector('.elm-mf-devbody')?.textContent || '';
      const ctxText = ws?.querySelector('.elm-mf-dev-context')?.textContent || '';
      const details = Array.from(ws?.querySelectorAll('.elm-mf-dev-details') || []);
      const internalsOpen = details[1] ? details[1].open === true : false;
      const breakdownRows = ws?.querySelectorAll('.elm-mf-dev-msgtable tbody tr').length || 0;
      const copyBtn = Array.from(ws?.querySelectorAll('.elm-mf-dev-topbar button') || [])
        .find((b) => b.textContent.trim() === 'Copy JSON' || b.textContent.trim() === 'Copied');
      copyBtn?.click();
      return { kpiCount: kpis.length, kpis, text, ctxText, internalsOpen, breakdownRows };
    });
    await wsPage.waitForFunction(() => window.__copiedWrites.some((t) => {
      try { return Boolean(JSON.parse(t)?.repairs); } catch { return false; }
    }));
    const devCopiedJson = await wsPage.evaluate(() => {
      for (let i = window.__copiedWrites.length - 1; i >= 0; i--) {
        try {
          const parsed = JSON.parse(window.__copiedWrites[i]);
          if (parsed && parsed.repairs) return parsed;
        } catch {
          // skip prompt copies
        }
      }
      return null;
    });
    assert(
      devActiveCheck.kpiCount === 4 &&
      devActiveCheck.breakdownRows >= 1 &&
      devActiveCheck.internalsOpen &&
      devActiveCheck.ctxText.includes('Inspecting chat') &&
      devActiveCheck.ctxText.includes('chat:chat-ws-18') &&
      devActiveCheck.text.includes('Repairs (this chat)') &&
      devActiveCheck.text.includes('fixes') &&
      devActiveCheck.text.includes('rescued') &&
      devActiveCheck.text.includes('Visible math DOM') &&
      devActiveCheck.text.includes('Message breakdown') &&
      devActiveCheck.text.includes('Raw fetch & scan internals'),
      `Developer active dashboard check failed: ${JSON.stringify({ kpiCount: devActiveCheck.kpiCount, ctxText: devActiveCheck.ctxText, internalsOpen: devActiveCheck.internalsOpen, breakdownRows: devActiveCheck.breakdownRows, text: devActiveCheck.text.slice(0, 500) })}`
    );
    assert(
      devCopiedJson &&
      devCopiedJson.context?.chatId === 'chat-ws-18' &&
      devCopiedJson.context?.hasChat === true &&
      devCopiedJson.repairs.total >= 2 &&
      devCopiedJson.repairs.rescued >= 2 &&
      devCopiedJson.dom.katexNodes >= 2 &&
      devCopiedJson.perf?.scans >= 1 &&
      devCopiedJson.memory?.rawCacheReplies === 2,
      `Developer JSON report missing active repairs/perf/memory/context stats: ${JSON.stringify(devCopiedJson?.context)} / ${JSON.stringify(devCopiedJson?.repairs)}`
    );

    // Switch to General tab -> Always show user copy + Always active selection copy with \(\)
    await wsPage.click('#elm-math-fixer-workspace [data-tab="general"]');
    await wsPage.click('#elm-math-fixer-workspace [data-setting="userCopyMode"][data-value="always"]');
    await wsPage.click('#elm-math-fixer-workspace [data-setting="selectionCopyMode"][data-value="always"]');
    await wsPage.click('#elm-math-fixer-workspace [data-setting="selectionCopyDelimiters"][data-value="paren"]');

    // Back to chat (also forwards click to an underlying native Back to current chat control if present)
    await wsPage.evaluate(() => {
      window.__nativeBackClicked = false;
      const nb = document.createElement('button');
      nb.id = 'native-back-btn';
      nb.textContent = '< Back to current chat';
      nb.style.cssText = 'position:fixed;left:260px;top:70px;height:30px;';
      nb.addEventListener('click', () => { window.__nativeBackClicked = true; nb.remove(); });
      document.querySelector('main').prepend(nb);
    });
    await wsPage.click('#elm-math-fixer-workspace .elm-mf-ws-back');
    const curtainCheck = await wsPage.evaluate(() => {
      const ws = document.querySelector('#elm-math-fixer-workspace');
      const curtain = document.querySelector('.elm-mf-nav-curtain');
      return {
        hidden: ws?.hidden === true,
        nativeClicked: window.__nativeBackClicked === true,
        hasCurtain: Boolean(curtain),
        pointerEvents: curtain ? getComputedStyle(curtain).pointerEvents : null
      };
    });
    assert(
      curtainCheck.hidden && curtainCheck.nativeClicked && curtainCheck.hasCurtain && curtainCheck.pointerEvents === 'none',
      `Back transition curtain check failed: ${JSON.stringify(curtainCheck)}`
    );
    await wsPage.waitForFunction(
      () => document.querySelectorAll('.elm-mf-nav-curtain').length === 0,
      null,
      { timeout: 2000 }
    );

    await wsPage.click('#elm-math-fixer-toggle');
    await wsPage.waitForTimeout(300);
    const generalAlwaysOff = await wsPage.evaluate(() => {
      const userCopyBtns = document.querySelectorAll('.elm-mf-user-copy').length;
      const aiP = document.querySelector('#ws-ai-md p');
      // Even with Fixer Off, test selection copy-tex if any .katex element exists (e.g. ELM native math)
      const katexSpan = document.createElement('span');
      katexSpan.className = 'katex';
      const ann = document.createElement('annotation');
      ann.setAttribute('encoding', 'application/x-tex');
      ann.textContent = '\\PL(X)';
      katexSpan.appendChild(ann);
      aiP.appendChild(katexSpan);
      const range = document.createRange();
      range.selectNodeContents(katexSpan);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const dt = new DataTransfer();
      const ev = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt });
      document.dispatchEvent(ev);
      katexSpan.remove();
      return { userCopyBtns, prevented: ev.defaultPrevented, plain: dt.getData('text/plain') };
    });
    assert(generalAlwaysOff.userCopyBtns === 1, `expected user copy button preserved when Off in Always mode, got ${generalAlwaysOff.userCopyBtns}`);
    assert(generalAlwaysOff.prevented && generalAlwaysOff.plain === '\\(\\PL(X)\\)',
      `expected \\(\\) delimiter selection copy in Always mode when Off, got ${JSON.stringify(generalAlwaysOff)}`);

    // Developer tab + About tab (no external update check) + Esc close + Sidebar click close + Alt+click shared popup
    await wsPage.click('#elm-math-fixer-prompt-button');
    await wsPage.click('#elm-math-fixer-workspace [data-tab="developer"]');
    const devDiagCheck = await wsPage.evaluate(() => {
      const ws = document.querySelector('#elm-math-fixer-workspace');
      const text = ws?.querySelector('.elm-mf-devbody')?.textContent || '';
      const kpiCount = ws?.querySelectorAll('.elm-mf-dev-kpi').length || 0;
      const perf = globalThis.ELMMathFixerRuntime?.getPerfStats?.();
      const coreCaches = globalThis.ELMMathFixerCore?.getCacheStats?.();
      const pairing = globalThis.ELMMathFixerRaw?.getPairingReport?.();
      return { text, kpiCount, perf, coreCaches, pairingCache: pairing?.cache || null };
    });
    const devTabText = devDiagCheck.text;
    assert(
      devDiagCheck.kpiCount === 4 &&
      devTabText.includes('Repairs (this chat)') &&
      devTabText.includes('Render Speed') &&
      devTabText.includes('Pairing Health') &&
      devTabText.includes('Memory & Caches') &&
      devTabText.includes('Runtime & Features') &&
      devTabText.includes('Performance & Memory') &&
      devTabText.includes('Off') &&
      devTabText.includes(`v${manifest.version}`) &&
      devTabText.includes('3 active') &&
      devTabText.includes('Last render') &&
      devTabText.includes('Last raw fetch') &&
      devTabText.includes('Session scans') &&
      devTabText.includes('Visible math DOM') &&
      devTabText.includes('Raw text cache') &&
      devTabText.includes('2 replies') &&
      devTabText.includes('Validation LRU') &&
      devTabText.includes('Tab JS heap (ELM + ext)'),
      `Developer tab missing upgraded dashboard or perf/memory fields: ${devTabText.slice(0, 700)}`
    );
    assert(
      devDiagCheck.perf &&
      devDiagCheck.perf.scans >= 1 &&
      typeof devDiagCheck.perf.lastRenderMs === 'number' &&
      devDiagCheck.perf.lastRenderMs >= 0 &&
      devDiagCheck.coreCaches?.limit === 500 &&
      devDiagCheck.pairingCache?.approxBytes > 0,
      `perf/cache runtime APIs invalid: ${JSON.stringify({ perf: devDiagCheck.perf, coreCaches: devDiagCheck.coreCaches, pairingCache: devDiagCheck.pairingCache })}`
    );

    await wsPage.click('#elm-math-fixer-workspace [data-tab="about"]');
    const aboutCheck = await wsPage.evaluate(() => {
      const panel = document.querySelector('#elm-math-fixer-workspace .elm-mf-ws-tabpanel');
      const links = Array.from(panel?.querySelectorAll('a') || []).map((a) => a.href);
      const buttons = Array.from(panel?.querySelectorAll('button') || []).map((b) => b.textContent.trim());
      return { text: panel?.textContent || '', links, buttons };
    });
    assert(
      aboutCheck.text.includes(`v${manifest.version}`) &&
      bundledKatexVersion === '0.19.1' &&
      aboutCheck.text.includes(bundledKatexVersion) &&
      aboutCheck.text.includes('Local / Unpacked (manual updates)'),
      `About tab missing version, KaTeX, or install source: ${aboutCheck.text.slice(0, 300)}`
    );
    assert(
      aboutCheck.links.some((href) => href.includes('chromewebstore.google.com/detail/elm-math-fixer/')) &&
      aboutCheck.links.some((href) => href === 'https://github.com/lambdacdm/ELM-Math-Fixer') &&
      aboutCheck.links.some((href) => href === 'https://github.com/lambdacdm/ELM-Math-Fixer/releases'),
      `About tab missing Chrome Web Store or GitHub links: ${JSON.stringify(aboutCheck.links)}`
    );
    assert(aboutCheck.buttons.length === 0, `About tab should not include external network action buttons: ${JSON.stringify(aboutCheck.buttons)}`);

    await wsPage.keyboard.press('Escape');
    const closedOnEsc = await wsPage.evaluate(() => document.querySelector('#elm-math-fixer-workspace').hidden === true);
    assert(closedOnEsc, 'Escape key did not close workspace');

    await wsPage.click('#elm-math-fixer-prompt-button');
    // Test clicking an Angular-style non-button sibling node inside sidebar
    await wsPage.evaluate(() => {
      const divNav = document.createElement('div');
      divNav.id = 'angular-div-nav-item';
      divNav.textContent = 'Custom Angular Item';
      divNav.style.cssText = 'height:40px;padding:0 20px;';
      document.querySelector('#native-prompts').parentElement.appendChild(divNav);
    });
    await wsPage.click('#angular-div-nav-item');
    const closedOnDivSidebar = await wsPage.evaluate(() => document.querySelector('#elm-math-fixer-workspace').hidden === true);
    assert(closedOnDivSidebar, 'clicking an arbitrary sidebar sibling div did not close workspace');

    await wsPage.click('#elm-math-fixer-prompt-button');
    await wsPage.click('#model-guide');
    const closedOnSidebar = await wsPage.evaluate(() => document.querySelector('#elm-math-fixer-workspace').hidden === true);
    assert(closedOnSidebar, 'clicking another sidebar item did not close workspace');

    await wsPage.click('#elm-math-fixer-toggle', { modifiers: ['Alt'] });
    const altPopupCheck = await wsPage.evaluate(() => {
      const p = document.querySelector('#elm-math-fixer-dev-panel');
      const body = p?.querySelector('.elm-mf-devbody');
      const details = Array.from(body?.querySelectorAll('details') || []);
      return {
        open: Boolean(p && !p.hidden),
        compact: Boolean(body?.classList.contains('elm-mf-dev-compact')),
        hasContext: Boolean(body?.querySelector('.elm-mf-dev-context')),
        kpiCount: body?.querySelectorAll('.elm-mf-dev-kpi').length || 0,
        hasOpenFullBtn: Boolean(p?.querySelector('.elm-mf-dev-openfull')),
        msgCollapsed: details[0] ? details[0].open === false : false,
        internalsCollapsed: details[1] ? details[1].open === false : false,
        text: body?.textContent || ''
      };
    });
    assert(
      altPopupCheck.open &&
      altPopupCheck.compact &&
      altPopupCheck.hasContext &&
      altPopupCheck.kpiCount === 4 &&
      altPopupCheck.hasOpenFullBtn &&
      altPopupCheck.msgCollapsed &&
      altPopupCheck.internalsCollapsed &&
      altPopupCheck.text.includes('Inspecting chat') &&
      altPopupCheck.text.includes('Off') &&
      altPopupCheck.text.includes('3 active') &&
      altPopupCheck.text.includes('Repairs (this chat)') &&
      altPopupCheck.text.includes('Render Speed') &&
      altPopupCheck.text.includes('Pairing Health') &&
      altPopupCheck.text.includes('Memory & Caches') &&
      altPopupCheck.text.includes('Tab JS heap (ELM + ext)'),
      `Alt+click floating popup did not show unified compact dashboard: ${JSON.stringify({ ...altPopupCheck, text: altPopupCheck.text.slice(0, 400) })}`
    );

    // Clicking "Open full view" in the popup switches cleanly to the workspace Developer tab.
    await wsPage.click('#elm-math-fixer-dev-panel .elm-mf-dev-openfull');
    const openFullCheck = await wsPage.evaluate(() => {
      const popup = document.querySelector('#elm-math-fixer-dev-panel');
      const ws = document.querySelector('#elm-math-fixer-workspace');
      const activeTab = ws?.querySelector('.elm-mf-ws-tab.is-active')?.dataset.tab;
      return { popupHidden: popup?.hidden === true, wsOpen: ws?.hidden === false, activeTab };
    });
    assert(
      openFullCheck.popupHidden && openFullCheck.wsOpen && openFullCheck.activeTab === 'developer',
      `Open full view button did not open workspace Developer tab: ${JSON.stringify(openFullCheck)}`
    );

    // Container query adaptation at narrower viewport (960x700 -> dashboard inline-size < 760px)
    await wsPage.setViewportSize({ width: 960, height: 700 });
    await wsPage.waitForTimeout(220);
    const narrowLayoutCheck = await wsPage.evaluate(() => {
      const ws = document.querySelector('#elm-math-fixer-workspace');
      const kpiGrid = ws?.querySelector('.elm-mf-dev-kpi-grid');
      const cardsGrid = ws?.querySelector('.elm-mf-dev-cards-grid');
      const kpiCols = kpiGrid ? getComputedStyle(kpiGrid).gridTemplateColumns.trim().split(/\s+/).length : 0;
      const cardsCols = cardsGrid ? getComputedStyle(cardsGrid).gridTemplateColumns.trim().split(/\s+/).length : 0;
      return {
        scrollWidth: ws?.scrollWidth || 0,
        clientWidth: ws?.clientWidth || 0,
        kpiCols,
        cardsCols
      };
    });
    assert(
      narrowLayoutCheck.scrollWidth <= narrowLayoutCheck.clientWidth + 2 &&
      narrowLayoutCheck.kpiCols === 2 &&
      narrowLayoutCheck.cardsCols === 1,
      `Developer dashboard failed narrow viewport container query layout: ${JSON.stringify(narrowLayoutCheck)}`
    );

    // Developer workspace tab & Alt+click popup preserve scroll position and <details> state across refreshes.
    const wsScrollPreserve = await wsPage.evaluate(() => {
      const ws = document.querySelector('#elm-math-fixer-workspace');
      const internals = ws?.querySelector('details[data-dev-section="internals"]');
      if (internals) internals.open = false;
      const targetScroll = Math.max(0, Math.min(180, (ws?.scrollHeight || 0) - (ws?.clientHeight || 0)));
      if (ws) ws.scrollTop = targetScroll;
      globalThis.ELMMathFixerUI?.refreshOpenDevViews?.();
      const wsAfter = document.querySelector('#elm-math-fixer-workspace');
      const internalsAfter = wsAfter?.querySelector('details[data-dev-section="internals"]');
      return {
        targetScroll,
        scrollAfter: wsAfter?.scrollTop || 0,
        internalsOpenAfter: internalsAfter?.open
      };
    });
    assert(
      wsScrollPreserve.targetScroll > 20 &&
      Math.abs(wsScrollPreserve.scrollAfter - wsScrollPreserve.targetScroll) <= 2 &&
      wsScrollPreserve.internalsOpenAfter === false,
      `Workspace Developer tab lost scrollTop or <details> state on refresh: ${JSON.stringify(wsScrollPreserve)}`
    );

    await wsPage.keyboard.press('Escape');
    await wsPage.click('#elm-math-fixer-toggle', { modifiers: ['Alt'] });
    const popupPreserve = await wsPage.evaluate(async () => {
      const panel = document.querySelector('#elm-math-fixer-dev-panel');
      const internals = panel?.querySelector('details[data-dev-section="internals"]');
      if (internals) internals.open = true;
      const targetScroll = Math.max(0, Math.min(140, (panel?.scrollHeight || 0) - (panel?.clientHeight || 0)));
      if (panel) panel.scrollTop = targetScroll;
      globalThis.ELMMathFixerUI?.refreshOpenDevViews?.();
      await globalThis.ELMMathFixerRuntime?.scan?.([document], true, { rawForce: true, explicitRescan: true });
      const panelAfter = document.querySelector('#elm-math-fixer-dev-panel');
      const internalsAfter = panelAfter?.querySelector('details[data-dev-section="internals"]');
      return {
        targetScroll,
        scrollAfter: panelAfter?.scrollTop || 0,
        internalsOpenAfter: internalsAfter?.open
      };
    });
    assert(
      popupPreserve.targetScroll > 20 &&
      Math.abs(popupPreserve.scrollAfter - popupPreserve.targetScroll) <= 2 &&
      popupPreserve.internalsOpenAfter === true,
      `Alt+click Dev popup lost scrollTop or expanded <details> state on refresh: ${JSON.stringify(popupPreserve)}`
    );

    // UI16 + UI17 + FD10 + MR22 Tier C checks
    const tierCCheck = await wsPage.evaluate(() => {
      // UI16: documentElement mirrors --elm-mf-accent set on toggle (if any)
      const toggle = document.querySelector('#elm-math-fixer-toggle');
      if (toggle) {
        const rootAccent = document.documentElement.style.getPropertyValue('--elm-mf-accent');
        const toggleAccent = toggle.style.getPropertyValue('--elm-mf-accent');
        if (rootAccent !== toggleAccent) {
          return { ok: false, reason: `UI16 mismatch: root=${rootAccent} toggle=${toggleAccent}` };
        }
      }

      // FD10: Non-Latin letters (Greek/accented) are not treated as icons; externalTemplate never leaks title/data-*
      const fdBox = document.createElement('section');
      fdBox.className = 'markdown';
      fdBox.innerHTML = '<p>第一段正文内容足够长用来稳定匹配文档锚点 <span class="katex"><annotation encoding="application/x-tex">x_1</annotation></span></p><p><a href="https://existing.example.com" title="Existing Title" data-leak="bad">Existing</a> <a href="https://alpha.example.com">Alpha <span class="badge">\u03b1</span></a></p>';
      document.querySelector('main').appendChild(fdBox);
      const fd10Status = globalThis.ELMMathFixerFullDoc.renderContainerDoc(
        fdBox,
        '第一段正文内容足够长用来稳定匹配文档锚点 $x_1$\n\n[Existing](https://existing.example.com) [Alpha \u03b1](https://alpha.example.com) [Unmatched](https://other.example.com)',
        'fd10-key'
      );
      const alphaLink = fdBox.querySelector('.elm-math-full-doc a[href="https://alpha.example.com"]');
      const otherLink = fdBox.querySelector('.elm-math-full-doc a[href="https://other.example.com"]');
      const fd10Ok = Boolean(
        fd10Status === 'rendered' &&
        alphaLink &&
        alphaLink.querySelectorAll('.badge').length === 0 &&
        otherLink &&
        !otherLink.getAttribute('title') &&
        !otherLink.getAttribute('data-leak')
      );
      fdBox.remove();
      if (!fd10Ok) return { ok: false, reason: `FD10 failed (${fd10Status}): alpha=${Boolean(alphaLink)}, badges=${alphaLink?.querySelectorAll('.badge').length}, other=${Boolean(otherLink)}, title=${otherLink?.getAttribute('title')}` };

      // MR22: Escaped \$ does not steal getMathBodyRanges pairing, and tab boundary whitespace restores as \t.
      const mrHost = document.createElement('div');
      mrHost.className = 'markdown';
      const p = document.createElement('p');
      p.innerHTML = '\\$5 <span class="katex"><annotation encoding="application/x-tex">u</annotation></span> and $L<em>n(z</em>1)$';
      const pTab = document.createElement('p');
      pTab.innerHTML = 'before\t<span class="katex"><annotation encoding="application/x-tex">x</annotation></span>';
      mrHost.append(p, pTab);
      document.querySelector('main').appendChild(mrHost);
      globalThis.ELMMathFixerRepair.processContainer(mrHost, null);
      const rescuedTex = p.querySelector('.elm-math-rescued-text .katex annotation[encoding="application/x-tex"]')?.textContent || '';
      const tabSpacerChar = pTab.querySelector('.elm-math-boundary-space')?.dataset.originalWhitespace;
      mrHost.remove();
      if (!rescuedTex.includes('L_n(z_1)') || tabSpacerChar !== '\t') {
        return { ok: false, reason: `MR22 failed: rescuedTex=${JSON.stringify(rescuedTex)}, tabSpacer=${JSON.stringify(tabSpacerChar)}` };
      }
      return { ok: true };
    });
    assert(tierCCheck.ok, tierCCheck.reason);

    // Clicking inside Alt+click popup keeps it open; clicking outside blank area or pressing Escape closes it.
    await wsPage.click('#elm-math-fixer-dev-panel .elm-mf-help');
    assert(
      await wsPage.evaluate(() => document.querySelector('#elm-math-fixer-dev-panel')?.hidden === false),
      'clicking inside Alt+click popup should keep it open'
    );
    await wsPage.mouse.click(40, 620);
    assert(
      await wsPage.evaluate(() => document.querySelector('#elm-math-fixer-dev-panel')?.hidden === true),
      'clicking outside Alt+click popup did not close it'
    );
    await wsPage.click('#elm-math-fixer-toggle', { modifiers: ['Alt'] });
    assert(
      await wsPage.evaluate(() => document.querySelector('#elm-math-fixer-dev-panel')?.hidden === false),
      'Alt+click did not re-open diagnostics popup'
    );
    await wsPage.keyboard.press('Escape');
    assert(
      await wsPage.evaluate(() => document.querySelector('#elm-math-fixer-dev-panel')?.hidden === true),
      'pressing Escape did not close Alt+click diagnostics popup'
    );

    // Batch 4A regressions: R1 (gaps -> full-doc upgrade), L2 (no claimedReplies steal),
    // R3 (KaTeX 0.19.1 boundary probes), UC1 (strip hidden/button from copy + Ctrl+A), R8 (Esc layering).
    const batch4aModeCheck = await wsPage.evaluate(async () => {
      // R1: Container with nested per-gap .elm-math-full-original upgrades cleanly to .elm-math-full-doc.
      const r1Host = document.createElement('section');
      r1Host.className = 'markdown';
      r1Host.innerHTML = '<p>长正文锚点甲乙丙丁戊己庚辛 <span class="elm-math-full-original" style="display:none">$x_1$</span><span class="elm-math-full-rendered">x_1</span> 后续内容。</p>';
      document.querySelector('main').appendChild(r1Host);
      const r1Raw = '长正文锚点甲乙丙丁戊己庚辛 $x_1$ 后续内容。';
      const r1Status = globalThis.ELMMathFixerFullDoc.renderContainerDoc(r1Host, r1Raw, 'r1-key');
      const r1HasDoc = Boolean(r1Host.querySelector(':scope > .elm-math-full-doc'));
      r1Host.remove();
      if (r1Status !== 'rendered' || !r1HasDoc) {
        return { ok: false, reason: `R1 blocked full-doc upgrade: status=${r1Status}, hasDoc=${r1HasDoc}` };
      }

      // R3 + UC1: KaTeX 0.19.1 start \u200b / end .katex-mathml boundary probes & HTML copy stripping.
      const copyHost = document.createElement('section');
      copyHost.className = 'markdown';
      const htmlA = globalThis.katex.renderToString('x_1', { throwOnError: false });
      const htmlB = globalThis.katex.renderToString('\\frac{a}{b}', { throwOnError: false });
      copyHost.innerHTML = `<p id="r3-p">Before ${htmlA} middle ${htmlB} after <button type="button">Copy</button><span hidden>$secret$</span></p>`;
      document.querySelector('main').appendChild(copyHost);
      const pEl = copyHost.querySelector('#r3-p');
      const firstVlist = pEl.querySelectorAll('.katex')[0].querySelector('.katex-html .vlist-s');
      const secondHtml = pEl.querySelectorAll('.katex')[1].querySelector('.katex-html');
      const r3Range = document.createRange();
      r3Range.setStart(firstVlist.firstChild, 0);
      r3Range.setEnd(secondHtml, 0);
      const sel = globalThis.getSelection();
      sel.removeAllRanges();
      sel.addRange(r3Range);
      const dt1 = new DataTransfer();
      const ev1 = new ClipboardEvent('copy', { clipboardData: dt1, cancelable: true });
      document.dispatchEvent(ev1);
      if (ev1.defaultPrevented) {
        copyHost.remove();
        return { ok: false, reason: `R3 boundary probe pulled unselected katex: plain=${dt1.getData('text/plain')}` };
      }

      const ucRange = document.createRange();
      ucRange.selectNodeContents(pEl);
      sel.removeAllRanges();
      sel.addRange(ucRange);
      const dt2 = new DataTransfer();
      const ev2 = new ClipboardEvent('copy', { clipboardData: dt2, cancelable: true });
      document.dispatchEvent(ev2);
      sel.removeAllRanges();
      copyHost.remove();
      const copiedHtml = dt2.getData('text/html');
      if (!ev2.defaultPrevented || copiedHtml.includes('<button') || copiedHtml.includes('$secret$')) {
        return { ok: false, reason: `UC1 leaked button or hidden node into HTML: ${copiedHtml}` };
      }

      // L2: Two containers where Batch leaves second duplicate unmatched must NOT steal claimed reply via rawFor.
      const savedFetch = globalThis.fetch;
      const prevFixerEnabled = globalThis.ELMMathFixerUI.isFixerEnabled();
      globalThis.ELMMathFixerUI.setFixerEnabled(true);
      const DUP_RAW = '重复消息拦截测试中文指纹甲乙丙丁戊己庚辛 $m_1$ 结束。';
      globalThis.fetch = async () => ({
        status: 200,
        json: async () => ({ chatId: 'chat-l2', reply: [{ id: 'l2-1', reply: DUP_RAW, replyType: 'assistant' }] })
      });
      globalThis.ELMMathFixerRaw.clearCache();
      await globalThis.ELMMathFixerRaw.ensureRaw({ force: true });
      const d1 = document.createElement('section');
      const d2 = document.createElement('section');
      d1.className = 'markdown';
      d2.className = 'markdown';
      d1.innerHTML = '<p>重复消息拦截测试中文指纹甲乙丙丁戊己庚辛 <span>m_1</span> 结束。</p>';
      d2.innerHTML = '<p>重复消息拦截测试中文指纹甲乙丙丁戊己庚辛 <span>m_2</span> 结束。</p>';
      document.querySelector('main').append(d1, d2);
      await new Promise((resolve) => {
        if (typeof globalThis.ELMMathFixerRuntime?.runWhenMathQuiet === 'function') {
          globalThis.ELMMathFixerRuntime.runWhenMathQuiet(resolve);
        } else {
          resolve();
        }
      });
      await globalThis.ELMMathFixerRuntime.scan([d1, d2], false);
      const d1Doc = Boolean(d1.querySelector(':scope > .elm-math-full-doc'));
      const d2Doc = Boolean(d2.querySelector(':scope > .elm-math-full-doc'));
      d1.remove();
      d2.remove();
      globalThis.fetch = savedFetch;
      globalThis.ELMMathFixerUI.setFixerEnabled(prevFixerEnabled);
      if (!d1Doc || d2Doc) {
        return { ok: false, reason: `L2 duplicate container stole claimed reply: d1Doc=${d1Doc}, d2Doc=${d2Doc}` };
      }

      // L6: dataset.fullEngine distinguishes doc vs gaps without colliding on dataset.fullGen.
      const l6Box = document.createElement('section');
      l6Box.className = 'markdown';
      l6Box.innerHTML = '<p>Gaps engine check 中文指纹甲乙丙丁戊己庚辛 <span>x_1</span> 结尾中文指纹测试甲乙丙丁戊己庚辛结束。</p>';
      document.querySelector('main').appendChild(l6Box);
      const l6Raw = 'Gaps engine check 中文指纹甲乙丙丁戊己庚辛 $x_1$ 结尾中文指纹测试甲乙丙丁戊己庚辛结束。';
      const l6GapStatus = globalThis.ELMMathFixerFull.processContainerFull(l6Box, l6Raw, 'l6-key');
      const l6DocOnGaps = globalThis.ELMMathFixerFullDoc.renderContainerDoc(l6Box, l6Raw, 'l6-key');
      const l6State = {
        gapStatus: l6GapStatus,
        gen: l6Box.dataset.fullGen,
        engine: l6Box.dataset.fullEngine,
        docOnGaps: l6DocOnGaps
      };
      globalThis.ELMMathFixerFull.restoreContainerFull(l6Box);
      const l6ClearedEngine = l6Box.dataset.fullEngine || null;
      l6Box.remove();
      if (
        l6State.gapStatus !== 'rendered' ||
        l6State.gen !== 'l6-key' ||
        l6State.engine !== 'gaps' ||
        l6State.docOnGaps !== 'fallback' ||
        l6ClearedEngine !== null
      ) {
        return { ok: false, reason: `L6 fullEngine failed: ${JSON.stringify({ l6State, l6ClearedEngine })}` };
      }

      // MM7a: cross-block holder anchored inside inline <em> restores cleanly without throwing.
      const mm7aBox = document.createElement('section');
      mm7aBox.className = 'markdown';
      mm7aBox.innerHTML = '<p>Start anchor 中文指纹甲乙丙丁戊己庚辛 <em>$a +</em></p><p><em>b$</em> end anchor 中文指纹。</p>';
      document.querySelector('main').appendChild(mm7aBox);
      const mm7aStatus = globalThis.ELMMathFixerFull.processContainerFull(
        mm7aBox,
        'Start anchor 中文指纹甲乙丙丁戊己庚辛 $a + b$ end anchor 中文指纹。',
        'mm7a-key'
      );
      globalThis.ELMMathFixerFull.restoreContainerFull(mm7aBox);
      const mm7aHtml = mm7aBox.innerHTML;
      mm7aBox.remove();
      if (mm7aStatus !== 'rendered' || !mm7aHtml.includes('<em>$a +</em>') || !mm7aHtml.includes('<em>b$</em>')) {
        return { ok: false, reason: `MM7a restoreHolderNode failed: status=${mm7aStatus}, html=${mm7aHtml}` };
      }

      // MM7b: trailing newline in <pre><code> matches fence body without marking fixed.
      const mm7bBox = document.createElement('section');
      mm7bBox.className = 'markdown';
      mm7bBox.innerHTML = '<pre><code class="language-latex">\\\\frac{1}{2}\n</code></pre>';
      document.querySelector('main').appendChild(mm7bBox);
      const mm7bRaw = '```latex\n\\\\frac{1}{2}\n```';
      const mm7bSplit = globalThis.ELMMathFixerFull.splitRaw(mm7bRaw);
      const mm7bMatches = globalThis.ELMMathFixerFull._debug.matchCodeBlocks(mm7bBox, mm7bSplit.fences, mm7bSplit.items);
      const mm7bStatus = globalThis.ELMMathFixerFull.processContainerFull(mm7bBox, mm7bRaw, 'mm7b-key');
      const mm7bCodeFixed = mm7bBox.querySelector('code')?.dataset.fullCodeFixed || null;
      mm7bBox.remove();
      if (mm7bMatches.length !== 1 || mm7bStatus !== 'no-math' || mm7bCodeFixed !== null) {
        return { ok: false, reason: `MM7b trailing newline mismatch: matches=${mm7bMatches.length}, status=${mm7bStatus}, fixed=${mm7bCodeFixed}` };
      }

      // MM8b: substantive text + <svg> is not treated as an icon, and image-only link is skipped as externalTemplate.
      const mm8bBox = document.createElement('section');
      mm8bBox.className = 'markdown';
      mm8bBox.innerHTML = [
        '<p>Ref <a href="https://docs.example.com" class="orig-docs">Docs <span class="ext"><svg width="10" height="10"></svg> Guides</span></a></p>',
        '<p><a href="https://img.example.com" class="orig-img"><img src="/a.png" alt="Logo"></a> BrandNew and <span>x_1</span> 这是验证链接图标与模板的长中文指纹测试结束。</p>'
      ].join('');
      document.querySelector('main').appendChild(mm8bBox);
      const mm8bStatus = globalThis.ELMMathFixerFullDoc.renderContainerDoc(
        mm8bBox,
        'Ref [Docs](https://docs.example.com) [BrandNew](https://brandnew.example.com) and $x_1$ 这是验证链接图标与模板的长中文指纹测试结束。',
        'mm8b-key'
      );
      const mm8bDocsHtml = mm8bBox.querySelector('.elm-math-full-doc a[href="https://docs.example.com"]')?.innerHTML || '';
      const mm8bNewClass = mm8bBox.querySelector('.elm-math-full-doc a[href="https://brandnew.example.com"]')?.className || '';
      mm8bBox.remove();
      if (mm8bStatus !== 'rendered' || mm8bDocsHtml.includes('Guides') || mm8bNewClass.includes('orig-img')) {
        return { ok: false, reason: `MM8b icon/template check failed: status=${mm8bStatus}, docs=${mm8bDocsHtml}, newClass=${mm8bNewClass}` };
      }
      return { ok: true };
    });
    assert(batch4aModeCheck.ok, batch4aModeCheck.reason);

    // R8: Stacked Workspace + Dev Panel -> first Escape closes ONLY Dev Panel, second closes Workspace.
    await wsPage.click('#elm-math-fixer-prompt-button');
    await wsPage.click('#elm-math-fixer-toggle', { modifiers: ['Alt'] });
    await wsPage.keyboard.press('Escape');
    const escLayer1 = await wsPage.evaluate(() => ({
      popupHidden: document.querySelector('#elm-math-fixer-dev-panel')?.hidden === true,
      wsOpen: document.querySelector('#elm-math-fixer-workspace')?.hidden === false
    }));
    assert(escLayer1.popupHidden && escLayer1.wsOpen, `R8 first Escape closed wrong layers: ${JSON.stringify(escLayer1)}`);
    await wsPage.keyboard.press('Escape');
    const escLayer2 = await wsPage.evaluate(() => document.querySelector('#elm-math-fixer-workspace')?.hidden === true);
    assert(escLayer2, 'R8 second Escape did not close Workspace');

    // UI17: "+ Add macro" in Table view updates the header summary pill immediately before typing.
    await wsPage.click('#elm-math-fixer-prompt-button');
    await wsPage.click('#elm-math-fixer-workspace [data-tab="macros"]');
    await wsPage.click('#elm-math-fixer-workspace [data-macro-view="table"]');
    const invalidCountBefore = await wsPage.evaluate(() => {
      const m = (document.querySelector('#elm-math-fixer-workspace .elm-mf-macros-summary')?.textContent || '').match(/(\d+)\s+invalid/);
      return m ? Number(m[1]) : 0;
    });
    await wsPage.click('#elm-math-fixer-workspace .elm-mf-macros-actions .elm-mf-btn-primary');
    const summaryAfterAdd = await wsPage.evaluate(() =>
      document.querySelector('#elm-math-fixer-workspace .elm-mf-macros-summary')?.textContent || ''
    );
    assert(summaryAfterAdd.includes(`${invalidCountBefore + 1} invalid`),
      `UI17 summary pill did not increment invalid count (${invalidCountBefore} -> ${invalidCountBefore + 1}) after + Add macro: ${summaryAfterAdd}`);

    // UC6b & UC6c: Source view demo chip live sync on input/click + >200 macro truncation warning.
    await wsPage.click('#elm-math-fixer-workspace [data-macro-view="source"]');
    const uc6SourceCheck = await wsPage.evaluate(() => {
      const ws = document.querySelector('#elm-math-fixer-workspace');
      const textarea = ws.querySelector('.elm-mf-macro-source');
      const chipQ = Array.from(ws.querySelectorAll('.elm-mf-demo-chip')).find((c) => c.dataset.demoMacro === '\\Q');
      textarea.value = '\\newcommand{\\Q}{\\mathbb{Q}}';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      const disabledWhenPresent = chipQ.disabled;
      textarea.value = '';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      const enabledAfterDelete = !chipQ.disabled;

      // >200 truncation warning on Apply, then restore previous macros
      const prevMacros = globalThis.ELMMathFixerSettings.getMacros();
      const bigSource = Array.from({ length: 201 }, (_, idx) => `\\newcommand{\\m${'a'.repeat(4)}${String.fromCharCode(65 + (idx % 26))}${'b'.repeat(Math.floor(idx / 26))}}{x}`).join('\n');
      textarea.value = bigSource;
      ws.querySelector('.elm-mf-macros-body .elm-mf-btn-primary').click();
      const statusText = ws.querySelector('.elm-mf-macro-source-status')?.textContent || '';
      globalThis.ELMMathFixerSettings.setMacros(prevMacros);
      return { disabledWhenPresent, enabledAfterDelete, statusText };
    });
    assert(
      uc6SourceCheck.disabledWhenPresent &&
      uc6SourceCheck.enabledAfterDelete &&
      uc6SourceCheck.statusText.includes('Only the first 200 macros were saved'),
      `UC6b/c source sync or >200 warning failed: ${JSON.stringify(uc6SourceCheck)}`
    );
    await wsPage.close();

    // Case 25: Correctness & SPA regressions (wiped doc rebuild, trailing fallback safety,
    // same-URL SPA chat switch + empty chat, Cleared selected documents, multi-container
    // mount vs single-container streaming, >4 container time-sliced Full-Doc order/settle).
    {
      // 25a. Early-stamp integrity: surviving data-full-gen + data-full-engine="doc" after DOM wipe still rebuilds.
      const wipePage = await setupPage(browser, {
        url: 'https://elm.edina.ac.uk/c/wipe-check',
        html: '<!doctype html><html><head><meta charset="utf-8"></head><body><main><section class="markdown" id="wipe-box"><p>正文足够长的对齐文本甲乙丙丁戊己庚辛 $x_1$ 结束。</p></section></main></body></html>',
        json: {
          chatId: 'wipe-chat',
          reply: [{ id: 'w1', reply: '正文足够长的对齐文本甲乙丙丁戊己庚辛 $x_1$ 结束。' }]
        }
      });
      await wipePage.waitForFunction(() => Boolean(document.querySelector('#wipe-box > .elm-math-full-doc')), null, { timeout: 5000 });
      const rebuiltStatus = await wipePage.evaluate(() => {
        const box = document.querySelector('#wipe-box');
        const gen = box.dataset.fullGen;
        box.innerHTML = '<p>正文足够长的对齐文本甲乙丙丁戊己庚辛 $x_1$ 结束。</p>';
        // dataset.fullGen & dataset.fullEngine === 'doc' survived Angular content replacement!
        const status = globalThis.ELMMathFixerFullDoc.renderContainerDoc(
          box,
          '正文足够长的对齐文本甲乙丙丁戊己庚辛 $x_1$ 结束。',
          gen
        );
        return { status, hasDoc: Boolean(box.querySelector(':scope > .elm-math-full-doc')) };
      });
      assert(rebuiltStatus.status === 'rendered' && rebuiltStatus.hasDoc,
        `25a wiped .elm-math-full-doc must rebuild even with matching fullGen: ${JSON.stringify(rebuiltStatus)}`);
      await wipePage.close();

      // 25b. Trailing-search fallback safety: unaligned trailing container falls back to fast-foreign without hiding footer.
      const trailFallbackPage = await setupPage(browser, {
        url: 'https://elm.edina.ac.uk/c/trail-fb',
        html: `<!doctype html><html><head><meta charset="utf-8"></head><body><main><section class="markdown" id="tf-box">
          <p>Alpha <em>$x_1 +</em> y_2$ tail $z_3$.</p>
          <div id="tf-footer">Search results used for answer <a href="https://example.com/tf">source</a></div>
        </section></main></body></html>`,
        json: {
          chatId: 'tf-chat',
          reply: [{ id: 'tf1', reply: 'Completely mismatched prose $x_1 + y_2$ mid $z_3$ completely changed.' }]
        }
      });
      await trailFallbackPage.waitForFunction(() => globalThis.ELMMathFixerRuntime.isScanSettled(), null, { timeout: 5000 });
      const tfState = await trailFallbackPage.evaluate(() => {
        const footer = document.querySelector('#tf-footer');
        const report = globalThis.ELMMathFixerRuntime.getScanReport();
        return {
          engine: report?.decisions?.[0]?.engine,
          foreignReason: report?.decisions?.[0]?.foreignReason,
          footerHidden: Boolean(footer?.closest('.elm-math-full-original, .elm-math-full-hidden')) || footer?.style.display === 'none',
          fullDocs: document.querySelectorAll('#tf-box .elm-math-full-doc').length,
          gapsRendered: document.querySelectorAll('#tf-box .elm-math-full-rendered, #tf-box .elm-math-full-block').length
        };
      });
      assert(
        tfState.engine === 'fast-foreign' &&
        tfState.foreignReason === 'search-results-trailing-fallback' &&
        !tfState.footerHidden &&
        tfState.fullDocs === 0 &&
        tfState.gapsRendered === 0,
        `25b trailing fallback must use fast-foreign and preserve footer: ${JSON.stringify(tfState)}`
      );
      await trailFallbackPage.close();

      // 25c & 25d & 25e & 25f: Constant /elm URL SPA switch, empty chat, Cleared selected documents,
      // chunked multi-container mount, and >4 container time-sliced Full-Doc.
      let activeChatPayload = {
        chatId: 'spa-a',
        reply: Array.from({ length: 6 }, (_, i) => ({
          id: `a-${i}`,
          reply: `Chat A 第 ${i + 1} 条消息中文指纹内容甲乙丙丁戊己庚辛 $x_${i} + y_${i}$ 结束。`,
          replyType: 'assistant'
        }))
      };
      let spaFetchCount = 0;
      const spaPage = await setupPage(browser, (route) => {
        spaFetchCount++;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(activeChatPayload)
        });
      }, {
        url: 'https://elm.edina.ac.uk/elm',
        html: `<!doctype html><html><head><meta charset="utf-8"></head><body>
          <header><div class="right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
          <main id="spa-main">
            <div class="response"><div class="markdown-user"><markdown><p>Cleared selected documents</p></markdown></div></div>
            ${Array.from({ length: 6 }, (_, i) =>
              `<div class="response"><section class="markdown" id="spa-a-${i}"><p>Chat A 第 ${i + 1} 条消息中文指纹内容甲乙丙丁戊己庚辛 $x_${i} + y_${i}$ 结束。</p></section></div>`
            ).join('')}
          </main>
        </body></html>`
      });
      await spaPage.waitForFunction(
        () => document.querySelectorAll('.elm-math-full-doc').length === 6 && globalThis.ELMMathFixerRuntime.isScanSettled(),
        null,
        { timeout: 10000 }
      );
      const chatAState = await spaPage.evaluate(() => ({
        clearedCopyButtons: document.querySelectorAll('.elm-mf-user-copy').length,
        report: globalThis.ELMMathFixerRuntime.getScanReport(),
        cacheKey: globalThis.ELMMathFixerRaw.getCacheKey()
      }));
      assert(chatAState.clearedCopyButtons === 0, `25d Cleared selected documents must not mount copy button, got ${chatAState.clearedCopyButtons}`);
      assert(chatAState.report?.degraded === false, `25d Cleared selected documents must not degrade Full Mode: ${JSON.stringify(chatAState.report)}`);
      assert(
        chatAState.report?.decisions?.length === 7 &&
        chatAState.report.decisions[0].engine === 'system-notice' &&
        chatAState.report.decisions.slice(1).every((d) => d.engine === 'doc'),
        `25f >4 container sliced decisions order or engines wrong: ${JSON.stringify(chatAState.report?.decisions)}`
      );

      // 25e: Multi-container chunked mount of 6 containers does NOT latch streamingActive.
      // Same-URL SPA switch Chat A -> Chat B: update payload BEFORE swapping DOM.
      const fetchesBeforeSwitch = spaFetchCount;
      activeChatPayload = {
        chatId: 'spa-b',
        reply: Array.from({ length: 6 }, (_, i) => ({
          id: `b-${i}`,
          reply: `Chat B 第 ${i + 1} 条新会话中文指纹内容甲乙丙丁戊己庚辛 $\\alpha_${i} + \\beta_${i}$ 结束。`,
          replyType: 'assistant'
        }))
      };
      await spaPage.evaluate(() => {
        document.getElementById('spa-main').innerHTML = '';
      });
      for (let chunk = 0; chunk < 3; chunk++) {
        await spaPage.evaluate((c) => {
          const main = document.getElementById('spa-main');
          for (let j = 0; j < 2; j++) {
            const idx = c * 2 + j;
            const el = document.createElement('section');
            el.className = 'markdown';
            el.id = `spa-b-${idx}`;
            el.innerHTML = `<p>Chat B 第 ${idx + 1} 条新会话中文指纹内容甲乙丙丁戊己庚辛 $\\alpha_${idx} + \\beta_${idx}$ 结束。</p>`;
            main.appendChild(el);
          }
        }, chunk);
      }
      const quietDuringMultiMount = await spaPage.evaluate(() => globalThis.ELMMathFixerRuntime.isMathQuiet());
      assert(quietDuringMultiMount, '25e multi-container mount must NOT latch streamingActive');
      await spaPage.waitForFunction(
        () => document.querySelectorAll('#spa-main .elm-math-full-doc').length === 6 && globalThis.ELMMathFixerRuntime.isScanSettled(),
        null,
        { timeout: 10000 }
      );
      const chatBState = await spaPage.evaluate(() => ({
        cacheKey: globalThis.ELMMathFixerRaw.getCacheKey(),
        report: globalThis.ELMMathFixerRuntime.getScanReport(),
        firstTex: document.querySelector('#spa-b-0 .elm-math-full-doc annotation[encoding="application/x-tex"]')?.textContent || ''
      }));
      assert(
        spaFetchCount > fetchesBeforeSwitch &&
        String(chatBState.cacheKey || '').includes('spa-b') &&
        chatBState.report?.degraded === false &&
        chatBState.firstTex.includes('\\alpha_0'),
        `25c same-URL SPA switch Chat A -> Chat B failed: fetch ${fetchesBeforeSwitch}->${spaFetchCount}, state=${JSON.stringify(chatBState)}`
      );

      // Switch to empty page (New Chat) clears RAW cache and lastScanReport.
      await spaPage.evaluate(() => {
        document.getElementById('spa-main').innerHTML = '<div class="empty-welcome">Welcome</div>';
      });
      await spaPage.waitForFunction(() => globalThis.ELMMathFixerRaw.getCacheKey() === null, null, { timeout: 5000 });
      const emptyState = await spaPage.evaluate(() => ({
        cacheKey: globalThis.ELMMathFixerRaw.getCacheKey(),
        report: globalThis.ELMMathFixerRuntime.getScanReport()
      }));
      assert(emptyState.cacheKey === null && emptyState.report === null,
        `25c empty chat switch must clear RAW cache and scan report: ${JSON.stringify(emptyState)}`);

      await spaPage.close();
    }

    // Case 26: Issue 1 — "Open full view" from Alt+click clears left sidebar even with
    // compact (<56px) header or when Prompts button is absent.
    {
      const compactHeaderHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
        body { margin: 0; font-family: system-ui, sans-serif; }
        header { display: flex; justify-content: flex-end; align-items: center; height: 54px; padding: 0 16px; border-bottom: 1px solid #ddd; }
        aside { position: fixed; top: 54px; left: 0; width: 240px; bottom: 0; border-right: 1px solid #ddd; background: #fff; }
        nav { display: flex; flex-direction: column; padding-top: 2px; }
        .nav-item { display: flex; align-items: center; height: 36px; padding: 0 20px; border: 0; background: transparent; text-align: left; }
        main { margin-left: 240px; padding: 24px; }
      </style></head><body>
        <header><button id="chat-icon">Chat</button></header>
        <aside><nav>
          <button class="nav-item" id="compact-prompts"><span>Prompts</span></button>
          <button class="nav-item" id="compact-model-guide"><span>Model Guide</span></button>
        </nav></aside>
        <main><div class="markdown"><p>Sidebar clearance check $\\alpha + \\beta$.</p></div></main>
      </body></html>`;
      const compactPage = await setupPage(browser, {
        viewport: { width: 1280, height: 800 },
        url: 'https://elm.edina.ac.uk/c/test-sidebar-compact',
        html: compactHeaderHtml,
        initScripts: [() => {
          localStorage.setItem('elmMathFixerEnabled', 'true');
          localStorage.removeItem('elmMathFixerSettings');
        }],
        json: { chatId: 'chat-sb-compact', reply: [] }
      });
      await compactPage.waitForFunction(
        () => document.querySelector('#elm-math-fixer-prompt-button.elm-mf-sidebar') !== null,
        null,
        { timeout: 5000 }
      );
      await compactPage.locator('#elm-math-fixer-toggle').click({ modifiers: ['Alt'] });
      await compactPage.waitForSelector('#elm-math-fixer-dev-panel:not([hidden])');
      await compactPage.click('#elm-math-fixer-dev-panel .elm-mf-dev-openfull');
      const compactBounds = await compactPage.evaluate(() => {
        const ws = document.querySelector('#elm-math-fixer-workspace');
        const btnTop = document.querySelector('#elm-math-fixer-prompt-button')?.getBoundingClientRect().top ?? 0;
        const activeTab = ws?.querySelector('.elm-mf-ws-tab.is-active')?.dataset.tab || '';
        return {
          btnTop,
          wsHidden: ws?.hidden === true,
          wsLeft: Number.parseInt(ws?.style.left || '0', 10),
          activeTab
        };
      });
      assert(
        compactBounds.btnTop > 32 &&
        compactBounds.btnTop < 70 &&
        !compactBounds.wsHidden &&
        compactBounds.activeTab === 'developer' &&
        compactBounds.wsLeft >= 220,
        `compact-header Open full view covered left sidebar: ${JSON.stringify(compactBounds)}`
      );
      await compactPage.close();

      const noPromptsSidebarHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
        body { margin: 0; font-family: system-ui, sans-serif; }
        header { display: flex; justify-content: flex-end; align-items: center; height: 54px; padding: 0 16px; border-bottom: 1px solid #ddd; }
        aside { position: fixed; top: 54px; left: 0; width: 240px; bottom: 0; border-right: 1px solid #ddd; background: #fff; }
        nav { display: flex; flex-direction: column; padding-top: 8px; }
        .nav-item { display: flex; align-items: center; height: 40px; padding: 0 20px; border: 0; background: transparent; text-align: left; }
        main { margin-left: 240px; padding: 24px; }
      </style></head><body>
        <header><button id="chat-icon">Chat</button></header>
        <aside><nav>
          <button class="nav-item" id="history-only"><span>History</span></button>
        </nav></aside>
        <main><div class="markdown"><p>Fallback sidebar check $\\gamma + \\delta$.</p></div></main>
      </body></html>`;
      const noPromptsPage = await setupPage(browser, {
        viewport: { width: 1280, height: 800 },
        url: 'https://elm.edina.ac.uk/c/test-sidebar-fallback',
        html: noPromptsSidebarHtml,
        initScripts: [() => {
          localStorage.setItem('elmMathFixerEnabled', 'true');
          localStorage.removeItem('elmMathFixerSettings');
        }],
        json: { chatId: 'chat-sb-fallback', reply: [] }
      });
      await noPromptsPage.waitForSelector('#elm-math-fixer-toggle');
      await noPromptsPage.locator('#elm-math-fixer-toggle').click({ modifiers: ['Alt'] });
      await noPromptsPage.waitForSelector('#elm-math-fixer-dev-panel:not([hidden])');
      await noPromptsPage.click('#elm-math-fixer-dev-panel .elm-mf-dev-openfull');
      const fallbackBounds = await noPromptsPage.evaluate(() => {
        const ws = document.querySelector('#elm-math-fixer-workspace');
        const activeTab = ws?.querySelector('.elm-mf-ws-tab.is-active')?.dataset.tab || '';
        return {
          hasSidebarBtn: Boolean(document.querySelector('#elm-math-fixer-prompt-button.elm-mf-sidebar')),
          wsHidden: ws?.hidden === true,
          wsLeft: Number.parseInt(ws?.style.left || '0', 10),
          activeTab
        };
      });
      assert(
        !fallbackBounds.hasSidebarBtn &&
        !fallbackBounds.wsHidden &&
        fallbackBounds.activeTab === 'developer' &&
        fallbackBounds.wsLeft >= 220,
        `fallback visible-sidebar Open full view covered left sidebar: ${JSON.stringify(fallbackBounds)}`
      );
      await noPromptsPage.close();
    }

    // Case 27: Issue 2 — Off | Lite | Raw | Auto modes, Mode bar selector, strict Lite & Raw behaviors,
    // streaming quiet gate in Raw mode, and Reset to defaults.
    {
      let modeFetchCount = 0;
      const modePairedRaw1 = '已配对甲乙丙丁戊己庚辛公式 $L_n(z_1)$ 渲染测试文本结尾。';
      const modePairedRaw3 = '流式甲乙丙丁戊己庚辛新增公式 $\\sigma_3 + \\tau_4$ 完成测试文本。';
      const modeHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
        body { margin: 0; font-family: system-ui, sans-serif; }
        header { display: flex; justify-content: flex-end; align-items: center; height: 56px; padding: 0 20px; border-bottom: 1px solid #ddd; }
        aside { position: fixed; top: 56px; left: 0; width: 240px; bottom: 0; border-right: 1px solid #ddd; background: #fff; }
        nav { display: flex; flex-direction: column; }
        .nav-item { display: flex; align-items: center; height: 48px; padding: 0 20px; border: 0; background: transparent; text-align: left; }
        main { margin-left: 240px; padding: 24px; }
      </style></head><body>
        <header><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></header>
        <aside><nav>
          <button class="nav-item" id="mode-prompts"><span>Prompts</span></button>
          <button class="nav-item" id="mode-model-guide"><span>Model Guide</span></button>
        </nav></aside>
        <main id="mode-main">
          <section class="markdown" id="mode-paired"><p>已配对甲乙丙丁戊己庚辛公式 $L<em>n(z</em>1)$ 渲染测试文本结尾。</p></section>
          <section class="markdown" id="mode-unpaired"><p>未配对回复包含修复公式 $x_1 + y_2$ 测试。</p></section>
        </main>
      </body></html>`;
      const modePage = await setupPage(
        browser,
        (route) => {
          modeFetchCount++;
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              chatId: 'chat-mode-27',
              reply: [
                { id: 'm1', prompt: modePairedRaw1, replyType: 'ai' },
                { id: 'm3', prompt: modePairedRaw3, replyType: 'ai' }
              ]
            })
          });
        },
        {
          viewport: { width: 1280, height: 800 },
          url: 'https://elm.edina.ac.uk/c/test-modes-27',
          html: modeHtml,
          initScripts: [() => {
            localStorage.setItem('elmMathFixerEnabled', 'true');
            localStorage.removeItem('elmMathFixerSettings');
          }]
        }
      );

      await modePage.waitForFunction(
        () =>
          document.querySelectorAll('#mode-paired .elm-math-full-doc').length === 1 &&
          document.querySelectorAll('#mode-unpaired .katex').length >= 1,
        null,
        { timeout: 6000 }
      );

      // Switch top-bar control to Mode bar via General tab
      await modePage.click('#elm-math-fixer-prompt-button');
      await modePage.click('#elm-math-fixer-workspace [data-setting="topBarControl"][data-value="bar"]');
      await modePage.click('#elm-math-fixer-workspace .elm-mf-ws-back');

      const barCheck = await modePage.evaluate(() => {
        const toggle = document.querySelector('#elm-math-fixer-toggle');
        const modes = Array.from(toggle?.querySelectorAll('.elm-mf-mode') || []).map((b) => ({
          mode: b.dataset.mode,
          label: b.textContent.trim(),
          checked: b.getAttribute('aria-checked')
        }));
        return {
          style: toggle?.dataset.controlStyle,
          role: toggle?.getAttribute('role'),
          modes
        };
      });
      assert(
        barCheck.style === 'bar' &&
        barCheck.role === 'radiogroup' &&
        JSON.stringify(barCheck.modes.map((m) => m.mode)) === JSON.stringify(['off', 'lite', 'raw', 'auto']) &&
        barCheck.modes.find((m) => m.mode === 'auto')?.checked === 'true',
        `Mode bar control did not render expected 4-way selector: ${JSON.stringify(barCheck)}`
      );

      // Alt+click a Mode bar pill opens diagnostics without changing mode
      await modePage.locator('#elm-math-fixer-toggle .elm-mf-mode[data-mode="lite"]').click({ modifiers: ['Alt'] });
      await modePage.waitForSelector('#elm-math-fixer-dev-panel:not([hidden])');
      assert(
        await modePage.evaluate(() => globalThis.ELMMathFixerUI.getFixerMode() === 'auto'),
        'Alt+click on Mode bar button must not change active mode'
      );
      await modePage.locator('#elm-math-fixer-toggle .elm-mf-mode[data-mode="lite"]').click({ modifiers: ['Alt'] });
      await modePage.waitForSelector('#elm-math-fixer-dev-panel', { state: 'hidden' });

      // Click Lite in Mode bar -> zero full-doc wrappers, Lite renders both, and zero raw fetches
      const fetchesBeforeLite = modeFetchCount;
      await modePage.click('#elm-math-fixer-toggle .elm-mf-mode[data-mode="lite"]');
      await modePage.waitForFunction(
        () =>
          globalThis.ELMMathFixerUI.getFixerMode() === 'lite' &&
          document.querySelectorAll('.elm-math-full-doc').length === 0 &&
          document.querySelectorAll('#mode-paired .katex').length >= 1 &&
          document.querySelectorAll('#mode-unpaired .katex').length >= 1,
        null,
        { timeout: 5000 }
      );
      await modePage.evaluate(() => {
        const extra = document.createElement('p');
        extra.id = 'lite-extra';
        extra.textContent = 'Lite extra $\\mu_1 + \\nu_2$.';
        document.querySelector('#mode-unpaired').appendChild(extra);
      });
      await modePage.waitForFunction(
        () => document.querySelectorAll('#lite-extra .katex').length >= 1,
        null,
        { timeout: 5000 }
      );
      assert(
        modeFetchCount === fetchesBeforeLite,
        `Lite mode must make zero raw fetches, jumped ${fetchesBeforeLite} -> ${modeFetchCount}`
      );
      await modePage.evaluate(() => document.querySelector('#lite-extra')?.remove());

      // Click Raw in Mode bar -> paired keeps full-doc, unpaired stays untouched (no Lite fallback)
      await modePage.click('#elm-math-fixer-toggle .elm-mf-mode[data-mode="raw"]');
      await modePage.waitForFunction(
        () =>
          globalThis.ELMMathFixerUI.getFixerMode() === 'raw' &&
          document.querySelectorAll('#mode-paired .elm-math-full-doc').length === 1 &&
          document.querySelectorAll('#mode-unpaired .elm-math-full-doc').length === 0 &&
          document.querySelectorAll('#mode-unpaired .katex').length === 0,
        null,
        { timeout: 5000 }
      );

      // In strict Raw mode, active streaming waits for quiet without Lite preview before full-doc render
      await modePage.evaluate(() => {
        const main = document.querySelector('#mode-main');
        const c3 = document.createElement('section');
        c3.className = 'markdown';
        c3.id = 'mode-streaming';
        c3.innerHTML = '<p id="ms-p">流式甲乙丙丁戊己庚辛</p>';
        main.appendChild(c3);
        const p = c3.querySelector('#ms-p');
        p.appendChild(document.createTextNode(' 新增'));
        p.appendChild(document.createTextNode('公式 '));
        p.appendChild(document.createTextNode('$\\sigma_3 '));
        p.appendChild(document.createTextNode('+ \\tau_4$ '));
        p.appendChild(document.createTextNode('完成测试文本。'));
      });
      await modePage.evaluate(() => globalThis.ELMMathFixerRuntime.scan([document.querySelector('#mode-streaming')], false));
      const streamingRawState = await modePage.evaluate(() => ({
        quiet: globalThis.ELMMathFixerRuntime.isMathQuiet(),
        katexBeforeQuiet: document.querySelectorAll('#mode-streaming .katex').length,
        rescuedBeforeQuiet: document.querySelectorAll('#mode-streaming .elm-math-fixer').length
      }));
      assert(
        !streamingRawState.quiet && streamingRawState.katexBeforeQuiet === 0 && streamingRawState.rescuedBeforeQuiet === 0,
        `Strict Raw mode must not run Lite preview during streaming: ${JSON.stringify(streamingRawState)}`
      );
      await modePage.waitForFunction(
        () => document.querySelectorAll('#mode-streaming .elm-math-full-doc').length === 1,
        null,
        { timeout: 5000 }
      );
      await modePage.evaluate(() => document.querySelector('#mode-streaming')?.remove());

      // Click Off -> restores original DOM
      await modePage.click('#elm-math-fixer-toggle .elm-mf-mode[data-mode="off"]');
      await modePage.waitForFunction(
        () =>
          globalThis.ELMMathFixerUI.getFixerMode() === 'off' &&
          document.querySelectorAll('#mode-main .elm-math-full-doc, #mode-main .katex').length === 0,
        null,
        { timeout: 5000 }
      );

      // Click Auto -> paired full-doc + unpaired Lite fallback
      await modePage.click('#elm-math-fixer-toggle .elm-mf-mode[data-mode="auto"]');
      await modePage.waitForFunction(
        () =>
          globalThis.ELMMathFixerUI.getFixerMode() === 'auto' &&
          document.querySelectorAll('#mode-paired .elm-math-full-doc').length === 1 &&
          document.querySelectorAll('#mode-unpaired .katex').length >= 1,
        null,
        { timeout: 5000 }
      );

      // Reset to defaults restores Auto + Switch
      await modePage.click('#elm-math-fixer-toggle .elm-mf-mode[data-mode="lite"]');
      await modePage.waitForFunction(() => globalThis.ELMMathFixerUI.getFixerMode() === 'lite', null, { timeout: 5000 });
      await modePage.click('#elm-math-fixer-prompt-button');
      await modePage.click('#elm-math-fixer-workspace [data-tab="general"]');
      await modePage.click('#elm-math-fixer-workspace .elm-mf-ws-footer .elm-mf-btn-secondary');
      await modePage.waitForFunction(
        () =>
          globalThis.ELMMathFixerSettings.getSettings().repairMode === 'auto' &&
          globalThis.ELMMathFixerSettings.getSettings().topBarControl === 'switch' &&
          document.querySelector('#elm-math-fixer-toggle')?.getAttribute('role') === 'switch' &&
          document.querySelectorAll('#mode-paired .elm-math-full-doc').length === 1,
        null,
        { timeout: 5000 }
      );

      await modePage.close();
    }

    // Case 28: Pre-CWS polish regressions — narrow Mode bar collapse + focusable power button,
    // double-click same mode during toggle, Lite -> Auto new message cache refresh,
    // Off/Lite Developer diagnostics & 0-job Lite guard, detached splitNode rollback,
    // and multi-candidate restoreLocalMathChain arity fix.
    {
      let regFetchCount = 0;
      const rawA = '首条消息甲乙丙丁戊己庚辛公式 $x_1 + y_2$ 结尾。';
      const rawB = '新增流式甲乙丙丁戊己庚辛公式 $u_3 + v_4$ 结尾。';
      let serveNewReply = false;
      const regHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
        body { margin: 0; font-family: system-ui, sans-serif; }
        header { display: flex; justify-content: flex-end; align-items: center; height: 56px; padding: 0 20px; font-size: 16px; border-bottom: 1px solid #ddd; }
        header button { font-size: 16px; }
        main { padding: 24px; }
      </style></head><body>
        <header><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></header>
        <main id="reg-main">
          <section class="markdown" id="reg-a"><p>首条消息甲乙丙丁戊己庚辛公式 $x_1 + y_2$ 结尾。</p></section>
        </main>
      </body></html>`;
      const regPage = await setupPage(
        browser,
        (route) => {
          regFetchCount++;
          const replies = [{ id: 'reg1', prompt: rawA, replyType: 'ai' }];
          if (serveNewReply) replies.push({ id: 'reg2', prompt: rawB, replyType: 'ai' });
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ chatId: 'chat-reg-28', reply: replies })
          });
        },
        {
          viewport: { width: 1280, height: 800 },
          url: 'https://elm.edina.ac.uk/c/test-reg-28',
          html: regHtml,
          initScripts: [() => {
            localStorage.setItem('elmMathFixerEnabled', 'true');
            localStorage.setItem('elmMathFixerSettings', JSON.stringify({ repairMode: 'auto', topBarControl: 'bar' }));
          }]
        }
      );

      await regPage.waitForFunction(
        () => document.querySelectorAll('#reg-a .elm-math-full-doc').length === 1,
        null,
        { timeout: 6000 }
      );

      // 28a: Mode bar label stays compact 13px (not clobbered by 16px anchor font) & collapses cleanly <=1120px
      const wideFontCheck = await regPage.evaluate(() => {
        const lbl = document.querySelector('#elm-math-fixer-toggle .elm-mf-mode-label');
        return lbl ? getComputedStyle(lbl).fontSize : null;
      });
      assert(wideFontCheck === '13px', `Mode bar label fontSize was clobbered: ${wideFontCheck}`);

      await regPage.setViewportSize({ width: 980, height: 700 });
      await regPage.waitForTimeout(150);
      const narrowBarCheck = await regPage.evaluate(() => {
        const toggle = document.querySelector('#elm-math-fixer-toggle');
        const modeBtn = toggle?.querySelector('.elm-mf-mode');
        const powerBtn = toggle?.querySelector('.elm-mf-power-icon');
        const toggleRect = toggle?.getBoundingClientRect();
        return {
          width: toggleRect ? Math.round(toggleRect.width) : 0,
          height: toggleRect ? Math.round(toggleRect.height) : 0,
          modeDisplay: modeBtn ? getComputedStyle(modeBtn).display : null,
          powerTag: powerBtn?.tagName,
          powerDisplay: powerBtn ? getComputedStyle(powerBtn).display : null,
          powerAriaChecked: powerBtn?.getAttribute('aria-checked')
        };
      });
      assert(
        narrowBarCheck.width === 42 &&
        narrowBarCheck.height === 42 &&
        narrowBarCheck.modeDisplay === 'none' &&
        narrowBarCheck.powerTag === 'BUTTON' &&
        (narrowBarCheck.powerDisplay === 'flex' || narrowBarCheck.powerDisplay === 'inline-flex') &&
        narrowBarCheck.powerAriaChecked === 'true',
        `Narrow viewport Mode bar collapse failed: ${JSON.stringify(narrowBarCheck)}`
      );

      // Clicking narrow Mode bar power button toggles Off cleanly without double-toggling
      await regPage.click('#elm-math-fixer-toggle .elm-mf-power-icon');
      await regPage.waitForFunction(() => globalThis.ELMMathFixerUI.getFixerMode() === 'off', null, { timeout: 5000 });
      await regPage.setViewportSize({ width: 1280, height: 800 });
      await regPage.waitForTimeout(150);

      // 28b: Developer diagnostics when Off must show Off & empty breakdown (never stale aligned pairing)
      await regPage.locator('#elm-math-fixer-toggle .elm-mf-mode[data-mode="auto"]').click({ modifiers: ['Alt'] });
      await regPage.waitForSelector('#elm-math-fixer-dev-panel:not([hidden])');
      const offDiagText = await regPage.locator('#elm-math-fixer-dev-panel .elm-mf-devbody').innerText();
      assert(
        offDiagText.includes('Raw pairing is paused while Fixer is Off') &&
        offDiagText.includes('0 messages') &&
        !offDiagText.includes('Aligned'),
        `Off diagnostics leaked stale pairing data: ${offDiagText}`
      );
      await regPage.locator('#elm-math-fixer-toggle .elm-mf-mode[data-mode="auto"]').click({ modifiers: ['Alt'] });
      await regPage.waitForSelector('#elm-math-fixer-dev-panel', { state: 'hidden' });

      // 28c: Clicking Off -> Auto then immediately double-clicking Auto must NOT abort repair
      await regPage.evaluate(() => {
        document.querySelector('#elm-math-fixer-toggle .elm-mf-mode[data-mode="auto"]').click();
        document.querySelector('#elm-math-fixer-toggle .elm-mf-mode[data-mode="auto"]').click();
      });
      await regPage.waitForFunction(
        () => document.querySelectorAll('#reg-a .elm-math-full-doc').length === 1,
        null,
        { timeout: 5000 }
      );

      // 28d: Lite mode 0-job mutation preserves breakdown + Lite diagnostics skip pairing
      await regPage.click('#elm-math-fixer-toggle .elm-mf-mode[data-mode="lite"]');
      await regPage.waitForFunction(
        () =>
          globalThis.ELMMathFixerUI.getFixerMode() === 'lite' &&
          document.querySelectorAll('#reg-a .elm-math-full-doc').length === 0 &&
          document.querySelectorAll('#reg-a .katex').length >= 1,
        null,
        { timeout: 5000 }
      );
      await regPage.evaluate(() => {
        globalThis.ELMMathFixerRuntime.scan([], false);
      });
      await regPage.locator('#elm-math-fixer-toggle .elm-mf-mode[data-mode="lite"]').click({ modifiers: ['Alt'] });
      await regPage.waitForSelector('#elm-math-fixer-dev-panel:not([hidden])');
      const liteDiag = await regPage.evaluate(() => {
        const panel = document.querySelector('#elm-math-fixer-dev-panel .elm-mf-devbody');
        const pill = panel?.querySelector('.elm-mf-dev-col-engine .elm-mf-dev-pill')?.textContent || '';
        const text = panel?.innerText || '';
        return { pill, text };
      });
      assert(
        liteDiag.text.includes('Lite mode') &&
        liteDiag.text.includes('Not used') &&
        liteDiag.text.includes('1 messages') &&
        liteDiag.pill === 'Lite',
        `Lite diagnostics failed after 0-job scan: ${JSON.stringify(liteDiag)}`
      );
      await regPage.locator('#elm-math-fixer-toggle .elm-mf-mode[data-mode="lite"]').click({ modifiers: ['Alt'] });
      await regPage.waitForSelector('#elm-math-fixer-dev-panel', { state: 'hidden' });

      // 28e: New reply arrives while in Lite -> switching Lite -> Auto forces fresh raw fetch and upgrades it
      serveNewReply = true;
      const fetchesBeforeNewLiteReply = regFetchCount;
      await regPage.evaluate(() => {
        const main = document.querySelector('#reg-main');
        const b = document.createElement('section');
        b.className = 'markdown';
        b.id = 'reg-b';
        b.innerHTML = '<p>新增流式甲乙丙丁戊己庚辛公式 $u_3 + v_4$ 结尾。</p>';
        main.appendChild(b);
      });
      await regPage.waitForFunction(() => document.querySelectorAll('#reg-b .katex').length >= 1, null, { timeout: 5000 });
      assert(regFetchCount === fetchesBeforeNewLiteReply, 'Lite mode fetched raw unexpectedly on new message');
      await regPage.click('#elm-math-fixer-toggle .elm-mf-mode[data-mode="auto"]');
      await regPage.waitForFunction(
        () => document.querySelectorAll('#reg-b .elm-math-full-doc').length === 1,
        null,
        { timeout: 6000 }
      );
      assert(regFetchCount > fetchesBeforeNewLiteReply, 'Lite -> Auto must re-fetch stale raw cache when messages arrived in Lite');

      // 28f: renderContainerDoc with precomputed detached Text splitNode falls back safely without emptying DOM
      const splitSafetyCheck = await regPage.evaluate(() => {
        const box = document.createElement('section');
        box.className = 'markdown';
        const lead = document.createElement('p');
        lead.textContent = '保留原文甲乙丙丁戊己庚辛 $a_1 + b_2$ 结束。';
        const splitText = document.createTextNode('尾部分割文本');
        box.append(lead, splitText);
        document.body.appendChild(box);
        splitText.remove();
        const status = globalThis.ELMMathFixerFullDoc.renderContainerDoc(
          box,
          lead.textContent,
          'k28f',
          { mode: 'trailing', splitNode: splitText, hasForeign: true }
        );
        const res = { status, childCount: box.childNodes.length, text: box.textContent };
        box.remove();
        return res;
      });
      assert(
        splitSafetyCheck.status === 'fallback' &&
        splitSafetyCheck.childCount > 0 &&
        splitSafetyCheck.text.includes('保留原文'),
        `Detached splitNode wiped container DOM: ${JSON.stringify(splitSafetyCheck)}`
      );

      // 28g: restoreContainerRescuedMath clears .elm-math-rescued-container on restored container
      // while preserving a shared ancestor still hosting another container's rescued block,
      // and clears the shared ancestor once both containers are restored.
      const ancestorCleanupCheck = await regPage.evaluate(() => {
        const wrapper = document.createElement('div');
        wrapper.className = 'elm-math-rescued-container';
        const c1 = document.createElement('section');
        c1.className = 'markdown elm-math-rescued-container';
        const b1 = document.createElement('div');
        b1.className = 'elm-math-rescued-block';
        c1.appendChild(b1);
        const c2 = document.createElement('section');
        c2.className = 'markdown elm-math-rescued-container';
        const b2 = document.createElement('div');
        b2.className = 'elm-math-rescued-block';
        c2.appendChild(b2);
        wrapper.append(c1, c2);
        document.body.appendChild(wrapper);

        globalThis.ELMMathFixerRepair.restoreContainerRescuedMath(c1);
        const afterC1 = {
          c1Has: c1.classList.contains('elm-math-rescued-container'),
          wrapperStillHas: wrapper.classList.contains('elm-math-rescued-container'),
          c2Has: c2.classList.contains('elm-math-rescued-container')
        };
        globalThis.ELMMathFixerRepair.restoreContainerRescuedMath(c2);
        const afterC2 = {
          c2Has: c2.classList.contains('elm-math-rescued-container'),
          wrapperHas: wrapper.classList.contains('elm-math-rescued-container')
        };
        wrapper.remove();
        return { afterC1, afterC2 };
      });
      assert(
        !ancestorCleanupCheck.afterC1.c1Has &&
        ancestorCleanupCheck.afterC1.wrapperStillHas &&
        ancestorCleanupCheck.afterC1.c2Has &&
        !ancestorCleanupCheck.afterC2.c2Has &&
        !ancestorCleanupCheck.afterC2.wrapperHas,
        `Ancestor .elm-math-rescued-container cleanup check failed: ${JSON.stringify(ancestorCleanupCheck)}`
      );

      // 28h: Untitled PDF search citations `[](https://arxiv.org/pdf/2305.09462)` in raw Markdown
      // rebuild as <a> and hydrate ELM's trailing external-link SVG icon rather than rendering literal `[](url)`.
      const emptyLinkCheck = await regPage.evaluate(() => {
        const box = document.createElement('section');
        box.className = 'markdown';
        const pLead = document.createElement('p');
        pLead.textContent = '这是一段足够长用于通过完整重建锚点校验的正文内容甲乙丙丁 $E = mc^2$ 结束。';
        const pHead = document.createElement('p');
        pHead.textContent = 'Search results used for answer:';
        const ul = document.createElement('ul');
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.setAttribute('href', 'https://arxiv.org/pdf/2305.09462');
        a.className = 'ext-link';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'ext-icon');
        a.appendChild(svg);
        li.appendChild(a);
        ul.appendChild(li);
        box.append(pLead, pHead, ul);
        document.body.appendChild(box);
        const rawPdf = `${pLead.textContent}\n\nSearch results used for answer:\n\n- [](https://arxiv.org/pdf/2305.09462)`;
        const status = globalThis.ELMMathFixerFullDoc.renderContainerDoc(box, rawPdf, 'k28h');
        const rebuiltLink = box.querySelector('.elm-math-full-doc a[href="https://arxiv.org/pdf/2305.09462"]');
        const res = {
          status,
          hasLink: Boolean(rebuiltLink),
          hasIcon: Boolean(rebuiltLink?.querySelector('svg.ext-icon')),
          hasExtClass: Boolean(rebuiltLink?.classList?.contains('ext-link')),
          text: box.querySelector('.elm-math-full-doc')?.textContent || ''
        };
        box.remove();
        return res;
      });
      assert(
        emptyLinkCheck.status === 'rendered' &&
        emptyLinkCheck.hasLink &&
        emptyLinkCheck.hasIcon &&
        emptyLinkCheck.hasExtClass &&
        !emptyLinkCheck.text.includes(']('),
        `Empty-label PDF citation failed full-doc rebuild/hydration: ${JSON.stringify(emptyLinkCheck)}`
      );

      await regPage.close();

      // 29: Performance guardrails:
      // (a) Slow cold fetch (>200ms) viewport-scopes coldFastTimer (ignoring 0x0 display:none
      //     containers so visible containers are not starved, and skipping far off-screen ones);
      // (b) Once fetch resolves, ALL containers upgrade cleanly and perf/scan record wallMs + lastJobs;
      // (c) On slow fetch failure (HTTP 500), ALL containers including off-screen still fall back to Lite.
      {
        const replies29 = [
          ...Array.from({ length: 6 }, (_, i) => ({
            id: `hid-${i}`,
            reply: `隐藏容器第 ${i + 1} 条中文正文甲乙丙丁戊己庚辛 $h_${i} + 1$ 结束。`,
            replyType: 'assistant'
          })),
          ...Array.from({ length: 2 }, (_, i) => ({
            id: `vis-${i}`,
            reply: `视口可见第 ${i + 1} 条中文正文甲乙丙丁戊己庚辛 $v_${i} + 2$ 结束。`,
            replyType: 'assistant'
          })),
          ...Array.from({ length: 4 }, (_, i) => ({
            id: `far-${i}`,
            reply: `屏外很远第 ${i + 1} 条中文正文甲乙丙丁戊己庚辛 $f_${i} + 3$ 结束。`,
            replyType: 'assistant'
          }))
        ];
        let releaseFetch = null;
        const slowPage = await setupPage(browser, (route) => new Promise((resolve) => {
          releaseFetch = () => resolve(route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ chatId: 'perf-29-ok', reply: replies29 })
          }));
        }), {
          url: 'https://elm.edina.ac.uk/elm',
          html: `<!doctype html><html><head><meta charset="utf-8"><style>
            .hidden-box { display: none; }
            .far-spacer { height: 3200px; }
          </style></head><body>
            <header><div class="right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
            <main>
              ${Array.from({ length: 6 }, (_, i) =>
                `<div class="hidden-box"><section class="markdown" id="p29-hid-${i}"><p>隐藏容器第 ${i + 1} 条中文正文甲乙丙丁戊己庚辛 $h_${i} + 1$ 结束。</p></section></div>`
              ).join('')}
              ${Array.from({ length: 2 }, (_, i) =>
                `<section class="markdown" id="p29-vis-${i}"><p>视口可见第 ${i + 1} 条中文正文甲乙丙丁戊己庚辛 $v_${i} + 2$ 结束。</p></section>`
              ).join('')}
              <div class="far-spacer"></div>
              ${Array.from({ length: 4 }, (_, i) =>
                `<section class="markdown" id="p29-far-${i}"><p>屏外很远第 ${i + 1} 条中文正文甲乙丙丁戊己庚辛 $f_${i} + 3$ 结束。</p></section>`
              ).join('')}
            </main>
          </body></html>`
        });
        await slowPage.waitForFunction(
          () => Boolean(document.querySelector('#p29-vis-0 .katex')) && Boolean(document.querySelector('#p29-vis-1 .katex')),
          null,
          { timeout: 4000 }
        );
        const midState = await slowPage.evaluate(() => ({
          hiddenKatex: Array.from(document.querySelectorAll('[id^="p29-hid-"] .katex')).length,
          visibleKatex: Array.from(document.querySelectorAll('[id^="p29-vis-"] .katex')).length,
          farKatex: Array.from(document.querySelectorAll('[id^="p29-far-"] .katex')).length
        }));
        assert(
          midState.visibleKatex === 2 && midState.hiddenKatex === 0 && midState.farKatex === 0,
          `29a coldFastTimer must repair only visible containers (not 0x0 hidden or far off-screen): ${JSON.stringify(midState)}`
        );
        assert(typeof releaseFetch === 'function', '29a fetch interceptor did not capture request');
        releaseFetch();
        await slowPage.waitForFunction(
          () => document.querySelectorAll('.elm-math-full-doc').length === 12 && globalThis.ELMMathFixerRuntime.isScanSettled(),
          null,
          { timeout: 10000 }
        );
        const finalState = await slowPage.evaluate(() => ({
          fullDocs: document.querySelectorAll('.elm-math-full-doc').length,
          perf: globalThis.ELMMathFixerRuntime.getPerfStats(),
          scan: globalThis.ELMMathFixerRuntime.getScanReport()
        }));
        assert(
          finalState.fullDocs === 12 &&
          typeof finalState.perf?.lastWallMs === 'number' &&
          finalState.perf.lastWallMs >= finalState.perf.lastRenderMs &&
          finalState.perf.lastJobs === 12 &&
          typeof finalState.scan?.wallMs === 'number',
          `29b post-fetch full upgrade & wallMs/lastJobs telemetry failed: ${JSON.stringify(finalState)}`
        );
        await slowPage.close();

        // 29c: Slow fetch failure still falls back to Lite for ALL containers including far off-screen ones.
        let failFetch = null;
        const failPage = await setupPage(browser, (route) => new Promise((resolve) => {
          failFetch = () => resolve(route.fulfill({ status: 500, body: 'server error' }));
        }), {
          url: 'https://elm.edina.ac.uk/elm',
          html: `<!doctype html><html><head><meta charset="utf-8"><style>
            .far-spacer { height: 3200px; }
          </style></head><body>
            <header><div class="right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
            <main>
              <section class="markdown" id="p29f-vis"><p>视口可见内容甲乙丙丁 $v_0 + 1$ 结束。</p></section>
              <div class="far-spacer"></div>
              <section class="markdown" id="p29f-far"><p>屏外内容甲乙丙丁 $f_0 + 2$ 结束。</p></section>
            </main>
          </body></html>`
        });
        await failPage.waitForFunction(
          () => Boolean(document.querySelector('#p29f-vis .katex')),
          null,
          { timeout: 4000 }
        );
        assert(typeof failFetch === 'function', '29c fetch interceptor did not capture request');
        failFetch();
        await failPage.waitForFunction(
          () => Boolean(document.querySelector('#p29f-far .katex')) && globalThis.ELMMathFixerRuntime.isScanSettled(),
          null,
          { timeout: 6000 }
        );
        const failState = await failPage.evaluate(() => ({
          visKatex: Boolean(document.querySelector('#p29f-vis .katex')),
          farKatex: Boolean(document.querySelector('#p29f-far .katex')),
          scan: globalThis.ELMMathFixerRuntime.getScanReport()
        }));
        assert(
          failState.visKatex && failState.farKatex && failState.scan?.degraded === true,
          `29c failed slow fetch must still run full-page Lite fallback: ${JSON.stringify(failState)}`
        );
        await failPage.close();
      }
    }

    console.log('Full-mode tests passed: raw-anchored rebuild, shells kept, off restores, miss degrades, native safe, doc rebuild, workspace & macros.');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
