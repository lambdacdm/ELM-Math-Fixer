// Full-doc renderer (node-only, no browser): vanilla-tag Markdown rendering
// with math-first placeholders, KaTeX as the only oracle.
// Standalone: node tests/full-doc.test.js
const path = require('path');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

globalThis.katex = require(path.join(__dirname, '..', 'katex', 'katex.min.js'));
require(path.join(__dirname, '..', 'math-core.js'));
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
  html.includes('<li>two<ul><li>nested</li></ul></li>') &&
  !html.includes('<pre>') && html.includes('katex'));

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

// 21. Asterisks inside math must not become <em>/<strong> across or inside annotations.
check('math-stars', 'Dual $V^*$ and $W^*$ end. Also $V^{**} \\cong W^{**}$ and $a * b * c$.', (html) =>
  !/<annotation[^>]*>[\s\S]*?<(em|strong|del)>/.test(html) &&
  !html.includes('<em> and </em>') &&
  (html.match(/class="katex"/g) || []).length === 4);

// 22. Underscores and stars inside link URLs must not become emphasis tags.
check('link-url-underscores', 'Link [doc _note_](https://example.com/a__b__c/d*e*f) end.', (html) =>
  html.includes('<a href="https://example.com/a__b__c/d*e*f">doc <em>note</em></a>') &&
  !/href="[^"]*<(em|strong)>/.test(html));

// 23. CJK text inside math renders cleanly (not rejected by strict mode).
check('cjk-in-math', '概率 $P(事件A) = 0.5$ 成立。', (html) =>
  html.includes('katex') && !html.includes('$P(事件A)'));

// 24. Undefined commands render via KaTeX in red upright text (no katex-error).
check('unknown-cmd-red', '未知命令 $\\Ext^1(A, B)$ 结束。', (html) =>
  html.includes('katex') && html.includes('#cc0000') && !html.includes('katex-error') && !html.includes('$\\Ext'));

// 25. Doubled backslashes in raw Markdown are normalized before KaTeX rendering.
check('double-backslash-raw', '分数 $$\\\\frac{1}{2}$$ 集合 $\\\\{x \\\\in A\\\\}$ 结束。', (html) =>
  html.includes('<mfrac>') && !html.includes('linebreak="newline"') && (html.match(/class="katex"/g) || []).length === 2);

// 26. Indented display math inside an ordered list stays inside <li> (no <pre><code>).
check('list-indented-math', '1. First:\n\n    $$x = 1$$\n\n2. Second:', (html) =>
  (html.match(/<ol>/g) || []).length === 1 &&
  (html.match(/<li>/g) || []).length === 2 &&
  html.includes('katex-display') &&
  !html.includes('<pre>') && !html.includes('<code>'));

// 27. $0$ and $1$ inline math keeps parity and bolding intact (Ihara formula).
check('ihara-numeric-math', [
  '核心是：**绕 $0$ 的生成元直接取 cyclotomic 次幂；绕 $1$ 的生成元除了取同样的次幂，还要做一次共轭。** 这次共轭正是 full $U$ 和 $U_{\\mathrm{PL}}$ 的区别。',
  '',
  '令 $x_0$ 是基于 $b_0$ 的绕 $0$ 惯性生成元，$\\tau_1$ 是基于 $b_1$ 的绕 $1$ 惯性生成元。取由实区间 $(0, 1)$ 给出的标准路径 $\\alpha: b_0 \\to b_1$。'
].join('\n'), (html) => {
  const outsideMath = html.replace(/<math[\s\S]*?<\/math>/g, '');
  return html.includes('<strong>') &&
    !html.includes('$') &&
    !outsideMath.includes('\\tau_1') &&
    !outsideMath.includes('\\alpha') &&
    (html.match(/class="katex"/g) || []).length === 12;
});

// 28. Stray $ around pure CJK prose must not render prose as KaTeX.
check('stray-cjk-prose', '前缀 $ 的生成元直接取 cyclotomic 次幂；绕 $ 后缀', (html) =>
  !html.includes('class="katex"') && html.includes('的生成元直接取'));

// 29. Blockquote multiline display math renders without > inside math.
check('blockquote-multiline-math', '> Suppose:\n> $$\n> E = mc^2\n> $$', (html) => {
  const insideMath = (html.match(/<math[\s\S]*?<\/math>/g) || []).join('');
  return html.includes('<blockquote>') && html.includes('katex-display') && !insideMath.includes('&gt;');
});

// 30. Inline code preserves backslashes verbatim.
check('inline-code-backslashes', 'Code `\\{a, b\\}` and `a\\_b` and `\\\\` end.', (html) =>
  html.includes('<code>\\{a, b\\}</code>') &&
  html.includes('<code>a\\_b</code>') &&
  html.includes('<code>\\\\</code>'));

// 31. Fenced c++ and tilde blocks keep trailing math intact.
check('fence-cpp-and-tilde', '```c++\nint x = 1;\n```\nMath $x_1$ end.\n\n~~~python\n$y$\n~~~\nReal $a_1$ end.', (html) =>
  html.includes('<pre><code class="language-c++">int x = 1;</code></pre>') &&
  html.includes('<pre><code class="language-python">$y$</code></pre>') &&
  (html.match(/class="katex"/g) || []).length === 2);

// 32. Bold-italic ***...*** nests cleanly without crossing tags.
check('bold-italic', 'This is ***bold italic*** end.', (html) =>
  html.includes('<strong><em>bold italic</em></strong>'));

// 33. Balanced parentheses in URLs are preserved.
check('link-with-parens', 'See [wiki](https://en.wikipedia.org/wiki/Group_(mathematics)) end.', (html) =>
  html.includes('<a href="https://en.wikipedia.org/wiki/Group_(mathematics)">wiki</a>'));

// 34. hasForeignContent ignores math prose "generated by" while catching standalone metadata.
{
  const proseBox = {
    textContent: 'The subgroup generated by x0 and x1 is free.',
    querySelector: () => null,
    querySelectorAll: () => []
  };
  assert(doc.hasForeignContent(proseBox) === false, 'hasForeignContent falsely flagged math prose "generated by"');
  const metaChild = { textContent: 'Generated by GPT-6.2 Sol', children: [] };
  const metaContainer = {
    textContent: 'Generated by GPT-6.2 Sol\nSome text',
    children: [metaChild],
    querySelector: () => null,
    querySelectorAll: (sel) => (String(sel).includes('div') ? [metaChild] : [])
  };
  assert(doc.hasForeignContent(metaContainer) === true, 'hasForeignContent missed standalone Generated by metadata');
  passed++;
}

// 35. Single-backtick inline-code-wrapped math renders cleanly, while
// double-backtick code and plain code remain <code>.
check('inline-code-wrapped-math', 'Code `$x^2$` and literal ``$y$`` and plain `x_y` end.', (html) =>
  html.includes('class="katex"') &&
  html.includes('<code>$y$</code>') &&
  html.includes('<code>x_y</code>') &&
  !html.includes('<code>$x^2$</code>'));

// 36. hasCodeWrappedMath detects single-backtick math-only items while
// ignoring double-backtick code, plain code, and indented code blocks.
{
  assert(
    doc.hasCodeWrappedMath([{ kind: 'prose', text: 'The answer is `$x^2 + 1$`.' }]) === true,
    'hasCodeWrappedMath missed single-backtick math'
  );
  assert(
    doc.hasCodeWrappedMath([{ kind: 'prose', text: 'Literal ``$y$`` and plain `x_y`.' }]) === false,
    'hasCodeWrappedMath triggered on non-math code'
  );
  assert(
    doc.hasCodeWrappedMath([{ kind: 'prose', text: '    `$x^2 + 1$`' }]) === false,
    'hasCodeWrappedMath triggered on indented code block'
  );
  passed++;
}

// 37. KaTeX 0.18/0.19 features (\mapsfrom, \reflectbox, braced delimsizing, trailing \\ in aligned)
// render cleanly without katex-error.
check(
  'katex-019-features',
  '$a \\mapsfrom b$, $\\reflectbox{x}$, $\\bigl{(}x\\bigr{)}$, and $$\\begin{aligned}x &= 1 \\\\ \\end{aligned}$$.',
  (html) =>
    html.includes('class="katex"') &&
    html.includes('reflectbox') &&
    html.includes('katex-display') &&
    !html.includes('katex-error') &&
    !html.includes('$a \\mapsfrom b$') &&
    html.includes('<annotation encoding="application/x-tex">a \\mapsfrom b</annotation>')
);

// 38. MC1: Compact row breaks \\c, \\R inside multiline environments stay intact.
check(
  'multiline-compact-row-breaks',
  '$$\\begin{pmatrix} a & b \\\\c & d \\\\R & S \\end{pmatrix}$$',
  (html) =>
    html.includes('class="katex-display"') &&
    !html.includes('katex-error') &&
    html.includes('\\\\c') &&
    html.includes('\\\\R')
);

// 39. FD2: Math/code placeholders stay literal in attributes while links preserve KaTeX labels.
check(
  'attr-safe-math-and-link-label-katex',
  '![val $x$](https://example.com/i.png) [定理 $A_1$](https://example.com/$y$)',
  (html) =>
    html.includes('alt="val $x$"') &&
    !html.includes('alt="val <span') &&
    html.includes('<a href="https://example.com/$y$">定理 <span class="katex">')
);

// 40. FD3: Indented code block keeps $...$ literal rather than splicing KaTeX HTML.
check(
  'indented-code-literal-math',
  '    const price = $a + b$;',
  (html) =>
    html.includes('<pre><code>const price = $a + b$;</code></pre>') &&
    !html.includes('class="katex"')
);

// 41. FD4: Private-use placeholder markers in user input never hijack rendered tokens.
check(
  'pua-marker-collision-safe',
  'Price $x_1$ and literal \uE000M1\uE001 and \\*star plus \uE000E0\uE001 end.',
  (html) =>
    (html.match(/class="katex"/g) || []).length === 1 &&
    html.includes('\uE000M1\uE001') &&
    html.includes('\uE000E0\uE001') &&
    html.includes('*star')
);

// 42. FD6 + FD7: Linked images and links wrapping inline code render cleanly.
check(
  'linked-image-and-code-in-link',
  '[![alt](https://example.com/i.png)](https://example.com) and [`foo`](https://example.com/code)',
  (html) =>
    html.includes('<a href="https://example.com"><img src="https://example.com/i.png" alt="alt"></a>') &&
    html.includes('<a href="https://example.com/code"><code>foo</code></a>') &&
    !html.includes('\uE000')
);

// 43. FD8: Table pipe in code, escaped backslash before pipe, and Setext vs pipe disambiguation.
check(
  'table-pipes-and-setext',
  '| A | B | C |\n| - | - | - |\n| `a|b` | foo\\\\|bar |\n\nHeader | Title\n---',
  (html) =>
    html.includes('<td><code>a|b</code></td>') &&
    html.includes('<td>foo\\</td><td>bar</td>') &&
    html.includes('<h2>Header | Title</h2>')
);

// 44. FD9: Ampersand titles, autolinks, intraword __, spaced *, multiline inline, bold display math, # C#, 4-space code, and tight-list tables.
check(
  'markdown-edge-cases',
  [
    '[ok](https://example.com "x & y") and <https://example.com/q?a=1&b=2>',
    '',
    'foo__bar__baz and 2 * 3 + 4 * 5',
    '',
    '# C#',
    '',
    '**multi\nline** and **head $$x_1$$ tail**',
    '',
    '    - not a list',
    '',
    '- item',
    '  | K | V |',
    '  | - | - |',
    '  | a | b |'
  ].join('\n'),
  (html) =>
    html.includes('<a href="https://example.com">ok</a>') &&
    html.includes('<a href="https://example.com/q?a=1&amp;b=2">https://example.com/q?a=1&amp;b=2</a>') &&
    html.includes('foo__bar__baz') &&
    !html.includes('<em> 3 + 4 </em>') &&
    html.includes('<h1>C#</h1>') &&
    html.includes('<strong>multi\nline</strong>') &&
    html.includes('<strong>head </strong></p><div') &&
    html.includes('<p><strong> tail</strong></p>') &&
    html.includes('<pre><code>- not a list</code></pre>') &&
    html.includes('<li>item<table>')
);

// 45. MC2-MC7: Math-core delimiter normalization, displayMode unwrap, trailing backslash-space trim,
// escaped bracket guards, and LaTeX code-block dimension/environment preservation.
{
  const mc = globalThis.ELMMathFixerCore;
  assert(mc, 'ELMMathFixerCore did not load');

  // MC2: 3+ backslashes must not fall through into $...$ mangling.
  const mc2Odd = mc.normalizeMathBackslashes('\\\\\\[x+1\\\\\\]');
  assert(!mc2Odd.startsWith('$') && !mc2Odd.endsWith('$'), `MC2 3-backslash fell into $...$: ${mc2Odd}`);

  // MC3: Single backslashes inside \\[ \\{1, 2\\} \\] must not be erased.
  const mc3Set = mc.normalizeMathBackslashes('\\\\[ \\{1, 2\\} \\\\]');
  assert(mc3Set === '\\\\[ \\{1, 2\\} \\\\]', `MC3 erased single backslashes: ${mc3Set}`);
  const mc3Plain = mc.normalizeMathBackslashes('\\\\[ 24+42+3=69 \\\\]');
  assert(mc3Plain === '\\[ 24+42+3=69 \\]', `MC3 broke plain doubled delimiters: ${mc3Plain}`);

  // MC4: Doubled display align environments validate in displayMode=true.
  const mc4 = mc.unwrapEscapedLatexLayer('$$\\\\begin{align}a &= \\\\frac{1}{2} \\\\\\\\ b &= \\\\frac{3}{4}\\\\end{align}$$');
  assert(mc4 === '$$\\begin{align}a &= \\frac{1}{2} \\\\ b &= \\frac{3}{4}\\end{align}$$', `MC4 failed align display unwrap: ${mc4}`);

  // MC5: Trailing LaTeX control space `\ ` must survive trim.
  const mc5 = mc.normalizeMathDelimiterWhitespace('$x\\ $ and $$y\\ $$');
  assert(mc5 === '$x\\ $ and $$y\\ $$' && mc.isSafeMixedTextMath('$x\\ $'), `MC5 corrupted trailing \\ : ${mc5}`);

  // MC6: Escaped \\[ / \\( rejected while intentional \\$ safety guard remains active.
  assert(mc.isSafeMixedTextMath('\\\\[x+1\\]') === false, 'MC6 allowed escaped \\[');
  assert(mc.isSafeMixedTextMath('Price \\$5 and $x+1$') === false, 'MC6 intentional \\$ safety guard was broken');

  // MC7: Preserve \\[6pt] and single-backslash multiline row breaks inside code blocks.
  const mc7Clean = '\\begin{aligned} a &= b \\\\[6pt] c &= d \\end{aligned}';
  assert(mc.normalizeCodeBlockLatexLayer(mc7Clean) === mc7Clean, `MC7 corrupted \\[6pt]: ${mc.normalizeCodeBlockLatexLayer(mc7Clean)}`);
  const mc7Compact = '\\begin{aligned} a &= b \\\\x &= y \\end{aligned}';
  assert(mc.normalizeCodeBlockLatexLayer(mc7Compact) === mc7Compact, `MC7 corrupted compact row break: ${mc.normalizeCodeBlockLatexLayer(mc7Compact)}`);

  // MC8: \\{ after row break inside \substack{...} keeps implied multiline interval balanced.
  assert(mc.isSafeMixedTextMath('$\\sum_{\\substack{a\\\\{b}\\\\1}} x$') === true, 'MC8 failed \\\\{ inside \\substack');

  // FD5: Escaped protocol-relative URL must not bypass isSafeUrl.
  assert(!doc.renderDocHtml('[click](/\\/evil.com)').includes('<a '), 'FD5 allowed protocol-relative /\\/ link');

  // R9: Escaped backtick in table cell must not open code span or swallow pipe.
  const r9Html = doc.renderDocHtml('| A | B |\n| - | - |\n| \\`x | y\\` |');
  assert(r9Html.includes('<td>`x</td><td>y`</td>'), `R9 escaped backtick broke table cells: ${r9Html}`);

  // MM3: Escaped \$ inside inline $...$ validates and normalizes cleanly without weakening MC6.
  assert(mc.isSafeMixedTextMath('$\\text{\\$5}$') === true, 'MM3 rejected escaped \\$ inside inline math');
  assert(mc.normalizeMathBackslashes('$\\text{\\$5} + \\\\alpha$') === '$\\text{\\$5} + \\alpha$', 'MM3 stopped backslash normalization at \\$');

  // MM5: Adjacent or CJK-punctuated autolinks remain separate links.
  const mm5Html = doc.renderDocHtml('参考 <https://a.com>，<https://b.com>');
  assert(
    mm5Html.includes('<a href="https://a.com">https://a.com</a>，<a href="https://b.com">https://b.com</a>'),
    `MM5 merged adjacent autolinks: ${mm5Html}`
  );

  // Batch 4B: MM4 (indented code with $x$ stays code while indented $$x$$ still renders),
  // MM2 (multiline inline code with $x$ resolves literally), MM8a (/\evil.com blocked),
  // MM8c (spaced HR, indented ---, table terminated by quote/HR, tight list display math, list heading).
  const mm4CodeHtml = doc.renderDocHtml('    const v = $x_1$;\n\n    $$y_1^2$$');
  assert(
    mm4CodeHtml.includes('<pre><code>const v = $x_1$;</code></pre>') &&
    mm4CodeHtml.includes('class="katex-display"'),
    `MM4 broke indented inline/display distinction: ${mm4CodeHtml}`
  );

  const mm2CodeHtml = doc.renderDocHtml('Use `first\n$x_1$` here.');
  assert(
    mm2CodeHtml.includes('<code>first\n$x_1$</code>') && !mm2CodeHtml.includes('<span class="katex">'),
    `MM2 did not resolve multiline code token literally: ${mm2CodeHtml}`
  );

  assert(!doc.renderDocHtml('[bad](/\\evil.com)').includes('<a '), 'MM8a allowed /\\ protocol-relative URL');

  const mm8cHrHtml = doc.renderDocHtml('Para\n\n* * *\n\n    ---');
  assert(
    mm8cHrHtml.includes('<hr>') && mm8cHrHtml.includes('<pre><code>---</code></pre>'),
    `MM8c spaced HR or indented --- failed: ${mm8cHrHtml}`
  );

  const mm8cTableHtml = doc.renderDocHtml('| A | B |\n| - | - |\n| 1 | 2 |\n> quoted | tail');
  assert(
    mm8cTableHtml.includes('</table><blockquote><p>quoted | tail</p></blockquote>'),
    `MM8c table swallowed following blockquote: ${mm8cTableHtml}`
  );

  const mm8cTightListHtml = doc.renderDocHtml('- **Text $$x^2$$ more**');
  assert(
    !mm8cTightListHtml.includes('<p>') &&
    mm8cTightListHtml.includes('<li><strong>Text </strong><div>') &&
    mm8cTightListHtml.includes('</div><strong> more</strong></li>'),
    `MM8c tight list display math failed: ${mm8cTightListHtml}`
  );

  const mm8cListHeadingHtml = doc.renderDocHtml('- Item\n  ### Sub');
  assert(
    mm8cListHeadingHtml.includes('<h3>Sub</h3>'),
    `MM8c sub-heading inside list item failed: ${mm8cListHeadingHtml}`
  );
  passed++;
}

// 46. getDocForeignPolicy distinguishes trailing search-results chrome from blocking chrome.
{
  const makeLink = (href) => ({ getAttribute: (name) => (name === 'href' ? href : null), matches: (s) => s === 'a[href]' });
  const makeTextNode = (val) => ({ nodeType: 3, nodeValue: val });
  const makeElNode = (text, links = []) => ({
    nodeType: 1,
    textContent: text,
    classList: { contains: () => false },
    matches: () => false,
    querySelector: () => null,
    querySelectorAll: (sel) => (String(sel).includes('a[href]') ? links : [])
  });
  const makeContainer = (children, fullText, extra = {}) => {
    for (let i = 0; i < children.length; i++) {
      children[i].nextSibling = children[i + 1] || null;
    }
    return {
      isConnected: true,
      textContent: fullText,
      children: children.filter((c) => c.nodeType === 1),
      childNodes: children,
      firstChild: children[0] || null,
      querySelector: extra.querySelector || (() => null),
      querySelectorAll: extra.querySelectorAll || (() => [])
    };
  };

  const leadP = makeElNode('正文足够长的对齐文本甲乙丙丁 $x_1$');
  const trailSearch = makeElNode('Search results used for answer: ref', [makeLink('https://example.com/search-ref')]);
  const trailingContainer = makeContainer(
    [leadP, trailSearch],
    `${leadP.textContent}\n${trailSearch.textContent}`
  );
  const rawBodyOnly = '正文足够长的对齐文本甲乙丙丁 $x_1$';
  const trailingPolicy = doc.getDocForeignPolicy(trailingContainer, rawBodyOnly);
  assert(
    trailingPolicy.mode === 'trailing' && trailingPolicy.splitNode === trailSearch,
    `expected trailing policy for DOM-injected search box, got ${JSON.stringify(trailingPolicy.mode)}`
  );
  assert(
    doc.isDocEligible(trailingContainer, rawBodyOnly) === true,
    'isDocEligible should allow trailing search-results containers'
  );

  // When raw legitimately includes the search-results line AND matching link href, treat as normal doc ('none').
  const rawWithSearch = `${rawBodyOnly}\nSearch results used for answer: https://example.com/search-ref`;
  const nonePolicy = doc.getDocForeignPolicy(trailingContainer, rawWithSearch);
  assert(
    nonePolicy.mode === 'none',
    `expected none policy when raw contains matching search line and href, got ${nonePolicy.mode}`
  );

  // Prose mentioning the phrase in raw without matching the trailing box's link href must NOT swallow the search box.
  const rawProseOnly = `${rawBodyOnly}\nSearch results used for answer is just an example phrase.`;
  const spoofGuardPolicy = doc.getDocForeignPolicy(trailingContainer, rawProseOnly);
  assert(
    spoofGuardPolicy.mode === 'trailing' && spoofGuardPolicy.splitNode === trailSearch,
    `prose phrase spoofed trailing search box into mode=${spoofGuardPolicy.mode}`
  );

  // Standalone search box with no substantive preceding node stays blocked.
  const standaloneOnly = makeContainer(
    [makeTextNode('   \n'), trailSearch],
    trailSearch.textContent
  );
  assert(
    doc.getDocForeignPolicy(standaloneOnly, rawBodyOnly).mode === 'block',
    'standalone search-results container without leading body must remain blocked'
  );

  // Blocking chrome stays 'block'.
  const genChild = { textContent: 'Generated by GPT-5', children: [] };
  const genBlocked = makeContainer(
    [leadP, makeElNode('Generated by GPT-5')],
    `${leadP.textContent}\nGenerated by GPT-5`,
    { querySelectorAll: (sel) => (String(sel).includes('div') ? [genChild] : []) }
  );
  assert(doc.getDocForeignPolicy(genBlocked, rawBodyOnly).mode === 'block', 'Generated by chrome must block');

  const chatUsedBlocked = makeContainer([leadP], `${leadP.textContent}\n80% of chat used`);
  assert(doc.getDocForeignPolicy(chatUsedBlocked, rawBodyOnly).mode === 'block', 'of chat used must block');

  const btnChild = { closest: () => null, classList: { contains: () => false } };
  const btnBlocked = makeContainer([leadP], leadP.textContent, {
    querySelectorAll: (sel) => (String(sel) === 'button' ? [btnChild] : [])
  });
  assert(doc.getDocForeignPolicy(btnBlocked, rawBodyOnly).mode === 'block', 'non-pre button must block');

  const iframeBlocked = makeContainer([leadP], leadP.textContent, {
    querySelector: (sel) => (String(sel).includes('iframe') ? {} : null)
  });
  assert(doc.getDocForeignPolicy(iframeBlocked, rawBodyOnly).mode === 'block', 'iframe embed must block');
  passed++;
}

// 47. Trailing search-results regressions: last match wins, preceding <hr> preservation,
//     button in trailing footer ignored, and rawContainsSearchResults checks tail slice only.
{
  const makeLink = (href) => ({ getAttribute: (name) => (name === 'href' ? href : null), matches: (s) => s === 'a[href]' });
  const makeTextNode = (val) => ({ nodeType: 3, nodeValue: val });
  const makeEl = (tagName, text, opts = {}) => ({
    nodeType: 1,
    tagName: String(tagName || 'DIV').toUpperCase(),
    textContent: text || '',
    children: opts.children || [],
    classList: { contains: (cls) => Boolean(opts.classes && opts.classes.includes(cls)) },
    matches: (sel) => Boolean(opts.matchesFn ? opts.matchesFn(sel) : false),
    closest: (sel) => (opts.closestFn ? opts.closestFn(sel) : null),
    querySelector: (sel) => (opts.qsFn ? opts.qsFn(sel) : null),
    querySelectorAll: (sel) => (opts.qsaFn ? opts.qsaFn(sel) : (String(sel).includes('a[href]') ? (opts.links || []) : []))
  });
  const makeContainer = (children, fullText) => {
    for (let i = 0; i < children.length; i++) {
      children[i].nextSibling = children[i + 1] || null;
    }
    return {
      isConnected: true,
      textContent: fullText,
      children: children.filter((c) => c.nodeType === 1),
      childNodes: children,
      firstChild: children[0] || null,
      querySelector: () => null,
      querySelectorAll: () => []
    };
  };

  // 47a. Mid-prose mention of "Search results used for answer" does NOT hijack splitNode before the real footer.
  const lead = makeEl('P', '正文足够长的对齐文本甲乙丙丁 $x_1$ 推导完成。');
  const midProse = makeEl('P', 'We discuss the label Search results used for answer in prose.');
  const hrEl = makeEl('HR', '');
  const footerHeading = makeEl('P', 'Search results used for answer', { links: [] });
  const footerList = makeEl('UL', 'Example source', { links: [makeLink('https://example.com/final-ref')] });
  const cLast = makeContainer(
    [lead, midProse, hrEl, makeTextNode('  '), footerHeading, footerList],
    `${lead.textContent}\n${midProse.textContent}\nSearch results used for answer\nExample source`
  );
  const rawWithEarlyHref = `${lead.textContent}\n[see](https://example.com/final-ref)\nWe discuss the label Search results used for answer in prose.`;
  const lastPolicy = doc.getDocForeignPolicy(cLast, rawWithEarlyHref);
  assert(
    lastPolicy.mode === 'trailing' && lastPolicy.splitNode === hrEl,
    `expected splitNode to pick trailing <HR> before final footer & ignore earlier href, got ${JSON.stringify({ mode: lastPolicy.mode, tag: lastPolicy.splitNode?.tagName, text: lastPolicy.splitNode?.textContent })}`
  );

  // 47b. When raw ends with a Markdown thematic break (`---`), <HR> stays inside rebuilt doc (split stays at footerHeading).
  const rawEndsWithHr = `${lead.textContent}\nWe discuss the label Search results used for answer in prose.\n---`;
  const hrRawPolicy = doc.getDocForeignPolicy(cLast, rawEndsWithHr);
  assert(
    hrRawPolicy.mode === 'trailing' && hrRawPolicy.splitNode === footerHeading,
    `when raw ends with ---, splitNode should be footerHeading, got tag=${hrRawPolicy.splitNode?.tagName}`
  );

  // 47c. Button inside trailing footer does NOT block leading full-doc.
  const fakeButton = { closest: () => null, classList: { contains: () => false } };
  const footerBtnContainer = makeEl('DIV', 'Search results used for answer', {
    links: [makeLink('https://example.com/only-footer')],
    qsaFn: (sel) => {
      if (String(sel) === 'button') return [fakeButton];
      if (String(sel).includes('a[href]')) return [makeLink('https://example.com/only-footer')];
      return [];
    }
  });
  const cBtnFooter = makeContainer([lead, footerBtnContainer], `${lead.textContent}\nSearch results used for answer`);
  const btnFooterPolicy = doc.getDocForeignPolicy(cBtnFooter, lead.textContent);
  assert(
    btnFooterPolicy.mode === 'trailing' && btnFooterPolicy.splitNode === footerBtnContainer,
    `button inside trailing footer must not block full-doc: got ${JSON.stringify(btnFooterPolicy)}`
  );

  // 47d. Prose mention with 0 links in footer is NOT treated as rawContainsSearchResults unless it's a header line.
  const noLinkFooter = makeEl('P', 'Search results used for answer');
  const cNoLink = makeContainer([lead, noLinkFooter], `${lead.textContent}\nSearch results used for answer`);
  const rawMidProseOnly = `${lead.textContent}\nThe widget prints Search results used for answer below.`;
  assert(
    doc.getDocForeignPolicy(cNoLink, rawMidProseOnly).mode === 'trailing',
    'mid-sentence phrase without header syntax and no links must keep mode=trailing'
  );
  passed++;
}

// 48. Security regression: image/link T-tokens inside link/autolink URLs must never inject HTML attributes.
{
  const evilImgInLink = doc.renderDocHtml('[click](https://a.com/![x](https://b.com/autofocus/onfocus=alert(1)//))');
  assert(
    evilImgInLink === '<p>click</p>' && !evilImgInLink.includes('onfocus=') && !evilImgInLink.includes('<a '),
    `image T-token escaped inside href attribute: ${evilImgInLink}`
  );
  const evilLinkInAuto = doc.renderDocHtml('<https://a.com/[x](https://b.com/onmouseover=alert(1)/x)>');
  assert(
    !evilLinkInAuto.includes('<a href="https://a.com/') &&
    evilLinkInAuto === '<p>&lt;https://a.com/<a href="https://b.com/onmouseover=alert(1)/x">x</a>&gt;</p>',
    `link T-token escaped inside autolink href attribute: ${evilLinkInAuto}`
  );
  const validEscaped = doc.renderDocHtml('[safe](https://example.com/foo\\_bar)');
  assert(
    validEscaped.includes('<a href="https://example.com/foo_bar">safe</a>'),
    `escaped backslash in URL should still work: ${validEscaped}`
  );
  const linkedImg = doc.renderDocHtml('[![alt](https://a.com/i.png)](https://b.com/target)');
  assert(
    linkedImg.includes('<a href="https://b.com/target"><img src="https://a.com/i.png" alt="alt"></a>'),
    `valid linked image should still render: ${linkedImg}`
  );
  passed++;
}

// 49. Empty-label links (e.g. ELM untitled PDF search citations `[](https://...)`) render as `<a>`
// while non-URL empty brackets remain prose and unsafe protocols stay blocked.
{
  check('empty-label link', 'Search results:\n\n- [](https://arxiv.org/pdf/2305.09462)', (html) =>
    html.includes('<li><a href="https://arxiv.org/pdf/2305.09462"></a></li>') && !html.includes('](')
  );
  check('empty-label prose bracket', 'Keep `code` and f[](x) literal.', (html) =>
    html.includes('f[](x)')
  );
  const badEmptyProto = doc.renderDocHtml('[](javascript:alert(1))');
  assert(
    !badEmptyProto.includes('javascript:') && !badEmptyProto.includes('<a '),
    `empty-label javascript URL must be stripped: ${badEmptyProto}`
  );
  const evilEmptyBreakout = doc.renderDocHtml('[](https://a.com/![x](https://b.com/autofocus/onfocus=alert(1)//))');
  assert(
    !evilEmptyBreakout.includes('<a ') && !evilEmptyBreakout.includes('onfocus='),
    `empty-label T-token escaped inside href attribute: ${evilEmptyBreakout}`
  );
  passed++;
}

// 50. Nested list indentation regression: 2-space / 4-space / tab / wide-marker
// multi-level lists, sibling horizontal rules, and deep-nesting recursion cap.
{
  const screenshotNested = [
    '- **我最初的证明（障碍理论 / 对层数 $n$ 归纳）**：',
    '  - 先按归纳假设把 $[\\varphi]$ 提升到 $U_{n-1}$ 的 cocycle $\\bar{\\alpha}$；',
    '  - 为了能把 $\\bar{\\alpha}$ 继续提升到 $U_n$，拆出两个上同调障碍：',
    '    1. 第一层障碍落在 $ H^1(\\Gamma, \\bar{A}/B) $ （用来对齐 intertwiner $ u_g $ 与 $ \\bar{\\alpha}(g) $ ）；',
    '    2. 第二层障碍落在 $ H^2(\\Gamma, V_n) $ （用来消掉中心扩张的 2-cocycle 障碍 $ \\omega $ ）。',
    '  - 两个障碍都因为中心标量 $z$ 而消失，从而完成归纳步。'
  ].join('\n');
  check('nested-3-level-math', screenshotNested, (html) =>
    !html.includes('<pre>') &&
    !html.includes('<code>') &&
    !html.includes('$ H^1') &&
    (html.match(/<ul>/g) || []).length === 2 &&
    (html.match(/<ol>/g) || []).length === 1 &&
    /<li>[^]*?<ul><li>[^]*?<li>[^]*?<ol><li>第一层障碍落在 /.test(html) &&
    html.includes('katex')
  );

  check('nested-4-space', '- A\n    - B\n    - C\n        1. D\n        2. E\n    - F', (html) =>
    html === '<ul><li>A<ul><li>B</li><li>C<ol><li>D</li><li>E</li></ol></li><li>F</li></ul></li></ul>'
  );

  check('nested-wide-ordered-2sp', '10. A\n  - B\n    - C\n    - D\n  - E', (html) =>
    html === '<ol start="10"><li>A<ul><li>B<ul><li>C</li><li>D</li></ul></li><li>E</li></ul></li></ol>'
  );

  check('nested-wide-ordered-blank-2sp', '10. A\n\n  - B\n    - C\n  - E', (html) =>
    html === '<ol start="10"><li><p>A</p><ul><li>B<ul><li>C</li></ul></li><li>E</li></ul></li></ol>'
  );

  check('nested-mixed-tabs-spaces', '- A\n\t- B\n\t  - C\n\t\t- D', (html) =>
    html === '<ul><li>A<ul><li>B<ul><li>C<ul><li>D</li></ul></li></ul></li></ul></li></ul>'
  );

  check('nested-spaces-then-tab', '- A\n  - B\n    - C\n    \t- D', (html) =>
    html === '<ul><li>A<ul><li>B<ul><li>C<ul><li>D</li></ul></li></ul></li></ul></li></ul>'
  );

  check('hr-after-list', '- A\n* * *\n- B', (html) =>
    html === '<ul><li>A</li></ul><hr><ul><li>B</li></ul>'
  );

  check('hr-after-list-blank-line', '- A\n\n* * *\n\n- B', (html) =>
    html === '<ul><li>A</li></ul><hr><ul><li>B</li></ul>'
  );

  check('dashed-hr-after-list-blank-line', '- A\n\n- - -\n\n- B', (html) =>
    html === '<ul><li>A</li></ul><hr><ul><li>B</li></ul>'
  );

  const deepList = Array.from({ length: 1500 }, (_, i) => `${'  '.repeat(i)}- x${i}`).join('\n');
  const deepListHtml = doc.renderDocHtml(deepList);
  assert(
    typeof deepListHtml === 'string' && deepListHtml.includes('x0') && deepListHtml.includes('x1499'),
    'deeply nested list must not overflow stack and must preserve content'
  );

  const deepQuote = Array.from({ length: 500 }, (_, i) => `${'> '.repeat(i + 1)}q${i}`).join('\n');
  const deepQuoteHtml = doc.renderDocHtml(deepQuote);
  assert(
    typeof deepQuoteHtml === 'string' && deepQuoteHtml.includes('q0') && deepQuoteHtml.includes('q499'),
    'deeply nested blockquote must not overflow stack and must preserve content'
  );
  passed++;
}

// 51. Hot-path guardrails: stable empty macros ref, KaTeX subtree skip in hasGeneratedByBadge,
// and lazy prose anchor matching in isDocEligible.
{
  const prevSettings = globalThis.ELMMathFixerSettings;
  globalThis.ELMMathFixerSettings = null;
  try {
    const refA = globalThis.ELMMathFixerCore.getUserMacrosReadonly();
    const refB = globalThis.ELMMathFixerCore.getUserMacrosReadonly();
    assert(refA === refB && Object.keys(refA).length === 0, 'getUserMacrosReadonly must return a stable empty object reference');
  } finally {
    globalThis.ELMMathFixerSettings = prevSettings;
  }

  // TreeWalker path skips .katex subtrees (even if a math span happens to match text)
  // while still catching standalone non-KaTeX "Generated by ..." badges.
  const prevNodeFilter = globalThis.NodeFilter;
  globalThis.NodeFilter = { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
  try {
    const katexRoot = {
      tagName: 'SPAN',
      classList: { contains: (c) => c === 'katex' },
      children: [{ tagName: 'SPAN', textContent: 'Generated by x', children: [] }],
      textContent: 'Generated by x'
    };
    const mathProseP = {
      tagName: 'P',
      classList: { contains: () => false },
      children: [katexRoot],
      textContent: 'The subgroup generated by x is free.'
    };
    const makeWalkerDoc = (nodes) => ({
      createTreeWalker: (_root, _what, filter) => {
        const accepted = [];
        const visit = (node) => {
          const decision = filter(node);
          if (decision === 2) return; // FILTER_REJECT: skip whole subtree
          if (decision === 1) accepted.push(node);
          for (const child of node.children || []) visit(child);
        };
        for (const n of nodes) visit(n);
        let idx = 0;
        return { nextNode: () => (idx < accepted.length ? accepted[idx++] : null) };
      }
    });
    const katexOnlyContainer = {
      textContent: 'The subgroup generated by x is free.',
      children: [mathProseP],
      ownerDocument: makeWalkerDoc([mathProseP]),
      querySelector: () => null,
      querySelectorAll: () => []
    };
    assert(
      doc.hasForeignContent(katexOnlyContainer) === false,
      'hasGeneratedByBadge must reject .katex subtrees and allow math prose'
    );

    const realBadge = {
      tagName: 'DIV',
      classList: { contains: () => false },
      children: [],
      textContent: 'Generated by GPT-5'
    };
    const badgeContainer = {
      textContent: 'The subgroup generated by x is free.\nGenerated by GPT-5',
      children: [mathProseP, realBadge],
      ownerDocument: makeWalkerDoc([mathProseP, realBadge]),
      querySelector: () => null,
      querySelectorAll: () => []
    };
    assert(
      doc.hasForeignContent(badgeContainer) === true,
      'hasGeneratedByBadge must still catch standalone badges via TreeWalker'
    );
  } finally {
    globalThis.NodeFilter = prevNodeFilter;
  }

  // Lazy anchor check in isDocEligible stops as soon as the first prose chunk matches.
  let compactCalls = 0;
  const origCompact = globalThis.ELMMathFixerFull.compactProse;
  globalThis.ELMMathFixerFull.compactProse = (text) => {
    compactCalls++;
    return origCompact(text);
  };
  try {
    const rawMany = '这是一段足够长的首段锚点中文正文内容甲乙丙丁 $a_1$ 第二段也很长的内容戊己庚辛壬癸 $a_2$ 第三段继续很长的内容子丑寅卯辰巳 $a_3$。';
    const fakeContainer = {
      isConnected: true,
      children: [],
      textContent: '这是一段足够长的首段锚点中文正文内容甲乙丙丁 a1 第二段也很长的内容戊己庚辛壬癸 a2 第三段继续很长的内容子丑寅卯辰巳 a3。',
      querySelector: () => null,
      querySelectorAll: () => []
    };
    assert(doc.isDocEligible(fakeContainer, rawMany) === true, 'isDocEligible should match on first prose chunk');
    assert(compactCalls === 1, `isDocEligible should check anchors lazily (expected 1 compactProse call, got ${compactCalls})`);
  } finally {
    globalThis.ELMMathFixerFull.compactProse = origCompact;
  }
  passed++;
}

console.log(`Full-doc tests passed: ${passed} cases.`);
