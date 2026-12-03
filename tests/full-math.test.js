// Full-mode raw splitting (node-only, no browser): segmentation must come
// from the raw ground truth, never from damaged DOM parity.
// Standalone: node tests/full-math.test.js
const path = require('path');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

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

// 13. Blockquote multiline display math strips leading `> ` markers from body.
{
  const quoted = maths('> Suppose:\n> $$\n> E = mc^2\n> $$');
  assert(quoted.length === 1 && !quoted[0].body.includes('>') && quoted[0].body.trim() === 'E = mc^2',
    `blockquote marker leaked into display math body: ${JSON.stringify(quoted)}`);
}

console.log('Full-math tests passed: splitRaw segmentation is raw-faithful.');
