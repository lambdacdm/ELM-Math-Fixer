// P2: bold detector collects suspects without rendering.
// Standalone: node tests/bold-detect.test.js (playwright-core + Chrome needed,
// same harness requirements as tests/browser.test.js).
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

(async () => {
  const executablePath = findChrome();
  if (!executablePath) throw new Error('Chrome was not found. Set CHROME_PATH to run browser tests.');

  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
      <main>
        <section class="markdown" id="bold-fixture">
          <p id="bold-underscore-math">$L<em>n(z</em>1)$ plus text</p>
          <p id="bold-underscore-prose">The price is $5 and <em>fine</em> today</p>
          <p id="bold-clean">Just plain prose without math</p>
        </section>
      </main>
    </body></html>`);
    await loadContentScripts(page);
    // Let the runtime's initial scan settle (it runs on load).
    await page.waitForTimeout(600);

    const result = await page.evaluate(() => {
      const repair = globalThis.ELMMathFixerRepair;
      const container = document.querySelector('#bold-fixture');
      const suspects = repair.detectBoldSuspects(container);
      const byId = {};
      suspects.forEach(({ el, kinds }) => {
        if (el.id) byId[el.id] = kinds;
      });
      return {
        byId,
        proseRescued: document.querySelectorAll('#bold-underscore-prose .elm-math-rescued-text').length,
        proseBlocks: document.querySelectorAll('#bold-fixture > .elm-math-rescued-block').length,
        hasApi: typeof repair.detectBoldSuspects === 'function'
      };
    });

    assert(result.hasApi, 'detectBoldSuspects is not exposed');
    assert(
      (result.byId['bold-underscore-prose'] || []).includes('missing-underscore'),
      `prose emphasis near $ was not boldly suspected: ${JSON.stringify(result.byId)}`
    );
    assert(
      !('bold-clean' in result.byId),
      `clean prose must not be suspected: ${JSON.stringify(result.byId)}`
    );
    assert(
      result.proseRescued === 0,
      'P2 must not render: prose suspect gained rescued output'
    );
    console.log(`Bold-detect tests passed: ${JSON.stringify(result.byId)}`);
    await page.close();
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
