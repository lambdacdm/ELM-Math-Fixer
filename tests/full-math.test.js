// Full-mode raw splitting (node-only, no browser): segmentation must come
// from the raw ground truth, never from damaged DOM parity.
// Standalone: node tests/full-math.test.js
const path = require('path');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

require(path.join(__dirname, '..', 'math-core.js'));
require(path.join(__dirname, '..', 'full-math.js'));
const full = globalThis.ELMMathFixerFull;
assert(full, 'ELMMathFixerFull did not load');

const maths = (raw) => full.splitRaw(raw).items.filter((item) => item.kind === 'math');

// 1. Display + inline extraction with bodies and modes.
{
  const found = maths('公式 $$x_1 + y$$ 结束 $z_2$ 尾');
  assert(found.length === 2, `expected 2 math segments, got ${found.length}`);
  assert(found[0].display === true && found[0].body === 'x_1 + y', `bad display body: ${found[0].body}`);
  assert(found[1].display === false && found[1].body === 'z_2', `bad inline body: ${found[1].body}`);
}

// 2. Currency is prose, not math.
{
  assert(maths('价格是 $5 很好').length === 0, 'currency $5 was treated as math');
  assert(maths('共 $1,000 元整').length === 0, 'currency $1,000 was treated as math');
}

// 3. Fenced code is skipped for math but recorded for text-only fixes.
{
  const { items, fences } = full.splitRaw('```latex\n\\frac{a}{b}\n```\n正文 $x$ 结束');
  assert(fences.length === 1 && fences[0].lang === 'latex', 'fence was not recorded');
  assert(fences[0].body.includes('\\frac'), 'fence body lost');
  const mathCount = items.filter((item) => item.kind === 'math').length;
  assert(mathCount === 1, `fence math leaked into segments: ${mathCount}`);
}

// 4. Bracket delimiters.
{
  const found = maths('看 \\[a_1\\] 和 \\(b_2\\) 结束');
  assert(found.length === 2, `expected 2 bracket segments, got ${found.length}`);
  assert(found[0].display === true && found[1].display === false, 'bracket display flags wrong');
}

// 5. Escaped dollars are prose.
{
  assert(maths('成本 \\$5 元 $x$ 好').length === 1, 'escaped dollar was treated as math');
}

// 6. Digit-follow guard ($1$2 is not a formula pair).
{
  assert(maths('编号 $1$2 结束').length === 0, '$1$2 was treated as math');
}

// 7. Prose anchors: long runs qualify, short fragments do not.
{
  const { items } = full.splitRaw('中文指纹测试甲乙丙丁散文前缀内容 $L_n(z_1)$ 好');
  const anchors = full.computeAnchors(items);
  assert(anchors.length >= 1, 'long CJK prose did not produce an anchor');
  assert(full.compactProse('好').length < full.MIN_ANCHOR_COMPACT, 'short prose wrongly qualifies');
  assert(full.compactProse('中 文 指纹').length === 4, 'compactProse whitespace stripping wrong');
}

// 8. Unterminated fence swallows the rest (no math leaks from code).
{
  const { items } = full.splitRaw('正文 $x$ 前 ```python\n$y$ + $z$');
  const bodies = items.filter((item) => item.kind === 'math').map((item) => item.body);
  assert(bodies.length === 1 && bodies[0] === 'x', `unterminated fence leaked: ${bodies}`);
}

// 9. Markdown-stripped anchors match rendered DOM textContent.
{
  assert(
    full.compactProse('### 1. **核心定理**\n对于任意 ') === '1.核心定理对于任意',
    `heading+bold compactProse wrong: ${full.compactProse('### 1. **核心定理**\n对于任意 ')}`
  );
  assert(
    full.compactProse('- **第一步**：计算 ') === '第一步：计算',
    `bullet+bold compactProse wrong: ${full.compactProse('- **第一步**：计算 ')}`
  );
  assert(
    full.compactProse('1. **证明**：由于 ') === '证明：由于',
    `ordered list compactProse wrong: ${full.compactProse('1. **证明**：由于 ')}`
  );
  assert(
    full.compactProse('> 引用测试') === '引用测试',
    `blockquote compactProse wrong: ${full.compactProse('> 引用测试')}`
  );
  assert(
    full.compactProse('参见[文档](https://example.com)说明') === '参见文档说明',
    `link compactProse wrong: ${full.compactProse('参见[文档](https://example.com)说明')}`
  );
  assert(
    full.compactProse('**当 ') === '当' && full.compactProse(' 时，无解。**') === '时，无解。',
    `cross-math bold compactProse wrong: ${full.compactProse('**当 ')} / ${full.compactProse(' 时，无解。**')}`
  );
}

// 10. hasNonEmptyProse distinguishes pure math from mixed prose+math.
{
  const { hasNonEmptyProse } = full._debug;
  assert(
    hasNonEmptyProse(full.splitRaw('$$a + b$$\n\n$$c + d$$').items) === false,
    'pure-math items wrongly reported non-empty prose'
  );
  const mixed = full.splitRaw('中文指纹测试甲乙丙丁前缀 $x_1$ 短文字 $y_1$ 中文指纹测试甲乙丙丁后缀').items;
  assert(hasNonEmptyProse(mixed) === true, 'mixed items failed to report non-empty prose');
  assert(
    hasNonEmptyProse(mixed, 0, mixed.length - 1) === true,
    'sub-range containing short prose failed to report non-empty prose'
  );
  const adjacentMath = full.splitRaw('前缀长文测试甲乙丙丁 $x_1$\n$y_1$ 后缀长文测试甲乙丙丁').items;
  assert(
    hasNonEmptyProse(adjacentMath, 0, adjacentMath.length - 1) === false,
    'whitespace-only sub-range wrongly reported non-empty prose'
  );
}

// 11. Numeric inline math ($0$, $1$) must not be rejected as currency,
// while stray price prefixes ($5 ... $x$) stay prose.
{
  const ihara = '核心是：**绕 $0$ 的生成元直接取 cyclotomic 次幂；绕 $1$ 的生成元除了取同样的次幂，还要做一次共轭。** 这次共轭正是 full $U$ 和 $U_{\\mathrm{PL}}$ 的区别。';
  const bodies = maths(ihara).map((item) => item.body);
  assert(
    JSON.stringify(bodies) === JSON.stringify(['0', '1', 'U', 'U_{\\mathrm{PL}}']),
    `numeric inline math parity flipped: ${JSON.stringify(bodies)}`
  );
  assert(maths('Tickets $5 and $10.').length === 0, 'two currency prices wrongly rendered as math');
  const cnPrice = maths('价格是 $5，公式 $x$ 成立').map((item) => item.body);
  assert(JSON.stringify(cnPrice) === JSON.stringify(['x']), `CN price prefix leaked: ${JSON.stringify(cnPrice)}`);
  const enPrice = maths('It costs $5 when $x=1$').map((item) => item.body);
  assert(JSON.stringify(enPrice) === JSON.stringify(['x=1']), `EN price prefix leaked: ${JSON.stringify(enPrice)}`);
}

// 12. Fenced code blocks with symbols (c++) or tildes (~~~) do not swallow trailing math.
{
  const cpp = full.splitRaw('```c++\nint x = 1;\n```\nMath $x_1$ end.');
  assert(cpp.fences.length === 1 && cpp.fences[0].lang === 'c++', `c++ fence missed: ${JSON.stringify(cpp.fences)}`);
  const cppMath = cpp.items.filter((item) => item.kind === 'math').map((item) => item.body);
  assert(JSON.stringify(cppMath) === JSON.stringify(['x_1']), `c++ fence swallowed math: ${JSON.stringify(cppMath)}`);

  const tilde = full.splitRaw('~~~python\nx = "$not_math$"\n~~~\nReal $a_1$ end.');
  assert(tilde.fences.length === 1 && tilde.fences[0].lang === 'python', `tilde fence missed: ${JSON.stringify(tilde.fences)}`);
  const tildeMath = tilde.items.filter((item) => item.kind === 'math').map((item) => item.body);
  assert(JSON.stringify(tildeMath) === JSON.stringify(['a_1']), `tilde fence leaked math: ${JSON.stringify(tildeMath)}`);
}

// 13. Blockquote multiline display math strips leading `> ` markers from body and text.
{
  const quoted = maths('> Suppose:\n> $$\n> E = mc^2\n> $$');
  assert(
    quoted.length === 1 &&
      !quoted[0].body.includes('>') &&
      !quoted[0].text.includes('>') &&
      quoted[0].body.trim() === 'E = mc^2',
    `blockquote marker leaked into display math body/text: ${JSON.stringify(quoted)}`
  );
}

// 14. FM2: Fences with space-separated info strings, longer closing fences, and blockquotes.
{
  const spaced = full.splitRaw('```python title="a.py"\nx = "$not_math$"\n```\nAfter $a_1$ end.');
  assert(spaced.fences.length === 1 && spaced.fences[0].lang === 'python', `spaced info fence missed: ${JSON.stringify(spaced.fences)}`);
  const spacedMath = spaced.items.filter((i) => i.kind === 'math').map((i) => i.body);
  assert(JSON.stringify(spacedMath) === JSON.stringify(['a_1']), `spaced info fence swallowed math: ${JSON.stringify(spacedMath)}`);

  const longerClose = full.splitRaw('```js\nconst a = 1;\n````\nTail $b_1$.');
  assert(longerClose.fences.length === 1 && longerClose.fences[0].body === 'const a = 1;', `longer close leaked backtick: ${JSON.stringify(longerClose.fences)}`);

  const quotedFence = full.splitRaw('> ```py\n> x = "$fake$"\n> ```\n\nReal $c_1$.');
  assert(quotedFence.fences.length === 1 && quotedFence.fences[0].body === 'x = "$fake$"', `quoted fence kept >: ${JSON.stringify(quotedFence.fences)}`);
  assert(JSON.stringify(quotedFence.items.filter((i) => i.kind === 'math').map((i) => i.body)) === JSON.stringify(['c_1']), 'quoted fence swallowed math');
}

// 15. FM6: Multi-backtick & escaped-backtick masking, \$ inside math, currency guard, and empty delimiters.
{
  const multiCode = maths('Code `` `$fake$` `` and real $x_1$ end.');
  assert(JSON.stringify(multiCode.map((i) => i.body)) === JSON.stringify(['x_1']), `multi-backtick code leaked: ${JSON.stringify(multiCode)}`);

  const escapedTick = maths('Literal \\` then $y_1$ then `code` end.');
  assert(JSON.stringify(escapedTick.map((i) => i.body)) === JSON.stringify(['y_1']), `escaped backtick masked real math: ${JSON.stringify(escapedTick)}`);

  const escapedDollarInMath = maths('Price formula $a + \\$5 + b$ end.');
  assert(JSON.stringify(escapedDollarInMath.map((i) => i.body)) === JSON.stringify(['a + \\$5 + b']), `escaped $ inside math broke segment: ${JSON.stringify(escapedDollarInMath)}`);

  const parenPrice = maths('Costs $5 ($z_1$) today.');
  assert(JSON.stringify(parenPrice.map((i) => i.body)) === JSON.stringify(['z_1']), `currency guard missed $5 ($z_1$): ${JSON.stringify(parenPrice)}`);

  assert(maths('Empty $$$$ and \\[\\] and \\(\\) end.').length === 0, 'empty math delimiters were accepted');
}

// 16. FM5 & FM8: Strict monotonic anchor filter and code-block matching ignoring copy buttons.
{
  const filtered = full._debug.filterMonotonicAnchors([
    { itemIndex: 0, startVirtual: 0, endVirtual: 10 },
    { itemIndex: 1, startVirtual: 50, endVirtual: 60 },
    { itemIndex: 2, startVirtual: 20, endVirtual: 30 },
    { itemIndex: 3, startVirtual: 40, endVirtual: 45 }
  ]);
  for (let k = 1; k < filtered.length; k++) {
    assert(filtered[k].startVirtual >= filtered[k - 1].endVirtual, `non-monotonic anchors survived: ${JSON.stringify(filtered)}`);
  }
  assert(filtered.length === 3, `expected LIS length 3, got ${JSON.stringify(filtered)}`);

  const preEl = {
    textContent: 'Copyx = 1',
    closest: () => null,
    querySelector: (sel) => (sel === 'code' ? { textContent: 'x = 1' } : null)
  };
  const containerMock = {
    querySelectorAll: (sel) => (sel === 'pre' ? [preEl] : [])
  };
  const { items, fences } = full.splitRaw('```python\nx = 1\n```\nNext.');
  const matched = full._debug.matchCodeBlocks(containerMock, fences, items);
  assert(matched.length === 1 && matched[0].fence.lang === 'python', `matchCodeBlocks failed to use <code> or non-fixable lang: ${JSON.stringify(matched)}`);
}

// 17. R4: Mid-line blockquote fence respects quoteDepth, and stray ~~~word does not swallow doc.
{
  const quoteMid = maths('> prose ```python\n> print(1)\n> ```\nAfter $y_2$ end.');
  assert(JSON.stringify(quoteMid.map((i) => i.body)) === JSON.stringify(['y_2']), `blockquote mid-line fence swallowed prose: ${JSON.stringify(quoteMid)}`);

  const strayTilde = maths('Operator ~~~not\nFormula $z_3$ end.');
  assert(JSON.stringify(strayTilde.map((i) => i.body)) === JSON.stringify(['z_3']), `stray ~~~word swallowed formula: ${JSON.stringify(strayTilde)}`);
}

// 18. Batch 4B: MM1 (LaTeX ``...'' quotes in math), MM2 (multi-line code span + boundary stop),
// MM7c (blockquote depth-bounded strip), MM7d (\[...\] / \(...\) backslash-aware scan).
{
  const latexQuotes = maths('$x = \\text{``yes\'\'}$ and $y = \\text{``no\'\'}$');
  assert(
    JSON.stringify(latexQuotes.map((i) => i.body)) === JSON.stringify(['x = \\text{``yes\'\'}', 'y = \\text{``no\'\'}']),
    `MM1 LaTeX quotes paired across formulas: ${JSON.stringify(latexQuotes)}`
  );
  const codeAndPrice = maths('Code `` `$x$` `` and Price $5 and code `$x$` end. Wait: $z_1$.');
  assert(
    JSON.stringify(codeAndPrice.map((i) => i.body)) === JSON.stringify(['z_1']),
    `MM1 regressed code/price masking: ${JSON.stringify(codeAndPrice)}`
  );

  const multilineCode = maths('See `line1\n$fake$` then $w_1$ end.');
  assert(
    JSON.stringify(multilineCode.map((i) => i.body)) === JSON.stringify(['w_1']),
    `MM2 multi-line code span leaked math: ${JSON.stringify(multilineCode)}`
  );
  const strayTickBoundary = maths('Stray `tick\n# Heading $h_1$\nTail $t_1$');
  assert(
    JSON.stringify(strayTickBoundary.map((i) => i.body)) === JSON.stringify(['h_1', 't_1']),
    `MM2 stray backtick crossed heading boundary: ${JSON.stringify(strayTickBoundary)}`
  );

  const quotedDisplay = maths('> $$\n> \\begin{cases} x, & \\text{if } > b \\\\\n> > 0 & \\text{else} \\end{cases}\n> $$');
  assert(
    quotedDisplay.length === 1 && quotedDisplay[0].body.includes('\n> 0'),
    `MM7c over-stripped nested > inside blockquote math: ${JSON.stringify(quotedDisplay)}`
  );

  const bracketSlash = maths('\\[ a \\\\] + b \\] and \\( c \\\\) + d \\)');
  assert(
    JSON.stringify(bracketSlash.map((i) => i.body)) === JSON.stringify([' a \\\\] + b ', ' c \\\\) + d ']),
    `MM7d backslash before bracket prematurely closed math: ${JSON.stringify(bracketSlash)}`
  );
}

// 19. Fast-path segmentation invariants: empty string, plain prose with inline ticks/tildes,
// and tilde fences without backticks must preserve exact item shapes.
{
  const empty = full.splitRaw('');
  assert(
    Array.isArray(empty.items) && empty.items.length === 0 && empty.fences.length === 0,
    `splitRaw('') must return empty items/fences: ${JSON.stringify(empty)}`
  );

  const plainText = 'Plain prose with ~~strike~~ and `ident` and ~5 only.';
  const plain = full.splitRaw(plainText);
  assert(
    plain.fences.length === 0 &&
    plain.items.length === 1 &&
    plain.items[0].kind === 'prose' &&
    plain.items[0].text === plainText &&
    plain.items[0].start === 0 &&
    plain.items[0].end === plainText.length,
    `splitRaw plain prose fast-path changed item shape: ${JSON.stringify(plain)}`
  );

  const tildeFence = full.splitRaw('Lead\n~~~tex\n\\alpha\n~~~\nTail \\(x\\)');
  assert(
    tildeFence.fences.length === 1 &&
    tildeFence.fences[0].lang === 'tex' &&
    tildeFence.items.filter((i) => i.kind === 'math').length === 1,
    `splitRaw tilde fence fast-path failed: ${JSON.stringify(tildeFence)}`
  );
}

console.log('Full-math tests passed: splitRaw segmentation is raw-faithful.');
