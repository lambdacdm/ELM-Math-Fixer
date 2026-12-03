// P3: ambiguous repairs defer to the raw ground truth; without raw the
// legacy pipeline behaves exactly as before (repairs never shrink).
// Standalone: node tests/raw-repair.test.js (same harness as browser.test.js).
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
<main>
  <section class="markdown" id="raw-fixture">
    <p>中文指纹测试甲乙丙丁散文前缀内容</p>
    <p id="raw-hit">公式 $L<em>n(z</em>1)$ 中文指纹测试甲乙丙丁结束</p>
    <p id="raw-prose">价格是 $5 中文指纹测试甲乙丙丁很好</p>
    <p id="raw-link">见公式 $E<em>mc</em>$ 详见 <a id="raw-link-a" href="#ref">[1]</a> 中文指纹测试甲乙丙丁链接</p>
    <p id="raw-btn">按钮 $Q<em>w</em> 中文指纹 <button id="raw-btn-b" type="button">按我</button> 结束</p>
  </section>
</main>
</body></html>`;

const RAW_MD = [
  '中文指纹测试甲乙丙丁散文前缀内容',
  '',
  '公式 $L_n(z_1)$ 中文指纹测试甲乙丙丁结束',
  '',
  '价格是 $5 中文指纹测试甲乙丙丁很好',
  '',
  '见公式 $E_mc$ 详见 [[1]](#ref) 中文指纹测试甲乙丙丁链接',
  '',
  '按钮中文指纹结束'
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
    // Case 1: raw available — ambiguous underscores follow the raw, stamped.
    const hitPage = await setupPage(browser, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        chatId: 'chat-1',
        reply: [{ reply: RAW_MD, id: 'r1', replyType: 'assistant', modelId: 'm', timestamp: 1 }]
      })
    }));
    await hitPage.waitForFunction(
      () => Boolean(document.querySelector('#raw-hit > .elm-math-rescued-wrapper[data-raw-gen="chat-1:1:r1"]')),
      null,
      { timeout: 10000 }
    );
    const hit = await hitPage.evaluate(() => {
      const tex = Array.from(document.querySelectorAll(
        '#raw-hit annotation[encoding="application/x-tex"]'
      )).map((node) => node.textContent || '').join('|');
      const linkTex = Array.from(document.querySelectorAll(
        '#raw-link annotation[encoding="application/x-tex"]'
      )).map((node) => node.textContent || '').join('|');
      return {
        tex,
        linkTex,
        linkStamped: Boolean(document.querySelector('#raw-link > .elm-math-rescued-wrapper[data-raw-gen="chat-1:1:r1"]')),
        hostTag: document.querySelector('#raw-hit')?.tagName,
        linkHref: document.querySelector('#raw-link-a')?.getAttribute('href'),
        linkText: document.querySelector('#raw-link-a')?.textContent,
        btnText: document.querySelector('#raw-btn-b')?.textContent,
        btnRescued: document.querySelectorAll('#raw-btn .elm-math-rescued-text, #raw-btn .elm-math-rescued-wrapper').length,
        proseRescued: document.querySelectorAll('#raw-prose .elm-math-rescued-text').length,
        proseBlocks: document.querySelectorAll('#raw-fixture > .elm-math-rescued-block').length
      };
    });
    assert(hit.tex.includes('L_n(z_1)'), `raw-anchored repair missing underscores: ${hit.tex}`);
    assert(hit.hostTag === 'P', `host element tag changed: ${hit.hostTag}`);
    assert(hit.proseRescued === 0 && hit.proseBlocks === 0, 'bold suspect prose must stay untouched');
    assert(hit.linkTex.includes('E_mc'), `link-shell repair missing underscores: ${hit.linkTex}`);
    assert(hit.linkStamped, 'link-shell repair was not raw-anchored');
    assert(hit.linkHref === '#ref' && hit.linkText === '[1]', `link shell broken: href=${hit.linkHref} text=${hit.linkText}`);
    assert(hit.btnText === '按我' && hit.btnRescued === 0, 'button internals must stay untouched');
    await hitPage.close();

    // Case 2: raw unavailable (HTTP 500) — legacy behavior, no stamps, no loss.
    const missPage = await setupPage(browser, (route) => route.fulfill({ status: 500, body: 'err' }));
    await missPage.waitForFunction(
      () => document.querySelectorAll('#raw-hit .katex').length > 0,
      null,
      { timeout: 10000 }
    );
    const miss = await missPage.evaluate(() => ({
      stamps: document.querySelectorAll('[data-raw-gen]').length,
      katex: document.querySelectorAll('#raw-hit .katex').length,
      hostTag: document.querySelector('#raw-hit')?.tagName,
      linkHref: document.querySelector('#raw-link-a')?.getAttribute('href'),
      btnText: document.querySelector('#raw-btn-b')?.textContent
    }));
    assert(miss.stamps === 0, 'no raw must mean no raw stamps');
    assert(miss.katex > 0, 'legacy fallback lost a repair it used to make');
    assert(miss.hostTag === 'P', `legacy host element tag changed: ${miss.hostTag}`);
    assert(miss.linkHref === '#ref', 'legacy path broke the link shell');
    assert(miss.btnText === '按我', 'legacy path touched the button');
    await missPage.close();

    console.log('Raw-repair tests passed: raw-hit stamped, raw-miss legacy-intact.');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
