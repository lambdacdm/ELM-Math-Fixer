const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const packageJson = JSON.parse(read('package.json'));
const packageLock = JSON.parse(read('package-lock.json'));
const katexVersion = require(path.join(root, 'katex', 'katex.min.js')).version;
const katexCss = read('katex/katex.min.css');
const readme = read('README.md');
const storeNotes = read('STORE_SUBMISSION.md');
const releaseNotes = read('RELEASE_NOTES.md');
const contentJs = read('content.js');
const notices = read('THIRD_PARTY_NOTICES.md');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(manifest.manifest_version === 3, `expected manifest_version 3, got ${manifest.manifest_version}`);
assert(typeof manifest.description === 'string' && manifest.description.length > 0 && manifest.description.length <= 132,
  `manifest.description must be 1..132 chars, got ${manifest.description?.length}`);
assert(!manifest.permissions && !manifest.host_permissions,
  'manifest must not request extra permissions or host_permissions');
assert(
  manifest.content_scripts.every((cs) => Array.isArray(cs.matches) && cs.matches.length === 1 && cs.matches[0] === 'https://elm.edina.ac.uk/*'),
  'content_scripts matches must stay scoped strictly to https://elm.edina.ac.uk/*'
);
assert(
  Array.isArray(manifest.web_accessible_resources) &&
  manifest.web_accessible_resources.length === 1 &&
  manifest.web_accessible_resources[0].resources?.length === 1 &&
  manifest.web_accessible_resources[0].resources[0] === 'katex/fonts/*.woff2' &&
  JSON.stringify(manifest.web_accessible_resources[0].matches) === JSON.stringify(['https://elm.edina.ac.uk/*']),
  'web_accessible_resources must stay scoped to katex/fonts/*.woff2 on https://elm.edina.ac.uk/*'
);
assert(packageJson.version === manifest.version, 'package.json version does not match manifest.json');
assert(packageLock.version === manifest.version && packageLock.packages?.['']?.version === manifest.version,
  'package-lock.json version does not match manifest.json');
const fallbackVerMatch = contentJs.match(/function getExtensionVersion\(\)\s*\{[\s\S]*?return '([^']+)';\s*\}/);
assert(fallbackVerMatch && fallbackVerMatch[1] === manifest.version,
  `content.js getExtensionVersion() fallback (${fallbackVerMatch?.[1]}) does not match manifest.json (${manifest.version})`);
assert(readme.includes(`Extension version: ${manifest.version}.`), 'English README version is stale');
assert(readme.includes(`插件版本：${manifest.version}。`), 'Chinese README version is stale');
assert(readme.includes(`Bundled KaTeX version: [${katexVersion}]`), 'English README KaTeX version is stale');
assert(readme.includes(`内置 KaTeX 版本：[${katexVersion}]`), 'Chinese README KaTeX version is stale');
assert(releaseNotes.includes(`# ELM Math Fixer v${manifest.version}`), 'RELEASE_NOTES title version is stale');
assert(releaseNotes.includes(`ELM-Math-Fixer-v${manifest.version}.zip`), 'RELEASE_NOTES zip reference is stale');
assert(fs.existsSync(path.join(root, 'LICENSE')), 'LICENSE file missing');
assert(notices.includes(`KaTeX (\`${katexVersion}\`)`) && notices.includes('SIL OPEN FONT LICENSE Version 1.1'),
  'THIRD_PARTY_NOTICES.md missing KaTeX version or SIL OFL 1.1 text');

for (const relativePath of manifest.content_scripts.flatMap((entry) => [...entry.js, ...entry.css])) {
  assert(fs.existsSync(path.join(root, relativePath)), `manifest references missing file: ${relativePath}`);
}

const firstPartyJs = manifest.content_scripts.flatMap((entry) => entry.js).filter((p) => !p.startsWith('katex/'));
for (const jsPath of firstPartyJs) {
  assert(packageJson.scripts.check.includes(`node --check ${jsPath}`),
    `package.json check script is missing node --check for ${jsPath}`);
}

assert(manifest.icons?.['128'] && manifest.icons['128'].endsWith('.png'), 'manifest must declare PNG 128px icon');
for (const iconPath of Object.values(manifest.icons || {})) {
  assert(fs.existsSync(path.join(root, iconPath)), `manifest references missing icon: ${iconPath}`);
}

for (const jsPath of firstPartyJs) {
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
assert(!storeNotes.includes('Copy Tools settings'), 'store notes contain stale Copy Tools settings wording');
assert(storeNotes.includes('independent third-party'), 'store notes missing non-affiliation disclaimer');

console.log(`Metadata tests passed for version ${manifest.version}.`);
