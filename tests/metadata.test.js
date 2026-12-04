const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const packageJson = JSON.parse(read('package.json'));
const katexVersion = require(path.join(root, 'katex', 'katex.min.js')).version;
const katexCss = read('katex/katex.min.css');
const readme = read('README.md');
const storeNotes = read('STORE_SUBMISSION.md');
const releaseNotes = read('RELEASE_NOTES.md');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(packageJson.version === manifest.version, 'package.json version does not match manifest.json');
assert(readme.includes(`Extension version: ${manifest.version}.`), 'English README version is stale');
assert(readme.includes(`插件版本：${manifest.version}。`), 'Chinese README version is stale');
assert(readme.includes(`Bundled KaTeX version: [${katexVersion}]`), 'English README KaTeX version is stale');
assert(readme.includes(`内置 KaTeX 版本：[${katexVersion}]`), 'Chinese README KaTeX version is stale');
assert(releaseNotes.includes(`# ELM Math Fixer v${manifest.version}`), 'RELEASE_NOTES title version is stale');
assert(releaseNotes.includes(`ELM-Math-Fixer-v${manifest.version}.zip`), 'RELEASE_NOTES zip reference is stale');

for (const relativePath of manifest.content_scripts.flatMap((entry) => [...entry.js, ...entry.css])) {
  assert(fs.existsSync(path.join(root, relativePath)), `manifest references missing file: ${relativePath}`);
}

for (const iconPath of Object.values(manifest.icons || {})) {
  assert(fs.existsSync(path.join(root, iconPath)), `manifest references missing icon: ${iconPath}`);
}

for (const jsPath of manifest.content_scripts.flatMap((entry) => entry.js).filter((p) => !p.startsWith('katex/'))) {
  assert(!read(jsPath).includes('.__parse'), `${jsPath} relies on the private KaTeX __parse API`);
}

const fontFaceBlocks = katexCss.match(/@font-face\s*\{[^}]+\}/g) || [];
assert(fontFaceBlocks.length >= 20, `expected >= 20 @font-face rules in katex.min.css, got ${fontFaceBlocks.length}`);
const referencedWoff2 = new Set();
for (const block of fontFaceBlocks) {
  const firstUrl = block.match(/url\(([^)]+)\)/)?.[1]?.replace(/['"]/g, '');
  assert(firstUrl && /\.woff2(?:[?#].*)?$/i.test(firstUrl), `expected woff2 first in @font-face src: ${block}`);
  const cleanRel = path.join('katex', firstUrl.split(/[?#]/)[0]);
  assert(fs.existsSync(path.join(root, cleanRel)), `katex.min.css references missing font: ${cleanRel}`);
  referencedWoff2.add(path.basename(cleanRel));
}
assert(referencedWoff2.size >= 20, `expected >= 20 distinct woff2 files referenced, got ${referencedWoff2.size}`);

assert(!storeNotes.includes('Keep the ELM prompt from `README.md` enabled'), 'store notes require an optional prompt');
assert(!storeNotes.includes('ELM-Math-Fixer-v1.0.zip'), 'store notes contain a fixed stale ZIP version');

console.log(`Metadata tests passed for version ${manifest.version}.`);
