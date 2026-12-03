// Full-doc renderer (node-only, no browser): vanilla-tag Markdown rendering
// with math-first placeholders, KaTeX as the only oracle.
// Standalone: node tests/full-doc.test.js
const path = require('path');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

globalThis.katex = require(path.join(__dirname, '..', 'katex', 'katex.min.js'));
require(path.join(__dirname, '..', 'full-math.js'));
require(path.join(__dirname, '..', 'full-doc.js'));

const doc = globalThis.ELMMathFixerFullDoc;
assert(doc, 'ELMMathFixerFullDoc did not load');

let passed = 0;
function check(name, raw, predicate) {
  const html = doc.renderDocHtml(raw);
  assert(typeof html === 'string', `${name}: renderDocHtml did not return a string`);
  assert(predicate(html), `${name} FAILED:\n${html}`);
  passed++;
}

// 1. Headings + paragraph.
check('headings', '# Title\n\nSome text here.', (html) =>
  html.includes('<h1>Title</h1>') && html.includes('<p>Some text here.</p>'));

// 2. Setext headings.
check('setext', 'Big\n===\n\nSmall\n---\n', (html) =>
  html.includes('<h1>Big</h1>') && html.includes('<h2>Small</h2>'));

// 3. Inline + display math render as KaTeX, not text.
check('math', 'See $x_1$ here.\n\n$$y^2$$ done.', (html) =>
  html.includes('katex') && !html.includes('$x_1$') && !html.includes('$$y^2$$'));

// 4. Math is opaque to emphasis: _ and * inside math must not italicize,
// and prose emphasis still works.
check('math-opaque', 'Value $a_b + c*d$ ok and _em_ plus **strong** end.', (html) =>
  html.includes('katex') && html.includes('<em>em</em>') && html.includes('<strong>strong</strong>'));

// 5. Currency and escaped dollars stay literal.
check('currency', '价格是 $5 很好 and cost \\$10 total.', (html) =>
  html.includes('$5') && html.includes('$10') && !html.includes('katex'));

// 6. KaTeX oracle failure stays literal text, never red errors.
check('oracle-fail', 'Broken $$\\frac{1}$$ here.', (html) =>
  html.includes('\\frac{1}') && !html.includes('katex-error'));

// 7. Fenced code keeps language class, body escaped.
check('fence', '```latex\n\\frac{a}{b} <tag>\n```', (html) =>
  html.includes('<pre><code class="language-latex">') &&
  html.includes('\\frac{a}{b}') && html.includes('&lt;tag&gt;'));

// 8. Raw HTML is escaped, never passed through.
check('xss-html', 'Text <script>alert(1)</script> end.', (html) =>
  !html.includes('<script>') && html.includes('&lt;script&gt;'));

// 9. Bad-scheme links neutralized; good links kept.
check('links', '[evil](javascript:alert(1)) and [ok](https://example.com/a?b=1) end.', (html) =>
  !html.includes('javascript:') && html.includes('<a href="https://example.com/a?b=1">ok</a>'));

// 10. Images with safe src only.
check('images', '![alt](https://example.com/i.png) and ![x](javascript:alert(1))', (html) =>
  html.includes('<img src="https://example.com/i.png" alt="alt">') && !html.includes('javascript:'));

// 11. Lists (tight) and nested.
check('lists', '- one $a$\n- two\n  - nested\n1. first\n2. second', (html) =>
  html.includes('<ul>') && html.includes('<ol>') && html.includes('<li>') &&
  html.includes('nested') && html.includes('katex'));

// 12. GFM table with math inside cells and alignment.
check('table', '| A | B |\n| :-- | --: |\n| $x_1$ | plain |', (html) =>
  html.includes('<table>') && html.includes('<th') && html.includes('katex') &&
  html.includes('align="left"') && html.includes('align="right"'));

// 13. Blockquote.
check('quote', '> quoted $z$ text', (html) =>
  html.includes('<blockquote>') && html.includes('katex'));

// 14. Backslash escapes.
check('escapes', '\\*not em\\* and \\`not code\\` end.', (html) =>
  html.includes('*not em*') && !html.includes('<em>not em</em>') && html.includes('`not code`'));

// 15. Inline code.
check('code-span', 'Use `x_y` here.', (html) =>
  html.includes('<code>x_y</code>'));

// 16. No custom classes or inline styles of OURS leak (KaTeX internals and
// language-* fence classes are ELM/KaTeX-native and expected).
check('vanilla', '# H\n\n- a $b$\n\n```py\nx\n```\n\n> q\n\n| a |\n| - |\n| $c$ |', (html) => {
  const ours = html.match(/class="([^"]*)"/g) || [];
  const okClass = ours.every((attr) =>
    attr.startsWith('class="katex') || attr.startsWith('class="language-') ||
    attr === 'class="strut"' || attr === 'class="base"' ||
    attr.startsWith('class="vlist') || attr.startsWith('class="mord') ||
    attr.startsWith('class="mop') || attr.startsWith('class="mbin') ||
    attr.startsWith('class="mrel') || attr.startsWith('class="mopen') ||
    attr.startsWith('class="mclose') || attr.startsWith('class="mpunct') ||
    attr.startsWith('class="minner') || attr.startsWith('class="mspace') ||
    attr.startsWith('class="sizing') || attr.startsWith('class="pstrut') ||
    attr.startsWith('class="mtight') || attr.startsWith('class="delims') ||
    attr === 'class=""');
  return !html.includes('elm-') && !html.includes('FULL_DOC') && okClass;
});

// 17. hr.
check('hr', 'Above\n\n---\n\nBelow', (html) => html.includes('<hr>'));

// 18. Strikethrough + autolink.
check('misc', '~~gone~~ and <https://example.com> end.', (html) =>
  html.includes('<del>gone</del>') && html.includes('<a href="https://example.com">'));

// 19. Multi-line display math with blank-line-tolerant body.
check('display-multiline', '$$\nE = mc^2 \\\\ \na + b\n$$', (html) =>
  html.includes('katex-display'));

// 20. Screenshot-mirror shape with real commands (incl. acute accent).
check('screenshot', '在这个 category 上取 $$\\omega_{\\mathrm{dR}}(V)$$\n\n定义\n\n$$G_{S,\\mathrm{\\acute{e}}t}^{\\mathrm{cris}}$$ 才是 $\\mathcal{G}_S$ 的规范商', (html) =>
  html.includes('定义') &&
  (html.match(/katex-display/g) || []).length === 2 &&
  html.includes('katex') && !html.includes('$$') &&
  !/<p>[^<]*<div>/.test(html) && !/<h[1-6]>[^<]*<div>/.test(html));

console.log(`Full-doc tests passed: ${passed} cases.`);
