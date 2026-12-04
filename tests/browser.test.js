const { chromium } = require('playwright-core');
const {
  findChrome,
  assert,
  loadContentScripts
} = require('./helpers/browser-harness');

async function runMathRepairTests(browser) {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
    <main>
      <section class="markdown" id="setext-case">
        <h1>$$ \dim \operatorname{Hom}_G(\chi,M_n)</h1>
        <p>\dim \chi^{\,c=(-1)^{n-1}}, $$</p>
      </section>
      <section class="markdown" id="h1-multiline-equals-case">
        <h1>$$
E_2=
\operatorname{Ext}^1(\mathbb Q(0),\mathbb Q(2))
\simeq
K_3(\mathbb Z[1/6])\otimes\mathbb Q</h1>
        <p>$$</p>
      </section>
      <section class="markdown" id="setext-chain-case">
        <h1>$$A</h1>
        <h2>B</h2>
        <p>C$$</p>
      </section>
      <section class="markdown" id="setext-empty-list-case">
        <h1>$$A</h1>
        <h1>B</h1>
        <ol start="2"><li></li></ol>
        <p>$$</p>
      </section>
      <section class="markdown" id="split-marker-case">
        <h1>$$
f_M(\\eta_{\\fp})</h1>
        <ul><li></li></ul>
        <p>\\exp_{\\mathrm{BK}}^{-1}(M_{\\fp}).
$$</p>
      </section>
      <section class="markdown" id="setext-subscript-case">
        <h1>$$ X(\\mathbb Z_p)<em>{S,\\Pi</em>{\\mathrm{orb}}}</h1>
        <p>X(\\mathbb Z_p)_{S,\\PL^\\sigma}. $$</p>
      </section>
      <section class="markdown" id="setext-substack-case">
        <h1>$$
H_n</h1>
        <p>\\#
\\bigcup_{k=1}^4
\\ \\bigcup_{\\substack{a\\bmod q\\\\a\\text{ odd}}}
\\operatorname{Orb}<em>{S_3}(u</em>{k,a}).
$$</p>
      </section>
      <section class="markdown" id="setext-double-h1-case">
        <h1>$$
N_{K/\\mathbb Q}(\\pi_a)</h1><h1>N_{K/\\mathbb Q}(1-4\\zeta_q^a)</h1><p>l.
$$</p>
      </section>
      <section class="markdown" id="setext-eaten-paren-case">
        <h1>$$
P_w(\\chi)</h1>
        <p>\\sum_{\\substack{a\\bmod w\\\\(a,w)=1}}
\\overline{\\chi_0(a)}
L_n(\\eta^a).
$$</p>
      </section>
      <section class="markdown" id="substack-eaten-paren-intact-case">
        <p>$$ P_w(\\chi)=\\sum_{\\substack{a\\bmod w\\\\(a,w)=1}} \\overline{\\chi_0(a)} L_n(\\eta^a). $$</p>
      </section>
      <section class="markdown" id="setext-eaten-bracket-case">
        <h1>[
X(\\mathcal O_{K,S})</h1><p>{\\lambda\\in K\\setminus{0,1}:\\lambda,;1-\\lambda\\in \\mathcal O_{K,S}^{\\times}}.
]</p>
      </section>
      <section class="markdown" id="setext-eaten-bracket-prose-case">
        <h1>[Note</h1><p>misc.]</p>
      </section>
      <section class="markdown" id="setext-eaten-bracket-citation-case">
        <h1>[ref](url</h1><p>x)]</p>
      </section>
      <section class="markdown" id="setext-eaten-bracket-env-case">
        <h1>[
\\begin{matrix}</h1><p>1&amp;2 \\\\ 3&amp;4 \\end{matrix}
]</p>
      </section>
      <section class="markdown" id="setext-eaten-bracket-sqrt-case">
        <p>[
\\sqrt[2^k]{x+y}
]</p>
      </section>
      <section class="markdown" id="setext-eaten-bracket-underbrace-case">
        <p>[
\\underbrace{a+b+c}_{3}
]</p>
      </section>
      <section class="markdown" id="setext-eaten-bracket-def-case">
        <p>[
\\begin{subarray}{c} a \\ b \\end{subarray}
]</p>
      </section>
      <section class="markdown" id="eaten-inline-positive-case">
        <p>令 (\\zeta=\\zeta_{2^n})，并把 (X=\\mathbb P^1\\setminus{0,1,\\infty}) 用仿射坐标 (\\lambda) 表示。则</p>
      </section>
      <section class="markdown" id="eaten-inline-single-case">
        <p>这给出 (\\lambda) 的唯一性。</p>
      </section>
      <section class="markdown" id="eaten-inline-prose-case">
        <p>（注：(1)——见 (a,b) 与 (n+1)，还有 (0,1] 区间）</p>
      </section>
      <section class="markdown" id="eaten-inline-unbalanced-case">
        <p>((\\lambda) 未配对</p>
      </section>
      <section class="markdown" id="eaten-inline-unknown-case">
        <p>考虑 (Z=\\Zcc_p^{\\mathrm{orb}}) 是一般环。</p>
      </section>
      <markdown id="real-message-case">
        <p>令 (\\zeta=\\zeta_{2^n})，并把 (X=\\mathbb P^1\\setminus{0,1,\\infty}) 用仿射坐标 (\\lambda) 表示。则</p>
        <h1>[
X(\\mathcal O_{K,S})</h1>
        <p>{\\lambda\\in K\\setminus{0,1}:\\lambda,;1-\\lambda\\in \\mathcal O_{K,S}^{\\times}}.
]</p>
        <p>Siksek–Visser 的构造给出：若</p>
        <p>[
l=2^{2^n}+1
]</p>
        <p>是素数，且 (K=\\mathbb Q(\\zeta_{2^n}))，(S) 为 (K) 中位于 (2) 和 (l) 上方的素理想集合，则对每个奇数 (a) 模 (2^n)，即 (a\\in(\\mathbb Z/2^n\\mathbb Z)^\\times)，点</p>
        <p>[
\\lambda_a=-4\\zeta_{2^n}^{,a}
]</p>
        <p>属于 (X(\\mathcal O_{K,S}))。原因是</p>
        <p>[
\\lambda_a=-4\\zeta_{2^n}^{,a}
]</p>
        <p>只在 (2) 上有分母/零点，而</p>
        <p>[
1-\\lambda_a=1+4\\zeta_{2^n}^{,a}
]</p>
        <p>的范数为</p>
        <p>[
N_{K/\\mathbb Q}(1+4\\zeta_{2^n}^{,a})=2^{2^n}+1=l,
]</p>
        <p>所以它只在 (l) 上方的素理想处有零点。因此 (\\lambda_a) 和 (1-\\lambda_a) 都是 (S)-单位。</p>
        <p>此外，由于 (X) 的自同构群会置换 (0,1,\\infty)，还可得到每个 (\\lambda_a) 的六个等价点。因此 (X(\\mathcal O_{K,S})) 至少包含</p>
        <p>[
\\bigcup_{a\\in(\\mathbb Z/2^n\\mathbb Z)^\\times}
\\left{
-4\\zeta^a,;
1+4\\zeta^a,;
-\\frac{1}{4\\zeta^a},;
\\frac{1}{1+4\\zeta^a},;
\\frac{4\\zeta^a}{1+4\\zeta^a},;
\\frac{1+4\\zeta^a}{4\\zeta^a}
\\right},
]</p>
        <p>其中 (\\zeta=\\zeta_{2^n})。</p>
        <p>特别地，对 (n\\ge 2)，这给出至少</p>
        <p>[
6\\varphi(2^n)=6\\cdot 2^{n-1}=3\\cdot 2^n
]</p>
        <p>个显式的 (P)-整点。</p>
      </markdown>
      <section class="markdown" id="setext-eaten-bracket-single-negative-case">
        <p>[1]</p>
        <p>[Note]</p>
      </section>
      <section class="markdown" id="setext-invalid-case">
        <h1>$$ \\frac{a</h1>
        <p>b$$</p>
      </section>
      <section class="markdown" id="escaped-layer-case">
        <h2>$$ \\\\lambda_{n,m} := \\\\frac{1}{c_m} \\\\left(a</h2>
        <p>\\\\sum_{\\\\substack{r&lt;n\\\\\\\\ r\\\\equiv m\\\\,(\\\\mathrm{mod}\\\\,2)}} b_r \\\\right) $$</p>
      </section>
      <section class="markdown" id="split-case">
        <p>$$x +</p>
        <p>y$$</p>
      </section>
      <div id="alignment-outer" style="align-items:flex-start;display:flex;flex-direction:column;width:800px">
        <div class="markdown-container" id="alignment-container">
          <div class="markdown" id="alignment-markdown">
            <markdown id="alignment-case">
              <p>$$u +</p>
              <p>v$$</p>
            </markdown>
          </div>
        </div>
      </div>
      <section class="markdown" id="nonadjacent-case">
        <p>$$A</p>
        <div><p>B$$</p></div>
      </section>
      <section class="markdown" id="paragraph-heading-case">
        <p>$$A</p>
        <h2>B</h2>
        <p>C$$</p>
      </section>
      <section class="markdown" id="inline-split-heading-case">
        <h1>哦，我有几个问题。有
$ \\operatorname{per}_{\\mathfrak p}
\\left(
I^C(0;\\epsilon,{0}^{n-1};1)
\\right)</h1>
        <p>-\\operatorname{Li}<em>n^{\\mathfrak p}(\\epsilon^{-1}).$】。这是在论文的哪里？在 n 是奇数的时候，你给出了\\sigma</em>{n,1}的系数。</p>
      </section>
      <section class="markdown" id="inline-newline-case">
        <p>Formula $L_1 +
M_2$ spans lines.</p>
      </section>
      <section class="markdown" id="bracket-split-case">
        <p>\\[x +</p>
        <p>y\\]</p>
      </section>
      <section class="markdown" id="paren-split-case">
        <p>\\(a +</p>
        <p>b\\)</p>
      </section>
      <section class="markdown" id="bracket-nonadjacent-case">
        <p>\\[A</p>
        <div><p>B\\]</p></div>
      </section>
      <section class="markdown" id="native-split-case">
        <li>
          <h1><span class="elm-math-rescued-text" data-raw-text="对于扩张
$$
M\in \\Ext^1_{\\MT(\\mathcal O_{K,S})}(\\mathbb Q(0),\\mathbb Q(n)),\\qquad n\\ge 1,
$$
相应的矩阵系数函数 ">对于扩张
<span><span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><mrow><mtext>M</mtext></mrow><annotation encoding="application/x-tex">M\in \\Ext^1_{\\MT(\\mathcal O_{K,S})}(\\mathbb Q(0),\\mathbb Q(n)),\\qquad n\\ge 1,</annotation></semantics></math></span></span></span></span>
相应的矩阵系数函数 </span><span><span class="katex"><span class="katex-mathml"><math><semantics><mrow><mtext>f</mtext></mrow><annotation encoding="application/x-tex">f_M\\in A(Z)</annotation></semantics></math></span></span></span> 满足
$$
f_M(\\eta_{\\fp}^{\\ur})</h1>
\\exp_{\\mathrm{BK}}^{-1}(M_{\\fp})\\in K_{\\fp}.
$$
        </li>
      </section>
      <section class="markdown" id="setext-matrix-amp-case">
        <p>$$ \\rho_{E,\\ell}(G_{\\mathbb Q}) \\subseteq \\left\\{ \\begin{pmatrix}</p>
        <li>&amp; *\\\\ 0 &amp; * \\end{pmatrix} \\right\\}. $$</li>
      </section>
      <section class="markdown" id="single-line-cases">
        <p id="valid-inline">For $x_1$.</p>
        <p id="inline-spacing">is the $x_1=e_1$ coordinate and</p>
        <ul><li id="link-spacing"><a href="https://example.com">number theory - Primitive $p^n$-th root of unity</a></li></ul>
        <ul><li id="native-link-spacing"><a href="https://example.com">number theory - Primitive <span class="katex">pⁿ</span>-th root of unity</a></li></ul>
        <p id="native-paired-braces">Set <span class="katex"><annotation encoding="application/x-tex">S=\\\\{(\\mathfrak{p})\\\\}</annotation></span>.</p>
        <p id="native-multiline-braces"><span class="katex"><annotation encoding="application/x-tex">\\begin{aligned}a\\\\{b\\\\}\\end{aligned}</annotation></span></p>
        <h2 id="mispaired-native">The function $L_2<span><span class="katex" data-copytex-latex=" and the key "><annotation encoding="application/x-tex"> and the key </annotation></span></span>p$-adic fact</h2>
        <p id="mispaired-native-chain">Let $L_2<span><span class="katex"><annotation encoding="application/x-tex"> be a function, </annotation></span></span>z_1<span><span class="katex"><annotation encoding="application/x-tex"> is a point, and </annotation></span></span>p$ is prime.</p>
        <p id="mispaired-native-word">The numbers $1-\\zeta<span><span class="katex"><annotation encoding="application/x-tex">and</annotation></span></span>1-\\eta$ are units.</p>
        <p id="mispaired-native-symbol">Symbols $A<span><span class="katex"><annotation encoding="application/x-tex">B</annotation></span></span>C$.</p>
        <ul><li id="mispaired-native-multiple">First $x<span><span class="katex"><annotation encoding="application/x-tex"> plus prose </annotation></span></span>y$. <strong>Cases (1), (2), and (3).</strong> Second $a<span><span class="katex"><annotation encoding="application/x-tex"> more prose </annotation></span></span>b$.</li></ul>
        <ul><li id="mixed-valid-and-mispaired"><strong>$w=-1$</strong>: Gives $1-w=2$. Also $A<span><span class="katex"><annotation encoding="application/x-tex">and</annotation></span></span>B$.</li></ul>
        <p id="mixed-emphasis-inline">Since <span class="katex"><annotation encoding="application/x-tex">n\\geq2</annotation></span>, we have <span class="katex"><annotation encoding="application/x-tex">c&gt;1</annotation></span>, and hence $ \\operatorname{Li}<em>n^{\\mathfrak u}(\\xi)\\in V</em>{pr} $. This proves <span class="katex"><annotation encoding="application/x-tex">V_r\\subseteq V_{pr}</annotation></span>.</p>
        <p id="mixed-emphasis-negative">Before $ f<em>\\left(x</em> $ after <span class="katex"><annotation encoding="application/x-tex">m</annotation></span>.</p>
        <p id="mixed-emphasis-crossing">Since <span class="katex"><annotation encoding="application/x-tex">m</annotation></span> is <span class="katex"><annotation encoding="application/x-tex">\\mu_m</annotation></span>, the $ \\operatorname{Li}<em>n^{\\mathfrak u}(\\xi) $, with <span class="katex"><annotation encoding="application/x-tex">\\xi</annotation></span> a primitive <span class="katex"><annotation encoding="application/x-tex">r</annotation></span>-th root, and $ E_n(Z)=\\sum</em>{r\\mid m}V_r $.</p>
        <p id="mixed-emphasis-prose">At $x$, <em>italic</em>, and at $y$.</p>
        <p id="mispaired-native-unknown">Because $K<span><span class="katex"><annotation encoding="application/x-tex">is a field and</annotation></span></span>\\cO_K^\\times$ is used. Before $1-w=2$.</p>
        <p id="normal-native">A normal <span class="katex"><annotation encoding="application/x-tex">x+1</annotation></span> formula.</p>
        <p id="currency">Tickets cost $5 and $10.</p>
        <p id="unmatched">The price is $5.</p>
        <p id="subscript">$L<em>n(z</em>1)$</p>
        <p id="prose-strong"><strong>Important prose</strong> remains bold.</p>
        <p id="code-math"><code>$a_1$</code></p>
        <p id="known-double">$\\\\alpha + 1$</p>
        <p id="unknown-double">$\\\\notARealCommand + 1$</p>
        <p id="unknown-double-braces">\${\\\\fp}$</p>
        <p id="unknown-command-math">With $U_S^{\\MT}$ and $1-\\zeta$.</p>
      </section>
      <section class="markdown" id="table-cases">
        <table><tbody>
          <tr><td id="td-em-backslash"></td></tr>
          <tr><td id="td-em-amp"></td></tr>
          <tr><td id="td-flush-em"></td></tr>
        </tbody></table>
      </section>
      <section class="markdown" id="crossing-display-inline-case"></section>
      <section class="markdown" id="crossing-prose-negative-case"></section>
      <section class="markdown" id="crossing-real-operator-case"></section>
      <section class="markdown" id="br-display-case"><blockquote><p id="br-display-p">把无限维的猜想<br>$$<br>\\operatorname{per}_{p,v}:\\mathcal O(U^{MT})\\to K_v<br>$$<br>的 injectivity，改成有限问题</p></blockquote></section>
      <section class="markdown" id="br-prose-case"><p id="br-prose-p">Line one<br>Line two with $x$ math</p></section>
      <section class="markdown" id="spanning-display-prose-case"><p>No nonzero relation<br>$$<br>x<em>{p,v}: y\n$$<br>was found with </em>test $x$.</p></section>
      <section class="markdown" id="spanning-local-chain-case"></section>
      <section class="markdown" id="code-block-escape-case">
        <pre><code class="language-latex">\\\\[ \\\\frac{\\\\zeta_8^i-1}{\\\\zeta_8^j-1},\\\\qquad 1\\\\leq i\\\\ne j<8, \\\\]</code></pre>
      </section>
      <section class="markdown" id="code-block-plain-case">
        <pre><code>const s = "\\\\[not math\\\\]";</code></pre>
      </section>
      <section class="markdown" id="code-block-mixed-case">
        <pre><code class="language-latex">The $S_3$-action adds $12$ points, since
\\\\[
    \\\\frac{\\\\zeta_8^i-1}{\\\\zeta_8^j-1},\\\\qquad 1\\\\leq i\\\\ne j&lt;8,
\\\\]
are distinct, and give
\\\\[ 24+42+3=69 \\\\]
points, matching \\[ -2+2\\zeta_8 \\].</code></pre>
      </section>
      <section class="markdown" id="code-block-latex-inline">
        <pre><code class="language-latex">The ratio is $\\\\frac{1}{2}$.</code></pre>
      </section>
      <section class="markdown" id="code-block-latex-env">
        <pre><code class="language-latex">\\\\begin{aligned} a &amp;= \\\\frac{1}{2} \\\\\\\\ b &amp;= \\\\frac{3}{4} \\\\end{aligned}</code></pre>
      </section>
      <section class="markdown" id="code-block-text-case">
        <pre><code class="language-text">\\\\frac{1}{2} and \\\\[x\\\\]</code></pre>
      </section>
      <section class="markdown" id="code-block-tex-case">
        <pre><code class="language-tex">\\\\frac{1}{2} \\\\text{ and } \\\\zeta_8</code></pre>
      </section>
      <section class="markdown" id="code-block-latex-clean">
        <pre><code class="language-latex">\\begin{aligned} a &amp;= b \\\\ c &amp;= d \\end{aligned}</code></pre>
      </section>
      <section class="markdown" id="code-block-none-case">
        <pre><code class="language-none">\\begin{lemma}[{\\cite[Lemma~15]{siksek-visser}}]
If $l^m\\nmid n$, then
$$\\\\frac{\\\\sigma_+\\\\Phi_n(\\\\zeta_{l^m})}{\\\\Phi_n(\\\\zeta_{l^m})}=\\\\begin{cases}\\\\zeta_{l^m}^{-\\\\varphi(n)} &amp; n\\\\geq 2,\\
-\\\\zeta_{l^m}^{-1} &amp; n=1\\\\end{cases}.$$
\\end{lemma}</code></pre>
      </section>
      <section class="markdown" id="code-block-none-plain-case">
        <pre><code class="language-none">C:\\\\Users\\\\name\\\\file.txt has no LaTeX. Also \\\\[not math\\\\].</code></pre>
      </section>
      <section class="markdown" id="code-block-doc-case">
        <pre><code class="language-latex">\\documentclass[11pt]{article}
\\usepackage{amsmath}
\\newcommand{\\Q}{\\mathbb Q}
\\title{A}
\\\\author{}
\\\\date{}
\\\\begin{document}
\\\\maketitle
\\\\section{Setup}
Let
\\\\[
K=\\\\Q(\\\\zeta_8),
\\\\]
and let $U_S^{\\\\MT}$ be the unipotent part.
\\\\begin{lemma}
For the depth-one basis, one has
\\\\[
\\\\sigma_+^* b_n^\\\\alpha=(-1)^{n+1}b_n^\\\\alpha,
\\\\]
\\end{lemma}
\\\\end{document}</code></pre>
      </section>
      <section class="markdown" id="incremental-window"></section>
    </main>
  `);
  await page.evaluate(() => {
    const fillCell = (id, beforeEm, emText, afterEm) => {
      const cell = document.getElementById(id);
      cell.textContent = '$ ' + beforeEm;
      const em = document.createElement('em');
      em.textContent = emText;
      cell.appendChild(em);
      cell.appendChild(document.createTextNode(afterEm));
    };
    fillCell('td-em-backslash', '\\begin{pmatrix}1&', '\\\\0&', '\\end{pmatrix} $');
    fillCell('td-em-amp', '\\begin{pmatrix}', '&', '\\\\0&*\\end{pmatrix} $');
    {
      const flush = document.getElementById('td-flush-em');
      flush.textContent = '$';
      const em = document.createElement('em');
      em.textContent = 'x';
      flush.appendChild(em);
      flush.appendChild(document.createTextNode('$'));
    }
    {
      const crossing = document.getElementById('crossing-display-inline-case');
      const p = document.createElement('p');
      p.id = 'cross-display-inline';
      p.innerHTML = 'There tests $$ x<em>{p,v}: y\n$$\nfor group over $ a</em>{K,S} $. After.';
      crossing.appendChild(p);
    }
    {
      const real = document.getElementById('crossing-real-operator-case');
      const p = document.createElement('p');
      p.id = 'cross-real-operator';
      p.innerHTML = 'There tests $$ \\operatorname{per<em>{p,v}:\\mathcal O(U^{MT})\\to K_v\n$$\nfor group over $ \\mathcal O</em>{K,S} $. After.';
      real.appendChild(p);
    }
    {
      const prose = document.getElementById('crossing-prose-negative-case');
      const p = document.createElement('p');
      p.id = 'cross-prose-negative';
      p.innerHTML = 'At start <em>see $x$ notation</em> after.';
      prose.appendChild(p);
    }
    {
      const slc = document.getElementById('spanning-local-chain-case');
      const blockquote = document.createElement('blockquote');
      const p = document.createElement('p');
      p.innerHTML = 'No nonzero relation<br>$$\n\\sum_i c_i\\operatorname{per<em>{p,v}(b_i)=0\n$$\nwas found with </em><span class="elm-math-local-chain" data-raw-text="$ x $ up to $ y $"><span class="elm-math-local-original" style="display:none;">$ x $ up to $ y $</span><span class="elm-math-local-rendered"><span class="katex"><span class="katex-mathml"><math><semantics><mrow><mtext>t</mtext></mrow><annotation encoding="application/x-tex">t</annotation></semantics></math></span></span></span></span> $z$ end.';
      blockquote.appendChild(p);
      slc.appendChild(blockquote);
    }
  });
  await loadContentScripts(page);
  await page.waitForTimeout(800);

  const initial = await page.evaluate(() => {
    const annotation = (selector) =>
      document.querySelector(selector)?.textContent || '';
    return {
      setextRaw: document.querySelector('#setext-case > .elm-math-rescued-block')?.dataset.rawText,
      setextReason: document.querySelector('#setext-case > .elm-math-rescued-block')?.dataset.repairReason,
      h1MultilineBlocks: document.querySelectorAll('#h1-multiline-equals-case > .elm-math-rescued-block').length,
      h1MultilineRendered: document.querySelectorAll('#h1-multiline-equals-case .katex').length,
      h1MultilineRaw: document.querySelector('#h1-multiline-equals-case > .elm-math-rescued-block')?.dataset.rawText,
      setextChainRaw: document.querySelector('#setext-chain-case > .elm-math-rescued-block')?.dataset.rawText,
      setextChainReason: document.querySelector('#setext-chain-case > .elm-math-rescued-block')?.dataset.repairReason,
      setextEmptyListRaw: document.querySelector('#setext-empty-list-case > .elm-math-rescued-block')?.dataset.rawText,
      setextEmptyListRendered: document.querySelectorAll('#setext-empty-list-case > .elm-math-rescued-block .katex').length,
      setextEmptyListVisible: getComputedStyle(document.querySelector('#setext-empty-list-case > ol')).display !== 'none',
      setextSubscriptRaw: document.querySelector('#setext-subscript-case > .elm-math-rescued-block')?.dataset.rawText,
      setextSubscriptRendered: document.querySelectorAll('#setext-subscript-case > .elm-math-rescued-block .katex').length,
      setextSubscriptText: document.querySelector('#setext-subscript-case > .elm-math-rescued-block .katex')?.textContent,
      setextSubstackBlocks: document.querySelectorAll('#setext-substack-case > .elm-math-rescued-block').length,
      setextSubstackRendered: document.querySelectorAll('#setext-substack-case > .elm-math-rescued-block .katex').length,
      setextSubstackRaw: document.querySelector('#setext-substack-case > .elm-math-rescued-block')?.dataset.rawText,
      setextDoubleH1Blocks: document.querySelectorAll('#setext-double-h1-case > .elm-math-rescued-block').length,
      setextDoubleH1Rendered: document.querySelectorAll('#setext-double-h1-case > .elm-math-rescued-block .katex').length,
      setextDoubleH1Raw: document.querySelector('#setext-double-h1-case > .elm-math-rescued-block')?.dataset.rawText,
      setextDoubleH1Reason: document.querySelector('#setext-double-h1-case > .elm-math-rescued-block')?.dataset.repairReason,
      setextEatenParenBlocks: document.querySelectorAll('#setext-eaten-paren-case > .elm-math-rescued-block').length,
      setextEatenParenRendered: document.querySelectorAll('#setext-eaten-paren-case > .elm-math-rescued-block .katex').length,
      setextEatenParenRaw: document.querySelector('#setext-eaten-paren-case > .elm-math-rescued-block')?.dataset.rawText,
      setextEatenParenReason: document.querySelector('#setext-eaten-paren-case > .elm-math-rescued-block')?.dataset.repairReason,
      substackIntactWrapper: document.querySelectorAll('#substack-eaten-paren-intact-case .elm-math-rescued-wrapper').length,
      substackIntactRendered: document.querySelectorAll('#substack-eaten-paren-intact-case .katex').length,
      substackIntactTex: annotation('#substack-eaten-paren-intact-case annotation[encoding="application/x-tex"]'),
      setextEatenBracketBlocks: document.querySelectorAll('#setext-eaten-bracket-case > .elm-math-rescued-block').length,
      setextEatenBracketRendered: document.querySelectorAll('#setext-eaten-bracket-case > .elm-math-rescued-block .katex').length,
      setextEatenBracketRaw: document.querySelector('#setext-eaten-bracket-case > .elm-math-rescued-block')?.dataset.rawText,
      setextEatenBracketReason: document.querySelector('#setext-eaten-bracket-case > .elm-math-rescued-block')?.dataset.repairReason,
      setextEatenBracketProseBlocks: document.querySelectorAll('#setext-eaten-bracket-prose-case > .elm-math-rescued-block').length,
      setextEatenBracketCitationBlocks: document.querySelectorAll('#setext-eaten-bracket-citation-case > .elm-math-rescued-block').length,
      setextEatenBracketEnvBlocks: document.querySelectorAll('#setext-eaten-bracket-env-case > .elm-math-rescued-block').length,
      setextEatenBracketEnvRendered: document.querySelectorAll('#setext-eaten-bracket-env-case > .elm-math-rescued-block .katex').length,
      setextEatenBracketEnvRaw: document.querySelector('#setext-eaten-bracket-env-case > .elm-math-rescued-block')?.dataset.rawText,
      setextEatenBracketSqrtBlocks: document.querySelectorAll('#setext-eaten-bracket-sqrt-case > .elm-math-rescued-block').length,
      setextEatenBracketSqrtRaw: document.querySelector('#setext-eaten-bracket-sqrt-case > .elm-math-rescued-block')?.dataset.rawText,
      setextEatenBracketUbraceBlocks: document.querySelectorAll('#setext-eaten-bracket-underbrace-case > .elm-math-rescued-block').length,
      setextEatenBracketUbraceRaw: document.querySelector('#setext-eaten-bracket-underbrace-case > .elm-math-rescued-block')?.dataset.rawText,
      setextEatenBracketDefBlocks: document.querySelectorAll('#setext-eaten-bracket-def-case > .elm-math-rescued-block').length,
      eatenInlinePositiveKatex: document.querySelectorAll('#eaten-inline-positive-case .katex').length,
      eatenInlinePositiveReason: document.querySelector('#eaten-inline-positive-case .elm-math-rescued-wrapper')?.dataset.repairReason,
      eatenInlineAnnotations: [...document.querySelectorAll('#eaten-inline-positive-case annotation[encoding="application/x-tex"]')].map((a) => a.textContent),
      eatenInlineSingleKatex: document.querySelectorAll('#eaten-inline-single-case .katex').length,
      eatenInlineProseKatex: document.querySelectorAll('#eaten-inline-prose-case .katex').length,
      eatenInlineProseText: document.querySelector('#eaten-inline-prose-case p')?.textContent,
      eatenInlineUnbalancedKatex: document.querySelectorAll('#eaten-inline-unbalanced-case .katex').length,
      realMessageBlocks: document.querySelectorAll('#real-message-case > .elm-math-rescued-block').length,
      realMessageRendered: document.querySelectorAll('#real-message-case > .elm-math-rescued-block .katex').length,
      realMessageRaws: [...document.querySelectorAll('#real-message-case > .elm-math-rescued-block')].map((b) => b.dataset.rawText || ''),
      singleBracketNegativeBlocks: document.querySelectorAll('#setext-eaten-bracket-single-negative-case > .elm-math-rescued-block').length,
      realMessageIntroKatex: document.querySelectorAll('#real-message-case > p:first-of-type .katex').length,
      realMessageIntroAnnotations: [...document.querySelectorAll('#real-message-case > p:first-of-type annotation[encoding="application/x-tex"]')].map((a) => a.textContent),
      setextInvalidBlocks: document.querySelectorAll('#setext-invalid-case > .elm-math-rescued-block').length,
      escapedLayerReason: document.querySelector('#escaped-layer-case > .elm-math-rescued-block')?.dataset.repairReason,
      escapedLayerTex: annotation('#escaped-layer-case annotation[encoding="application/x-tex"]'),
      splitBlocks: document.querySelectorAll('#split-case > .elm-math-rescued-block').length,
      alignment: (() => {
        const container = document.querySelector('#alignment-case');
        const markdownContainer = document.querySelector('#alignment-container');
        const markdown = document.querySelector('#alignment-markdown');
        const outer = document.querySelector('#alignment-outer');
        const block = container.querySelector(':scope > .elm-math-rescued-block');
        const formula = block?.querySelector('.katex');
        const outerRect = outer.getBoundingClientRect();
        const markdownContainerRect = markdownContainer.getBoundingClientRect();
        const markdownRect = markdown.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const blockRect = block?.getBoundingClientRect();
        const formulaRect = formula?.getBoundingClientRect();
        return {
          outerWidth: outerRect.width,
          markdownContainerWidth: markdownContainerRect.width,
          markdownWidth: markdownRect.width,
          containerWidth: containerRect.width,
          blockWidth: blockRect?.width || 0,
          centerDifference: formulaRect && blockRect
            ? Math.abs((formulaRect.left + formulaRect.right) / 2 - (blockRect.left + blockRect.right) / 2)
            : Number.POSITIVE_INFINITY
        };
      })(),
      nonadjacentBlocks: document.querySelectorAll('#nonadjacent-case > .elm-math-rescued-block').length,
      paragraphHeadingBlocks: document.querySelectorAll('#paragraph-heading-case > .elm-math-rescued-block').length,
      inlineSplitBlocks: document.querySelectorAll('#inline-split-heading-case > .elm-math-rescued-block').length,
      inlineSplitKatex: document.querySelectorAll('#inline-split-heading-case .katex').length,
      inlineSplitRaw: document.querySelector('#inline-split-heading-case > .elm-math-rescued-block')?.dataset.rawText,
      inlineNewlineRendered: document.querySelectorAll('#inline-newline-case .katex').length,
      inlineNewlineRaw: document.querySelector('#inline-newline-case .elm-math-rescued-wrapper')?.dataset.rawText,
      unknownMathWrapper: document.querySelectorAll('#unknown-command-math > .elm-math-rescued-wrapper').length,
      unknownMathKatex: document.querySelectorAll('#unknown-command-math .katex').length,
      unknownLocalRaw: document.querySelector('#mispaired-native-unknown > .elm-math-local-chain')?.dataset.rawText,
      unknownLocalMath: document.querySelectorAll('#mispaired-native-unknown .elm-math-local-rendered .katex').length,
      unknownFollowingMath: document.querySelectorAll('#mispaired-native-unknown .elm-math-rescued-text .katex').length,
      eatenInlineUnknownWrapper: document.querySelectorAll('#eaten-inline-unknown-case .elm-math-rescued-wrapper').length,
      redTexts: [...document.querySelectorAll('span')]
        .filter((node) => getComputedStyle(node).color === 'rgb(204, 0, 0)')
        .map((node) => node.textContent)
        .filter((text) => text && text.startsWith('\\')),
      validInlineErrors: document.querySelectorAll('#valid-inline .katex-error').length,
      bracketSplitBlocks: document.querySelectorAll('#bracket-split-case > .elm-math-rescued-block').length,
      bracketSplitKatex: document.querySelectorAll('#bracket-split-case .katex').length,
      parenSplitBlocks: document.querySelectorAll('#paren-split-case > .elm-math-rescued-block').length,
      parenSplitKatex: document.querySelectorAll('#paren-split-case .katex').length,
      bracketNonadjacentBlocks: document.querySelectorAll('#bracket-nonadjacent-case > .elm-math-rescued-block').length,
      nativeSplitBlocks: document.querySelectorAll('#native-split-case .elm-math-rescued-block').length,
      nativeSplitKatex: document.querySelectorAll('#native-split-case .elm-math-rescued-block .katex').length,
      nativeSplitRaw: document.querySelector('#native-split-case .elm-math-rescued-block')?.dataset.rawText,
      nativeSplitHidden: document.querySelectorAll('#native-split-case .elm-math-split-original').length,
      splitMarkerBlocks: document.querySelectorAll('#split-marker-case > .elm-math-rescued-block').length,
      splitMarkerKatex: document.querySelectorAll('#split-marker-case > .elm-math-rescued-block .katex').length,
      splitMarkerHidden: document.querySelectorAll('#split-marker-case .elm-math-split-original').length,
      validInline: document.querySelectorAll('#valid-inline .katex').length,
      inlineSpacingBefore: document.querySelector('#inline-spacing > .elm-math-rescued-wrapper')?.firstChild?.textContent,
      inlineSpacingAfter: document.querySelector('#inline-spacing > .elm-math-rescued-wrapper')?.lastChild?.textContent,
      linkSpacingBefore: document.querySelector('#link-spacing .elm-math-rescued-wrapper a')?.firstChild?.textContent,
      linkSpacingAfter: document.querySelector('#link-spacing .elm-math-rescued-wrapper a')?.lastChild?.textContent,
      nativeLinkSpacer: document.querySelector('#native-link-spacing .elm-math-boundary-space')?.textContent,
      nativeLinkAfter: document.querySelector('#native-link-spacing .katex')?.nextSibling?.textContent,
      nativeBraceTex: annotation('#native-paired-braces .elm-math-native-brace-rendered annotation[encoding="application/x-tex"]'),
      nativeBraceRepairs: document.querySelectorAll('#native-paired-braces > .elm-math-native-brace-repair').length,
      multilineBraceRepairs: document.querySelectorAll('#native-multiline-braces > .elm-math-native-brace-repair').length,
      mispairedNativeRaw: document.querySelector('#mispaired-native > .elm-math-local-chain')?.dataset.rawText,
      mispairedNativeMath: document.querySelectorAll('#mispaired-native > .elm-math-local-chain .elm-math-local-rendered .katex').length,
      mispairedChainRaw: document.querySelector('#mispaired-native-chain > .elm-math-local-chain')?.dataset.rawText,
      mispairedChainMath: document.querySelectorAll('#mispaired-native-chain > .elm-math-local-chain .elm-math-local-rendered .katex').length,
      mispairedWordRaw: document.querySelector('#mispaired-native-word > .elm-math-local-chain')?.dataset.rawText,
      mispairedWordMath: document.querySelectorAll('#mispaired-native-word > .elm-math-local-chain .elm-math-local-rendered .katex').length,
      mispairedSymbolRaw: document.querySelector('#mispaired-native-symbol > .elm-math-local-chain')?.dataset.rawText,
      mispairedSymbolMath: document.querySelectorAll('#mispaired-native-symbol > .elm-math-local-chain .elm-math-local-rendered .katex').length,
      multipleLocalRepairs: document.querySelectorAll('#mispaired-native-multiple > .elm-math-local-chain').length,
      multipleStrongText: document.querySelector('#mispaired-native-multiple > strong')?.textContent,
      mixedValidMath: document.querySelectorAll('#mixed-valid-and-mispaired .elm-math-rescued-text .katex').length,
      mixedLocalMath: document.querySelectorAll('#mixed-valid-and-mispaired .elm-math-local-rendered .katex').length,
      mixedStrongPreserved: Boolean(document.querySelector('#mixed-valid-and-mispaired > strong .elm-math-rescued-text')),
      mixedEmphasisRescued: document.querySelectorAll('#mixed-emphasis-inline .elm-math-rescued-text').length,
      mixedEmphasisKatex: document.querySelectorAll('#mixed-emphasis-inline .elm-math-rescued-text .katex').length,
      mixedEmphasisTex: annotation('#mixed-emphasis-inline .elm-math-rescued-text annotation[encoding="application/x-tex"]'),
      mixedEmphasisNative: document.querySelectorAll('#mixed-emphasis-inline > .katex').length,
      mixedEmphasisEm: document.querySelectorAll('#mixed-emphasis-inline em').length,
      mixedEmphasisNegativeRescued: document.querySelectorAll('#mixed-emphasis-negative .elm-math-rescued-text').length,
      mixedEmphasisNegativeEm: document.querySelectorAll('#mixed-emphasis-negative em').length,
      mixedCrossingRescued: document.querySelectorAll('#mixed-emphasis-crossing .elm-math-rescued-text').length,
      mixedCrossingKatex: document.querySelectorAll('#mixed-emphasis-crossing .elm-math-rescued-text .katex').length,
      mixedCrossingTex: Array.from(document.querySelectorAll('#mixed-emphasis-crossing .elm-math-rescued-text annotation[encoding="application/x-tex"]'))
        .map((annotationNode) => annotationNode.textContent).join('|'),
      mixedCrossingNative: document.querySelectorAll('#mixed-emphasis-crossing > .katex').length,
      mixedCrossingEm: document.querySelectorAll('#mixed-emphasis-crossing em').length,
      mixedProseEm: document.querySelectorAll('#mixed-emphasis-prose .elm-math-rescued-wrapper em').length,
      mixedProseEmText: document.querySelector('#mixed-emphasis-prose .elm-math-rescued-wrapper em')?.textContent,
      normalNativeRepairs: document.querySelectorAll('#normal-native > .elm-math-local-chain').length,
      currencyWrapper: document.querySelectorAll('#currency > .elm-math-rescued-wrapper').length,
      currencyText: document.querySelector('#currency')?.textContent,
      unmatchedWrapper: document.querySelectorAll('#unmatched > .elm-math-rescued-wrapper').length,
      subscriptTex: annotation('#subscript annotation[encoding="application/x-tex"]'),
      setextMatrixAmpRendered: document.querySelectorAll('#setext-matrix-amp-case > .elm-math-rescued-block .katex').length,
      setextMatrixAmpTex: annotation('#setext-matrix-amp-case annotation[encoding="application/x-tex"]'),
      strongPreserved: Boolean(document.querySelector('#prose-strong > strong')),
      strongWrapper: document.querySelectorAll('#prose-strong > .elm-math-rescued-wrapper').length,
      codeRendered: document.querySelectorAll('#code-math .elm-math-rescued-code .katex').length,
      codeBlockEscapeText: document.querySelector('#code-block-escape-case code')?.textContent,
      codeBlockEscapeUnescaped: document.querySelectorAll('#code-block-escape-case code.elm-math-code-unescaped').length,
      codeBlockEscapeKatex: document.querySelectorAll('#code-block-escape-case .katex').length,
      codeBlockPlainText: document.querySelector('#code-block-plain-case code')?.textContent,
      codeBlockPlainUnescaped: document.querySelectorAll('#code-block-plain-case code.elm-math-code-unescaped').length,
      codeBlockMixedText: document.querySelector('#code-block-mixed-case code')?.textContent,
      codeBlockMixedUnescaped: document.querySelectorAll('#code-block-mixed-case code.elm-math-code-unescaped').length,
      codeBlockMixedKatex: document.querySelectorAll('#code-block-mixed-case .katex').length,
      codeBlockLatexInlineText: document.querySelector('#code-block-latex-inline code')?.textContent,
      codeBlockLatexInlineUnescaped: document.querySelectorAll('#code-block-latex-inline code.elm-math-code-unescaped').length,
      codeBlockLatexEnvText: document.querySelector('#code-block-latex-env code')?.textContent,
      codeBlockLatexEnvUnescaped: document.querySelectorAll('#code-block-latex-env code.elm-math-code-unescaped').length,
      codeBlockTextText: document.querySelector('#code-block-text-case code')?.textContent,
      codeBlockTextUnescaped: document.querySelectorAll('#code-block-text-case code.elm-math-code-unescaped').length,
      codeBlockTexText: document.querySelector('#code-block-tex-case code')?.textContent,
      codeBlockTexUnescaped: document.querySelectorAll('#code-block-tex-case code.elm-math-code-unescaped').length,
      codeBlockCleanText: document.querySelector('#code-block-latex-clean code')?.textContent,
      codeBlockCleanUnescaped: document.querySelectorAll('#code-block-latex-clean code.elm-math-code-unescaped').length,
      codeBlockNoneText: document.querySelector('#code-block-none-case code')?.textContent,
      codeBlockNoneUnescaped: document.querySelectorAll('#code-block-none-case code.elm-math-code-unescaped').length,
      codeBlockNoneKatex: document.querySelectorAll('#code-block-none-case .katex').length,
      codeBlockNonePlainText: document.querySelector('#code-block-none-plain-case code')?.textContent,
      codeBlockNonePlainUnescaped: document.querySelectorAll('#code-block-none-plain-case code.elm-math-code-unescaped').length,
      codeBlockDocText: document.querySelector('#code-block-doc-case code')?.textContent,
      codeBlockDocUnescaped: document.querySelectorAll('#code-block-doc-case code.elm-math-code-unescaped').length,
      knownDoubleTex: annotation('#known-double annotation[encoding="application/x-tex"]'),
      unknownDoubleWrapper: document.querySelectorAll('#unknown-double > .elm-math-rescued-wrapper').length,
      unknownDoubleBracesKatex: document.querySelectorAll('#unknown-double-braces .katex').length,
      unknownDoubleBracesWrapper: document.querySelectorAll('#unknown-double-braces > .elm-math-rescued-wrapper').length,
      unknownDoubleBracesText: document.querySelector('#unknown-double-braces')?.textContent,
      tdEmBackslashRendered: document.querySelectorAll('#td-em-backslash .katex:not(.katex-error)').length,
      tdEmBackslashTex: annotation('#td-em-backslash annotation[encoding="application/x-tex"]'),
      tdEmAmpRendered: document.querySelectorAll('#td-em-amp .katex:not(.katex-error)').length,
      tdEmAmpTex: annotation('#td-em-amp annotation[encoding="application/x-tex"]'),
      tdFlushEmRendered: document.querySelectorAll('#td-flush-em .katex:not(.katex-error)').length,
      tdFlushEmTex: annotation('#td-flush-em annotation[encoding="application/x-tex"]'),
      crossDisplayInlineKatex: document.querySelectorAll('#crossing-display-inline-case .katex').length,
      crossDisplayInlineTex: annotation('#crossing-display-inline-case annotation[encoding="application/x-tex"]'),
      crossDisplayInlineRaw: document.querySelector('#crossing-display-inline-case .elm-math-rescued-wrapper')?.dataset.rawText,
      crossDisplayInlineEmptyDisplays: [...document.querySelectorAll('#crossing-display-inline-case .katex-mathml annotation')].filter((a) => !(a.textContent || '').trim()).length,
      crossProseEmPreserved: document.querySelectorAll('#crossing-prose-negative-case .elm-math-rescued-wrapper em').length || document.querySelectorAll('#crossing-prose-negative-case #cross-prose-negative em').length,
      crossProseKatex: document.querySelectorAll('#crossing-prose-negative-case .katex').length,
      crossRealKatex: document.querySelectorAll('#crossing-real-operator-case .katex').length,
      crossRealTex: annotation('#crossing-real-operator-case annotation[encoding="application/x-tex"]'),
      crossRealBlocks: document.querySelectorAll('#crossing-real-operator-case .elm-math-rescued-wrapper').length,
      crossRealEmpty: [...document.querySelectorAll('#crossing-real-operator-case .katex-mathml annotation')].filter((a) => !(a.textContent || '').trim()).length,
      brDisplayKatex: document.querySelectorAll('#br-display-case .katex').length,
      brDisplayTex: annotation('#br-display-case annotation[encoding="application/x-tex"]'),
      brDisplayBlocks: document.querySelectorAll('#br-display-case .elm-math-rescued-wrapper').length,
      brDisplayEmpty: [...document.querySelectorAll('#br-display-case .katex-mathml annotation')].filter((a) => !(a.textContent || '').trim()).length,
      brDisplayBrKept: document.querySelectorAll('#br-display-case .elm-math-rescued-wrapper br').length,
      brProseKatex: document.querySelectorAll('#br-prose-case .katex').length,
      spanningDisplayProseKatex: document.querySelectorAll('#spanning-display-prose-case .katex').length,
      spanningDisplayProseTex: annotation('#spanning-display-prose-case annotation[encoding="application/x-tex"]'),
      spanningDisplayProseBlocks: document.querySelectorAll('#spanning-display-prose-case .elm-math-rescued-wrapper').length,
      spanningDisplayProseEmpty: [...document.querySelectorAll('#spanning-display-prose-case .katex-mathml annotation')].filter((a) => !(a.textContent || '').trim()).length,
      spanningLCKatex: document.querySelectorAll('#spanning-local-chain-case .katex').length,
      spanningLCTex: annotation('#spanning-local-chain-case annotation[encoding="application/x-tex"]'),
      spanningLCEmpty: [...document.querySelectorAll('#spanning-local-chain-case .katex-mathml annotation')].filter((a) => !(a.textContent || '').trim()).length,
    };
  });
  assert(initial.setextRaw?.includes('\n=\n'), 'Setext-swallowed equals was not restored');
  assert(initial.setextReason === 'setext-equals', 'Setext repair marker is missing');
  assert(initial.h1MultilineBlocks === 1 && initial.h1MultilineRendered > 0,
    'multiline h1 formula with a closing-only paragraph was not rescued');
  assert(initial.h1MultilineRaw?.includes('E_2=') && !initial.h1MultilineRaw?.includes('\n=\n'),
    'multiline h1 formula repair altered the equals sign');
  assert(initial.setextChainRaw === '$$A\n=\nB\n-\nC$$', 'Setext equals/minus chain was not restored');
  assert(initial.setextChainReason === 'setext-operators', 'Setext operator-chain marker is missing');
  assert(initial.setextEmptyListRaw === '$$A\n=\nB\n$$' && initial.setextEmptyListRendered === 1,
    'a Setext formula interrupted by an empty list marker was not reconstructed');
  assert(initial.setextEmptyListVisible,
    'repairing an interrupted Setext formula hid its following list marker');
  assert(initial.setextSubscriptRaw?.includes('X(\\mathbb Z_p)_{S,\\Pi_{\\mathrm{orb}}}'),
    `Markdown-swallowed underscores were not restored inside split display math: ${initial.setextSubscriptRaw}`);
  assert(initial.setextSubscriptRendered > 0, 'Split display math with restored underscores did not render');
  assert(initial.setextSubscriptText?.includes('\\PL') &&
    initial.redTexts.includes('\\PL'),
    `an undefined command in repaired display math was not kept red: red text: ${initial.redTexts.join(' | ')}`);
  assert(initial.setextSubstackBlocks === 1 && initial.setextSubstackRendered > 0,
    `a substack row separator inside split display math was not rescued: blocks ${initial.setextSubstackBlocks}, katex ${initial.setextSubstackRendered}`);
  assert(initial.setextSubstackRaw?.includes('\\substack{a\\bmod q\\\\a\\text{ odd}}'),
    `the substack row separator was damaged in the repaired formula: ${initial.setextSubstackRaw}`);
  assert(initial.setextSubstackRaw?.includes('\\operatorname{Orb}_{S_3}(u_{k,a})'),
    `markdown-swallowed subscripts were not restored inside the substack formula: ${initial.setextSubstackRaw}`);
  assert(initial.setextDoubleH1Blocks === 1 && initial.setextDoubleH1Rendered > 0,
    `a double-h1 Setext chain was not rescued: blocks ${initial.setextDoubleH1Blocks}, katex ${initial.setextDoubleH1Rendered}`);
  assert(initial.setextDoubleH1Raw?.includes('N_{K/\\mathbb Q}(\\pi_a)') &&
    initial.setextDoubleH1Raw?.includes('N_{K/\\mathbb Q}(1-4\\zeta_q^a)') &&
    initial.setextDoubleH1Raw?.includes('\n=\n') &&
    initial.setextDoubleH1Raw?.includes('l.'),
    `the double-h1 chain was not reconstructed faithfully: ${initial.setextDoubleH1Raw}`);
  assert(initial.setextDoubleH1Reason === 'setext-operators',
    'double-h1 Setext chain marker is missing');
  assert(initial.setextEatenParenBlocks === 1 && initial.setextEatenParenRendered > 0,
    `a Setext-split formula with a \\\\( row break before a paren was not rescued: blocks ${initial.setextEatenParenBlocks}, katex ${initial.setextEatenParenRendered}`);
  assert(initial.setextEatenParenRaw?.includes('P_w(\\chi)') &&
    initial.setextEatenParenRaw?.includes('\n=\n') &&
    initial.setextEatenParenRaw?.includes('\\substack{a\\bmod w\\\\(a,w)=1}'),
    `the eaten-paren chain was not reconstructed faithfully: ${initial.setextEatenParenRaw}`);
  assert(initial.setextEatenParenReason === 'setext-equals',
    `eaten-paren Setext chain marker is missing: ${initial.setextEatenParenReason}`);
  assert(initial.substackIntactWrapper === 1 && initial.substackIntactRendered > 0 &&
    initial.substackIntactTex.includes('\\substack{a\\bmod w\\\\(a,w)=1}'),
    `an intact formula with a \\\\( row break was not rescued: wrapper ${initial.substackIntactWrapper}, katex ${initial.substackIntactRendered}, tex ${initial.substackIntactTex}`);
  assert(initial.setextEatenBracketBlocks === 1 && initial.setextEatenBracketRendered > 0,
    `a \\[...\\] formula with Markdown-eaten backslashes was not rescued: blocks ${initial.setextEatenBracketBlocks}, katex ${initial.setextEatenBracketRendered}`);
  assert(initial.setextEatenBracketRaw?.startsWith('\\[') &&
    initial.setextEatenBracketRaw?.endsWith('\\]') &&
    initial.setextEatenBracketRaw?.includes('\n=\n') &&
    initial.setextEatenBracketRaw?.includes('\\mathcal') &&
    initial.setextEatenBracketRaw?.includes('\\setminus') &&
    initial.setextEatenBracketRaw?.includes('\\{') &&
    initial.setextEatenBracketRaw?.includes('\\;'),
    `the eaten-bracket chain was not reconstructed faithfully: ${initial.setextEatenBracketRaw}`);
  assert(initial.setextEatenBracketEnvBlocks === 1 && initial.setextEatenBracketEnvRendered === 1 &&
    initial.setextEatenBracketEnvRaw?.includes('\\begin{matrix}') &&
    initial.setextEatenBracketEnvRaw?.includes('\\end{matrix}'),
    `environment braces were wrongly escaped: ${initial.setextEatenBracketEnvRaw}`);
  assert(initial.setextEatenBracketSqrtBlocks === 1 &&
    initial.setextEatenBracketSqrtRaw?.includes('\\sqrt[2^k]{x+y}'),
    `optional-argument braces were wrongly escaped: ${initial.setextEatenBracketSqrtRaw}`);
  assert(initial.setextEatenBracketUbraceBlocks === 1 &&
    initial.setextEatenBracketUbraceRaw?.includes('\\underbrace{a+b+c}_{3}'),
    `underbrace argument braces were wrongly escaped: ${initial.setextEatenBracketUbraceRaw}`);
  assert(initial.setextEatenBracketDefBlocks === 0,
    'eaten-bracket math that KaTeX cannot resolve must be refused, not repaired');
  assert(initial.eatenInlinePositiveKatex === 3 &&
    initial.eatenInlinePositiveReason === 'eaten-inline-parens' &&
    initial.eatenInlineAnnotations.some((a) => a === '\\zeta=\\zeta_{2^n}') &&
    initial.eatenInlineAnnotations.some((a) => a.includes('X=\\mathbb P^1\\setminus\\{0,1,\\infty\\}')) &&
    initial.eatenInlineAnnotations.some((a) => a === '\\lambda'),
    `eaten inline parens were not restored faithfully: ${initial.eatenInlineAnnotations.join(' | ')}`);
  assert(initial.eatenInlineSingleKatex === 1,
    'a single parenthesised inline formula inside prose was not rescued');
  assert(initial.eatenInlineProseKatex === 0 &&
    initial.eatenInlineProseText?.includes('（注：(1)——见 (a,b)') &&
    initial.eatenInlineProseText?.includes('(0,1] 区间）'),
    `prose parens were wrongly rewritten as math: ${initial.eatenInlineProseText}`);
  assert(initial.eatenInlineUnbalancedKatex === 0,
    'unbalanced parens must never be treated as eaten inline math');
  assert(initial.eatenInlineUnknownWrapper === 1 && initial.redTexts.includes('\\Zcc'),
    `an unknown command in rescued eaten-inline math was not marked red: ${initial.redTexts.join(' | ')}`);
  assert(initial.setextEatenBracketReason === 'setext-equals',
    'eaten-bracket Setext chain marker is missing');
  assert(initial.setextEatenBracketProseBlocks === 0 && initial.setextEatenBracketCitationBlocks === 0,
    'bare-bracket prose or citation chains were wrongly rescued as math');
  assert(initial.realMessageBlocks === 8 && initial.realMessageRendered === 8,
    `the real ELM message was not fully rescued: blocks ${initial.realMessageBlocks}, katex ${initial.realMessageRendered}`);
  assert(initial.realMessageRaws[0]?.startsWith('\\[') &&
    initial.realMessageRaws[0]?.includes('\n=\n') &&
    initial.realMessageRaws[0]?.includes('X(\\mathcal O_{K,S})') &&
    initial.realMessageRaws[0]?.includes('\\{\\lambda') &&
    initial.realMessageRaws[0]?.includes('\\setminus\\{0,1\\}') &&
    initial.realMessageRaws[0]?.includes('\\lambda,\\;1-\\lambda'),
    `the real-message Setext chain was not reconstructed first: ${initial.realMessageRaws[0]}`);
  assert(initial.realMessageRaws.some((r) => r.includes('\\left\\{') && r.includes('\\right\\}')),
    'eaten \\left\\{ backslashes were not restored in the union formula');
  assert(initial.realMessageRaws.some((r) => r.includes('-4\\zeta^a,\\;') && r.includes('\\frac{1}{4\\zeta^a}')),
    'eaten \\; spaces or \\frac argument braces were not restored in the union formula');
  assert(initial.realMessageRaws.some((r) => r.includes('\\lambda_a=-4\\zeta_{2^n}^{,a}')),
    'a single-element eaten-bracket formula was not rescued');
  assert(initial.realMessageIntroKatex === 3 &&
    initial.realMessageIntroAnnotations.some((a) => a.includes('\\setminus\\{0,1,\\infty\\}')),
    'the real-message intro paragraph was not shown as inline math');
  assert(initial.singleBracketNegativeBlocks === 0,
    'single-line prose brackets were wrongly rescued as math');
  assert(initial.setextInvalidBlocks === 0, 'Malformed Setext math bypassed syntax validation');
  assert(initial.escapedLayerReason === 'setext-minus',
    'A fully escaped Setext formula was not repaired');
  assert(initial.escapedLayerTex.includes('\\lambda') && !initial.escapedLayerTex.includes('\\\\lambda'),
    'A fully escaped LaTeX layer was not unwrapped');
  assert(initial.splitBlocks === 1, 'adjacent split display math was not rescued');
  assert(Math.abs(initial.alignment.outerWidth - initial.alignment.markdownContainerWidth) < 1,
    'rescued markdown container did not fill its flex parent');
  assert(Math.abs(initial.alignment.markdownContainerWidth - initial.alignment.markdownWidth) < 1,
    'rescued markdown content wrapper did not fill its container');
  assert(Math.abs(initial.alignment.outerWidth - initial.alignment.containerWidth) < 1,
    'rescued markdown host did not fill its flex container');
  assert(Math.abs(initial.alignment.containerWidth - initial.alignment.blockWidth) < 1,
    'rescued display math did not fill its markdown host');
  assert(initial.alignment.centerDifference < 1, 'rescued display math was not centered');
  assert(initial.nonadjacentBlocks === 0, 'nonadjacent paragraphs were incorrectly joined');
  assert(initial.paragraphHeadingBlocks === 0, 'a P/H2/P chain was incorrectly treated as Setext damage');
  assert(initial.inlineSplitBlocks === 1 && initial.inlineSplitKatex > 0,
    `an inline formula split across a heading and paragraph was not rescued: blocks ${initial.inlineSplitBlocks}, katex ${initial.inlineSplitKatex}`);
  assert(initial.inlineSplitRaw?.includes(
    '$ \\operatorname{per}_{\\mathfrak p} \\left( I^C(0;\\epsilon,{0}^{n-1};1) \\right) -\\operatorname{Li}_n^{\\mathfrak p}(\\epsilon^{-1}).$'),
    `split inline formula newlines were not flattened or underscores not restored: ${initial.inlineSplitRaw}`);
  assert(initial.inlineNewlineRendered > 0,
    `an inline formula spanning lines inside a single element was not rescued: ${initial.inlineNewlineRendered}`);
  assert(initial.inlineNewlineRaw?.includes('$L_1 + M_2$'),
    `inline formula newlines were not flattened in the single-element path: ${initial.inlineNewlineRaw}`);
  assert(initial.unknownMathWrapper === 1 && initial.unknownMathKatex === 2 &&
    initial.redTexts.includes('\\MT'),
    `an inline formula with an unknown command was not rendered with it marked red: wrapper ${initial.unknownMathWrapper}, katex ${initial.unknownMathKatex}, red ${initial.redTexts.join(' | ')}`);
  assert(initial.bracketSplitBlocks === 1 && initial.bracketSplitKatex > 0,
    `a \\[ formula split across paragraphs was not rescued: blocks ${initial.bracketSplitBlocks}, katex ${initial.bracketSplitKatex}`);
  assert(initial.parenSplitBlocks === 1 && initial.parenSplitKatex > 0,
    `a \\( formula split across paragraphs was not rescued: blocks ${initial.parenSplitBlocks}, katex ${initial.parenSplitKatex}`);
  assert(initial.bracketNonadjacentBlocks === 0,
    'nonadjacent \\[ fragments were incorrectly joined');
  assert(initial.nativeSplitBlocks === 1 && initial.nativeSplitKatex > 0,
    `a display formula split across a native-rendered heading and paragraph was not rescued: blocks ${initial.nativeSplitBlocks}, katex ${initial.nativeSplitKatex}`);
  assert(initial.nativeSplitHidden === 2,
    `split originals were not hidden after rescue: ${initial.nativeSplitHidden}`);
  assert(initial.nativeSplitRaw?.includes('f_M(\\eta') && initial.nativeSplitRaw?.includes('\\exp_{\\mathrm{BK}}'),
    `a split display formula after native katex was not joined cleanly: ${initial.nativeSplitRaw}`);
  assert(!initial.nativeSplitRaw?.includes('A(Z)'),
    `a native katex annotation leaked into the rescued math: ${initial.nativeSplitRaw}`);
  assert(initial.splitMarkerBlocks === 1 && initial.splitMarkerKatex > 0,
    `a display formula split around an empty list marker was not rescued: blocks ${initial.splitMarkerBlocks}, katex ${initial.splitMarkerKatex}`);
  assert(initial.redTexts.includes('\\fp'),
    `the unknown command in the rescued split formula lost its red marker: ${initial.redTexts.join(' | ')}`);
  assert(initial.splitMarkerHidden === 3,
    `the empty list marker was left visible after rescue: ${initial.splitMarkerHidden} split-original nodes`);
  assert(initial.validInline > 0, 'valid inline math was not rendered');
  assert(initial.validInlineErrors === 0, 'valid inline math was wrongly marked as an error');
  assert(initial.inlineSpacingBefore?.endsWith('\u00a0') && initial.inlineSpacingAfter?.startsWith('\u00a0'),
    'inline math lost surrounding prose whitespace');
  assert(initial.linkSpacingBefore?.endsWith('\u00a0') && initial.linkSpacingAfter === '-th root of unity',
    'inline math inside a link lost its intended surrounding whitespace');
  assert(initial.nativeLinkSpacer === '\u00a0' && initial.nativeLinkAfter === '-th root of unity',
    'native inline math inside a link lost its intended boundary whitespace');
  assert(initial.nativeBraceTex === 'S=\\{(\\mathfrak{p})\\}' && initial.nativeBraceRepairs === 1,
    'paired doubled set braces in native KaTeX were not repaired');
  assert(initial.multilineBraceRepairs === 0,
    'paired doubled braces inside a multiline environment were incorrectly changed');
  assert(initial.mispairedNativeRaw === '$L_2$ and the key $p$',
    'mispaired native inline math was not reconstructed correctly');
  assert(initial.mispairedNativeMath === 2,
    'reconstructed native inline math did not render as two formulas');
  assert(initial.mispairedChainRaw === '$L_2$ be a function, $z_1$ is a point, and $p$',
    'a continuous native inline math mismatch was not reconstructed correctly');
  assert(initial.mispairedChainMath === 3,
    'a continuous native inline math mismatch did not render all formulas');
  assert(initial.mispairedWordRaw === '$1-\\zeta$ and $1-\\eta$' && initial.mispairedWordMath === 2,
    `a single-word native mismatch was not reconstructed: ${initial.mispairedWordRaw} (${initial.mispairedWordMath})`);
  assert(initial.mispairedSymbolRaw === '$A$ B $C$' && initial.mispairedSymbolMath === 2,
    'a single-symbol native mismatch was not reconstructed structurally');
  assert(initial.multipleLocalRepairs === 2,
    'multiple independent native math mismatches were not repaired locally');
  assert(initial.multipleStrongText === 'Cases (1), (2), and (3).',
    'local native math repair removed unrelated bold markup');
  assert(initial.mixedValidMath === 2 && initial.mixedLocalMath === 2,
    'local mismatch repair prevented other valid inline formulas from rendering');
  assert(initial.mixedStrongPreserved,
    'rendering valid math alongside a local repair removed bold markup');
  assert(initial.unknownLocalRaw === '$K$ is a field and $\\cO_K^\\times$' && initial.unknownLocalMath === 2 &&
    initial.redTexts.includes('\\cO'),
    `the undefined command in the local mismatch repair was not marked red: ${initial.redTexts.join(' | ')}`);
  assert(initial.unknownFollowingMath === 1,
    'an undefined-command repair prevented following valid inline math from rendering');
  assert(initial.normalNativeRepairs === 0,
    'ordinary native inline math was incorrectly reconstructed');
  assert(initial.currencyWrapper === 0, 'currency text was incorrectly treated as math');
  assert(initial.currencyText === 'Tickets cost $5 and $10.', 'currency text was modified');
  assert(initial.unmatchedWrapper === 0, 'an unmatched dollar sign was treated as math');
  assert(initial.subscriptTex.includes('L_n(z_1)'), 'Markdown-damaged subscript was not restored');
  assert(initial.mixedEmphasisRescued === 1 && initial.mixedEmphasisKatex === 1 &&
    initial.mixedEmphasisTex.includes('\\operatorname{Li}_n^{\\mathfrak u}(\\xi)\\in V_{pr}'),
    `emphasis-broken inline math in a native-rendered paragraph was not rescued: rescued ${initial.mixedEmphasisRescued}, tex ${initial.mixedEmphasisTex}`);
  assert(initial.mixedEmphasisNative === 3 && initial.mixedEmphasisEm === 0,
    `native math was disturbed or emphasis kept around a rescued formula: native ${initial.mixedEmphasisNative}, em ${initial.mixedEmphasisEm}`);
  assert(initial.mixedEmphasisNegativeRescued === 0 && initial.mixedEmphasisNegativeEm === 1,
    'emphasis-broken math that cannot be reconstructed must be refused, not repaired');
  assert(initial.mixedCrossingRescued === 2 && initial.mixedCrossingKatex === 2 &&
    initial.mixedCrossingTex.includes('\\operatorname{Li}_n^{\\mathfrak u}(\\xi)') &&
    initial.mixedCrossingTex.includes('E_n(Z)=\\sum_{r\\mid m}V_r'),
    `one emphasis element spanning two broken formulas was not rescued in full: rescued ${initial.mixedCrossingRescued} (${initial.mixedCrossingTex})`);
  assert(initial.mixedCrossingNative === 4 && initial.mixedCrossingEm === 0,
    `crossing emphasis rescue disturbed native math or kept the damaged emphasis: native ${initial.mixedCrossingNative}, em ${initial.mixedCrossingEm}`);
  assert(initial.mixedProseEm === 1 && initial.mixedProseEmText === 'italic',
    'genuine prose emphasis between formulas was disturbed');
  assert(initial.strongPreserved && initial.strongWrapper === 0, 'ordinary strong text was modified');
  assert(initial.codeRendered > 0, 'code-wrapped math was not rendered');
  assert(initial.codeBlockEscapeText?.includes('\\frac') && !initial.codeBlockEscapeText?.includes('\\\\frac'),
    'escaped code block commands were not unwrapped to single backslashes');
  assert(initial.codeBlockEscapeText?.includes('\\[') && !initial.codeBlockEscapeText?.includes('\\\\['),
    'escaped code block delimiters were not unwrapped');
  assert(initial.codeBlockEscapeUnescaped === 1 && initial.codeBlockEscapeKatex === 0,
    'an unwrapped code block was not left as plain code');
  assert(initial.codeBlockPlainText === 'const s = "\\\\[not math\\\\]";' && initial.codeBlockPlainUnescaped === 0,
    'a genuine code block was incorrectly modified');
  assert(initial.codeBlockMixedText?.includes('\\frac') && !initial.codeBlockMixedText?.includes('\\\\frac'),
    'mixed code block commands were not unwrapped');
  assert(initial.codeBlockMixedText?.includes('\\[ 24+42+3=69 \\]'),
    'a delimiter-only doubled formula in a code block was not unwrapped');
  assert(initial.codeBlockMixedText?.includes('matching \\[ -2+2\\zeta_8 \\]'),
    'a single-backslash formula in a mixed code block was incorrectly modified');
  assert(initial.codeBlockMixedUnescaped === 1 && initial.codeBlockMixedKatex === 0,
    'a mixed code block was not left as plain code');
  assert(initial.codeBlockLatexInlineText === 'The ratio is $\\frac{1}{2}$.' && initial.codeBlockLatexInlineUnescaped === 1,
    'inline doubled LaTeX inside a latex code block was not normalized');
  assert(initial.codeBlockLatexEnvText === '\\begin{aligned} a &= \\frac{1}{2} \\\\ b &= \\frac{3}{4} \\end{aligned}' && initial.codeBlockLatexEnvUnescaped === 1,
    'a doubled LaTeX environment block was not unwrapped');
  assert(initial.codeBlockTextText === '\\\\frac{1}{2} and \\\\[x\\\\]' && initial.codeBlockTextUnescaped === 0,
    'a language-text block was incorrectly modified');
  assert(initial.codeBlockTexText === '\\frac{1}{2} \\text{ and } \\zeta_8' && initial.codeBlockTexUnescaped === 1,
    'language-tex block commands were not unwrapped');
  assert(initial.codeBlockCleanText === '\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}' && initial.codeBlockCleanUnescaped === 0,
    'a genuine single-layer latex block was incorrectly modified');
  assert(initial.codeBlockNoneText?.includes('\\frac{\\sigma_+\\Phi_n(\\zeta_{l^m})')
    && !initial.codeBlockNoneText?.includes('\\\\frac')
    && initial.codeBlockNoneText?.includes('\\begin{lemma}')
    && !initial.codeBlockNoneText?.includes('\\\\begin{lemma}'),
    `a language-none LaTeX block was not unwrapped: ${initial.codeBlockNoneText}`);
  assert(initial.codeBlockNoneUnescaped === 1 && initial.codeBlockNoneKatex === 0,
    'an unwrapped language-none LaTeX block was not left as plain code');
  assert(initial.codeBlockNonePlainText === 'C:\\\\Users\\\\name\\\\file.txt has no LaTeX. Also \\\\[not math\\\\].'
    && initial.codeBlockNonePlainUnescaped === 0,
    'a genuine language-none code block was incorrectly modified');
  const expectedDoc = [
    '\\documentclass[11pt]{article}',
    '\\usepackage{amsmath}',
    '\\newcommand{\\Q}{\\mathbb Q}',
    '\\title{A}',
    '\\author{}',
    '\\date{}',
    '\\begin{document}',
    '\\maketitle',
    '\\section{Setup}',
    'Let',
    '\\[',
    'K=\\Q(\\zeta_8),',
    '\\]',
    'and let $U_S^{\\MT}$ be the unipotent part.',
    '\\begin{lemma}',
    'For the depth-one basis, one has',
    '\\[',
    '\\sigma_+^* b_n^\\alpha=(-1)^{n+1}b_n^\\alpha,',
    '\\]',
    '\\end{lemma}',
    '\\end{document}'
  ].join('\n');
  assert(initial.codeBlockDocText === expectedDoc,
    `document-level and custom LaTeX commands were not unwrapped: ${initial.codeBlockDocText}`);
  assert(initial.codeBlockDocUnescaped === 1,
    'an unwrapped language-latex document block was not marked');
  assert(initial.knownDoubleTex.includes('\\alpha'), 'known doubled LaTeX command was not normalized');
  assert(!initial.knownDoubleTex.includes('\\\\alpha'), 'known command still has doubled backslashes');
  assert(initial.unknownDoubleWrapper === 0, 'unknown doubled command was modified');
  assert(initial.unknownDoubleBracesKatex === 0 && initial.unknownDoubleBracesWrapper === 0,
    'a doubled unknown command inside braces was rendered instead of left unresolved');
  assert(initial.unknownDoubleBracesText?.includes('${\\\\fp}$'),
    `an unresolved doubled command inside braces was altered: ${initial.unknownDoubleBracesText}`);
  assert(initial.tdEmBackslashRendered === 1 && initial.tdEmBackslashTex.includes('\\begin{pmatrix}'),
    'Markdown-damaged pmatrix inside a td cell with backslash was not restored');
  assert(initial.tdEmAmpRendered === 1 && initial.tdEmAmpTex.includes('\\begin{pmatrix}'),
    'Markdown-damaged pmatrix inside a td cell with ampersand was not restored');
  assert(initial.tdFlushEmRendered === 1 && initial.tdFlushEmTex.includes('x'),
    'Flush-boundary emphasis inside inline math was not restored');
  assert(initial.crossDisplayInlineKatex >= 2 && String(initial.crossDisplayInlineTex).includes('_{p,v}'),
    `crossing display->inline emphasis with eaten subscripts was not restored: tex ${initial.crossDisplayInlineTex}`);
  assert(initial.crossDisplayInlineRaw?.includes('_{p,v}') && initial.crossDisplayInlineRaw?.includes('_{K,S}'),
    `crossing raw text lost subscripts: ${initial.crossDisplayInlineRaw}`);
  assert(initial.crossDisplayInlineEmptyDisplays === 0,
    'crossing repair left empty display annotations (b3)');
  assert(initial.crossProseEmPreserved === 1 && initial.crossProseKatex === 1,
    'a prose emphasis spanning math was incorrectly unwrapped');
  if (initial.crossRealBlocks === 1) {
    assert(initial.crossRealKatex >= 2 && String(initial.crossRealTex).includes('per'),
      `real operator crossing not restored: tex ${initial.crossRealTex}`);
    assert(initial.crossRealEmpty === 0, 'real operator crossing left empty display');
  } else {
    assert(initial.crossRealEmpty === 0, 'real operator crossing without wrapper should not have empty display');
  }
  await page.waitForTimeout(700);
  const stableCross = await page.evaluate(() => ({
    blocks: document.querySelectorAll('#crossing-display-inline-case .elm-math-rescued-wrapper').length,
    empty: [...document.querySelectorAll('#crossing-display-inline-case .katex-mathml annotation')].filter((a) => !(a.textContent || '').trim()).length
  }));
  assert(stableCross.blocks === 1 && stableCross.empty === 0,
    `crossing repair was not stable (b6): blocks ${stableCross.blocks} empty ${stableCross.empty}`);
  assert(initial.brDisplayKatex >= 1 && String(initial.brDisplayTex).includes('per') && String(initial.brDisplayTex).includes('p,v'),
    `br-split display was not restored: tex ${initial.brDisplayTex} katex ${initial.brDisplayKatex}`);
  assert(initial.brDisplayBlocks === 1 && initial.brDisplayEmpty === 0,
    `br-split display left empty or not rescued: blocks ${initial.brDisplayBlocks} empty ${initial.brDisplayEmpty}`);
  assert(initial.brDisplayBrKept === 0,
    `br inside math converted, kept ${initial.brDisplayBrKept}`);
  assert(initial.brProseKatex === 1,
    `prose br with inline math: katex ${initial.brProseKatex}`);
  assert(initial.spanningDisplayProseKatex >= 1 && String(initial.spanningDisplayProseTex).includes('x_{p,v}'),
    `spanning display->prose was not restored: tex ${initial.spanningDisplayProseTex} katex ${initial.spanningDisplayProseKatex}`);
  assert(initial.spanningDisplayProseBlocks === 1 && initial.spanningDisplayProseEmpty === 0,
    `spanning display->prose left empty or not rescued: blocks ${initial.spanningDisplayProseBlocks} empty ${initial.spanningDisplayProseEmpty}`);
  assert(initial.spanningLCKatex >= 1 && String(initial.spanningLCTex).includes('per') && String(initial.spanningLCTex).includes('_{p,v}'),
    `spanning local-chain display was not restored: tex ${initial.spanningLCTex} katex ${initial.spanningLCKatex}`);
  assert(initial.spanningLCEmpty === 0,
    `spanning local-chain left empty display: ${initial.spanningLCEmpty}`);
  assert(initial.setextMatrixAmpRendered === 1 && initial.setextMatrixAmpTex.includes('begin{pmatrix'),
    'Markdown-split display math starting with pmatrix spanning <li> was not restored');

  const incrementalWindow = await page.evaluate(() => {
    const container = document.querySelector('#incremental-window');
    const paragraphs = Array.from({ length: 30 }, (_, index) => {
      const paragraph = document.createElement('p');
      paragraph.textContent = index === 0
        ? 'Near: $n$.'
        : index === 29
          ? 'Far: $f$.'
          : `Plain paragraph ${index}.`;
      container.appendChild(paragraph);
      return paragraph;
    });
    const farCode = document.createElement('p');
    farCode.id = 'incremental-code-math';
    const codeEl = document.createElement('code');
    codeEl.textContent = '$z_3$';
    farCode.appendChild(codeEl);
    container.appendChild(farCode);
    globalThis.ELMMathFixerRuntime.scan([container, paragraphs[0]], false);
    return {
      nearRendered: paragraphs[0].querySelectorAll('.katex').length,
      farRendered: paragraphs[29].querySelectorAll('.katex').length,
      codeMathRescued: farCode.querySelectorAll('.elm-math-rescued-code').length
    };
  });
  assert(incrementalWindow.nearRendered > 0 && incrementalWindow.farRendered === 0,
    'an incremental scan processed the entire container instead of the affected window');
  assert(incrementalWindow.codeMathRescued === 0,
    'an incremental scan processed code-wrapped math outside the affected window');

  await page.evaluate(() => {
    document.querySelector('#setext-case').appendChild(document.createElement('span'));
    const late = document.createElement('p');
    late.id = 'late-inline';
    late.textContent = 'Later: $z_2$.';
    document.querySelector('#single-line-cases').appendChild(late);

    const streamed = document.createElement('p');
    streamed.id = 'streamed-inline';
    streamed.textContent = 'Streaming: $\\kappa';
    document.querySelector('#single-line-cases').appendChild(streamed);
    streamed.textContent = 'Streaming: $\\kappa_1(u)$.';

    const inlineSplit = document.createElement('section');
    inlineSplit.className = 'markdown';
    inlineSplit.id = 'streamed-inline-split-case';
    const splitH1 = document.createElement('h1');
    splitH1.textContent = 'Late: $\\operatorname{per}_{\\mathfrak p}\\left( I^C \\right)';
    const splitP = document.createElement('p');
    splitP.id = 'streamed-inline-split-tail';
    splitP.textContent = '-\\operatorname{Li}_n^{\\mathfrak p}(\\epsilon^{-1}).$ tail.';
    inlineSplit.appendChild(splitH1);
    inlineSplit.appendChild(splitP);
    document.querySelector('main').appendChild(inlineSplit);

    const newlineRun = document.createElement('p');
    newlineRun.id = 'streamed-newline-run';
    newlineRun.innerHTML = 'Native <span class="katex"><span class="katex-mathml"><math><semantics><mrow><mtext>q</mtext></mrow><annotation encoding="application/x-tex">q</annotation></semantics></math></span></span> text';
    document.querySelector('#single-line-cases').appendChild(newlineRun);
    newlineRun.appendChild(document.createTextNode(' with $\\alpha +'));
    newlineRun.appendChild(document.createTextNode('\n\\beta$. done'));

    const docCode = document.querySelector('#code-block-doc-case code');
    docCode.textContent = '\\\\author{} and $\\\\frac{1}{2}$';

    // Batch 4A fast-repair regressions: R2 (rescued-code + split $$), R5 (HTML tag splitting paren),
    // FR1 (nested ^{2} in eaten \frac), FR2 (loose list double render), FR3 (<code>$HOME</code> / <code>$PATH</code>).
    const b4Host = document.createElement('section');
    b4Host.className = 'markdown';
    b4Host.id = 'batch4a-fast-host';
    b4Host.innerHTML = [
      '<p id="b4-r2">See <code>$a_1$</code> and $$ x +</p><p id="b4-r2-b">y $$</p>',
      '<p id="b4-r5">See (<strong>Note</strong>) and (\\alpha + \\beta).</p>',
      '<p id="b4-fr1">Compute (\\frac{x^{2} + 1}{y + 1}).</p>',
      '<ul id="b4-fr2"><li><p>Let $x = 1$.</p><p>Then $y = 2$.</p></li></ul>',
      '<p id="b4-fr3-a">Set <code>$HOME</code> in bash.</p><p id="b4-fr3-b">Then export <code>$PATH</code>.</p>',
      '<p id="b4-fr4">Pre $x$ <code>$c$</code> and $a<em>_1$ + $b</em>_2$ end.</p>',
      '<p id="b4-fr5">Keep <em>prose</em> and fix $a<em>i + b</em>j$ end.</p>',
      '<p id="b4-fr6c">Cross $x<em> + y$ and <strong>bold</strong> $z</em> = 1$ end.</p>'
    ].join('\n');
    document.querySelector('main').appendChild(b4Host);
  });
  await page.waitForTimeout(700);

  const afterMutation = await page.evaluate(() => ({
    setextBlocks: document.querySelectorAll('#setext-case > .elm-math-rescued-block').length,
    lateRendered: document.querySelectorAll('#late-inline .katex').length,
    streamedRendered: document.querySelectorAll('#streamed-inline .katex').length,
    mixedLocalChains: document.querySelectorAll('#mixed-valid-and-mispaired > .elm-math-local-chain').length,
    mixedValidMath: document.querySelectorAll('#mixed-valid-and-mispaired .elm-math-rescued-text .katex').length,
    docCodeRepaired: document.querySelector('#code-block-doc-case code')?.textContent,
    streamedSplitBlocks: document.querySelectorAll('#streamed-inline-split-case > .elm-math-rescued-block').length,
    streamedSplitKatex: document.querySelectorAll('#streamed-inline-split-case .katex').length,
    streamedNewlineRunRescued: document.querySelectorAll('#streamed-newline-run .elm-math-rescued-text').length,
    streamedNewlineRunKatex: document.querySelectorAll('#streamed-newline-run .elm-math-rescued-text .katex').length,
    b4R2BlockText: document.querySelector('#batch4a-fast-host > .elm-math-rescued-block')?.textContent || '',
    b4R2KatexCount: document.querySelectorAll('#batch4a-fast-host > .elm-math-rescued-block .katex').length,
    b4R5KatexCount: document.querySelectorAll('#b4-r5 .katex').length,
    b4R5HasStrong: Boolean(document.querySelector('#b4-r5 strong')),
    b4Fr1KatexCount: document.querySelectorAll('#b4-fr1 .katex').length,
    b4Fr1ErrCount: document.querySelectorAll('#b4-fr1 .katex-error').length,
    b4Fr2HiddenKatex: document.querySelectorAll('#b4-fr2 .elm-math-hidden-original .katex').length,
    b4Fr2HiddenNested: document.querySelectorAll('#b4-fr2 .elm-math-hidden-original .elm-math-hidden-original').length,
    b4Fr3Blocks: document.querySelectorAll('#batch4a-fast-host > .elm-math-rescued-block').length,
    b4Fr3CodeCount: document.querySelectorAll('#b4-fr3-a code, #b4-fr3-b code').length,
    b4Fr4KatexCount: document.querySelectorAll('#b4-fr4 .katex').length,
    b4Fr4CodeText: document.querySelector('#b4-fr4 code')?.textContent,
    b4Fr5ProseEm: document.querySelector('#b4-fr5 em')?.textContent || null,
    b4Fr5KatexCount: document.querySelectorAll('#b4-fr5 .katex').length,
    b4Fr6cKatexCount: document.querySelectorAll('#b4-fr6c .katex').length,
    b4Fr6cStrongText: document.querySelector('#b4-fr6c strong')?.textContent || null
  }));
  assert(afterMutation.setextBlocks === 1, 'repeated scanning duplicated a display formula');
  assert(afterMutation.lateRendered > 0, 'incrementally added math was not processed');
  assert(afterMutation.streamedRendered > 0,
    'a rapidly replaced streaming node was missed by incremental scanning');
  assert(afterMutation.mixedLocalChains === 1 && afterMutation.mixedValidMath === 2,
    'repeated scanning duplicated or skipped mixed local math repairs');
  assert(afterMutation.docCodeRepaired === '\\author{} and $\\frac{1}{2}$',
    `an already-repaired code block whose text was replaced was not re-repaired: ${afterMutation.docCodeRepaired}`);
  assert(afterMutation.streamedSplitBlocks === 1 && afterMutation.streamedSplitKatex > 0,
    `a streaming inline formula split across h1/p was not rescued on rescan: blocks ${afterMutation.streamedSplitBlocks}, katex ${afterMutation.streamedSplitKatex}`);
  assert(afterMutation.streamedNewlineRunRescued === 1 && afterMutation.streamedNewlineRunKatex > 0,
    `a streaming formula split across text nodes with a newline was not rescued: rescued ${afterMutation.streamedNewlineRunRescued}, katex ${afterMutation.streamedNewlineRunKatex}`);
  assert(
    afterMutation.b4R2KatexCount >= 2 && !afterMutation.b4R2BlockText.includes('a_1a_1'),
    `R2 failed: block=${afterMutation.b4R2BlockText}, katex=${afterMutation.b4R2KatexCount}`
  );
  assert(afterMutation.b4R5KatexCount >= 1 && afterMutation.b4R5HasStrong,
    `R5 failed on HTML split paren: katex=${afterMutation.b4R5KatexCount}, strong=${afterMutation.b4R5HasStrong}`);
  assert(afterMutation.b4Fr1KatexCount === 1 && afterMutation.b4Fr1ErrCount === 0,
    `FR1 failed on \\frac{x^{2}+1}{y+1}: katex=${afterMutation.b4Fr1KatexCount}, err=${afterMutation.b4Fr1ErrCount}`);
  assert(afterMutation.b4Fr2HiddenKatex === 0 && afterMutation.b4Fr2HiddenNested === 0,
    `FR2 double-rendered inside hidden original: katex=${afterMutation.b4Fr2HiddenKatex}, nested=${afterMutation.b4Fr2HiddenNested}`);
  assert(afterMutation.b4Fr3Blocks === 1 && afterMutation.b4Fr3CodeCount === 2,
    `FR3 corrupted <code>$HOME</code>/<code>$PATH</code>: blocks=${afterMutation.b4Fr3Blocks}, codes=${afterMutation.b4Fr3CodeCount}`);
  assert(afterMutation.b4Fr4KatexCount >= 3 && afterMutation.b4Fr4CodeText === '$c$',
    `FR4 crossing emphasis masked-code failed: katex=${afterMutation.b4Fr4KatexCount}, code=${afterMutation.b4Fr4CodeText}`);
  assert(afterMutation.b4Fr5ProseEm === 'prose' && afterMutation.b4Fr5KatexCount === 1,
    `FR5 dropped prose <em> next to rescued math: em=${afterMutation.b4Fr5ProseEm}, katex=${afterMutation.b4Fr5KatexCount}`);
  assert(afterMutation.b4Fr6cKatexCount === 2 && afterMutation.b4Fr6cStrongText === 'bold',
    `FR6c crossing strong lost markup: katex=${afterMutation.b4Fr6cKatexCount}, strong=${afterMutation.b4Fr6cStrongText}`);

  const fr6abCheck = await page.evaluate(() => {
    const dbg = globalThis.ELMMathFixerRepair._debug;
    const flat = dbg.flattenSplitInlineMath('$5\n + $$y\n+ z$$ and $a\n+ b$');
    const src = '$5 $$y^2$$';
    const ranges = dbg.getMathBodyRanges(src);
    return {
      flat,
      rangeCount: ranges.length,
      rangeSlice: ranges.length === 1 ? src.slice(ranges[0].start, ranges[0].end) : null
    };
  });
  assert(
    fr6abCheck.flat === '$5\n + $$y\n+ z$$ and $a + b$' &&
    fr6abCheck.rangeCount === 1 &&
    fr6abCheck.rangeSlice === 'y^2',
    `FR6a/b boundary check failed: ${JSON.stringify(fr6abCheck)}`
  );

  // MM6b/c/d/e: dimension row-breaks, CD env, depth-aware \\{...\\}, >=4 \\ before EOL, bounded command cache.
  const mm6Check = await page.evaluate(() => {
    const mc = globalThis.ELMMathFixerCore;
    const allowRowDim = mc.isSafeMixedTextMath('$\\begin{aligned} a \\\\[6pt] b \\end{aligned}$') === true &&
      mc.isSafeMixedTextMath('$a \\\\[6pt] b$') === true;
    const rejectQuadDim = mc.isSafeMixedTextMath('$a \\\\\\\\[6pt] b$') === false;
    const cdOk = mc.isSafeMixedTextMath('$$\\begin{CD} A @>>> B \\\\ C @= D \\end{CD}$$') === true &&
      mc.isSafeMixedTextMath('$$\\begin{darray}{cc} a & b \\\\ c & d \\end{darray}$$') === true;
    const nestedSet = mc.normalizePairedEscapedSetBraces('$\\\\{x, \\\\{y\\\\}\\\\}$');
    const codeHalf = mc.normalizeCodeBlockLatexLayer('a \\\\\\\\\nb');
    const codeKeepDouble = mc.normalizeCodeBlockLatexLayer('a \\\\\nb');
    const katexCmd = mc.normalizeEscapedLatexText('$\\text{a}$');
    for (let k = 0; k < 530; k++) {
      mc.normalizeEscapedLatexText(`$\\\\notacmd${k} + x$`);
    }
    const cacheStats = mc.getCacheStats();
    return { allowRowDim, rejectQuadDim, cdOk, nestedSet, codeHalf, codeKeepDouble, katexCmd, cacheStats };
  });
  assert(
    mm6Check.allowRowDim && mm6Check.rejectQuadDim && mm6Check.cdOk &&
    mm6Check.nestedSet === '$\\{x, \\{y\\}\\}$' &&
    mm6Check.codeHalf === 'a \\\\\nb' &&
    mm6Check.codeKeepDouble === 'a \\\\\nb' &&
    mm6Check.cacheStats.knownCommands <= mm6Check.cacheStats.limit,
    `MM6b/c/d/e check failed: ${JSON.stringify(mm6Check)}`
  );

  const settleCatchUp = await page.evaluate(async () => {
    const section = document.createElement('section');
    section.id = 'settle-tail-case';
    section.className = 'markdown';
    const nativeSpan = (source) =>
      `<span><span class="katex" data-copytex-latex="${source}"><span class="katex-mathml"><math><semantics><mrow><mtext>${source}</mtext></mrow><annotation encoding="application/x-tex">${source}</annotation></semantics></math></span></span></span>`;
    section.innerHTML = `<p id="settle-chain">有限集合 $S${nativeSpan('对')}n&gt;1${nativeSpan('的 rational rank 没有影响，因为 localization sequence 中有限域的 higher')}K$</p>`;
    document.querySelector('main').appendChild(section);

    const originalObserve = globalThis.MutationObserver.prototype.observe;
    globalThis.MutationObserver.prototype.observe = function () {};
    globalThis.__elmRestoreObserve = () => {
      globalThis.MutationObserver.prototype.observe = originalObserve;
    };

    await new Promise((resolve) => setTimeout(resolve, 500));

    const chainBefore = document.querySelectorAll('#settle-chain .elm-math-local-rendered .katex').length;
    const chain = document.querySelector('#settle-chain');
    chain.appendChild(document.createTextNode('-groups 只贡献 torsion。因此对 $n>1$，大体可以忽略 $S'));
    chain.appendChild(document.createTextNode('$ 对维数的影响。'));
    globalThis.__elmRestoreObserve();
    delete globalThis.__elmRestoreObserve;

    await new Promise((resolve) => setTimeout(resolve, 1200));

    return {
      chainBefore,
      chainAfter: document.querySelectorAll('#settle-chain .elm-math-local-rendered .katex').length,
      tailRescued: document.querySelectorAll('#settle-chain .elm-math-rescued-text').length,
      tailMath: document.querySelectorAll('#settle-chain .elm-math-rescued-text .katex').length
    };
  });
  assert(settleCatchUp.chainBefore > 0,
    'the native chain was not repaired before the tail arrived');
  assert(settleCatchUp.chainAfter === settleCatchUp.chainBefore,
    'the settle scan duplicated the repaired chain content');
  assert(settleCatchUp.tailRescued === 1 && settleCatchUp.tailMath === 2,
    `a streaming tail split across adjacent text nodes was not rescued: rescued ${settleCatchUp.tailRescued}, rendered ${settleCatchUp.tailMath}`);

  const segmentCacheCalls = await page.evaluate(() => {
    let calls = 0;
    const original = globalThis.katex.renderToString.bind(globalThis.katex);
    globalThis.katex.renderToString = (...args) => {
      calls++;
      return original(...args);
    };
    const texts = Array.from({ length: 12 }, (_, index) => `Text ${index}: $x_1 + y_2$.`);
    try {
      for (const text of texts) {
        if (!globalThis.ELMMathFixerCore.isSafeMixedTextMath(text)) return -1;
      }
      return calls;
    } finally {
      globalThis.katex.renderToString = original;
    }
  });
  assert(segmentCacheCalls > 0 && segmentCacheCalls < 12,
    'segment validation cache did not reuse repeated formula validation');

  await page.evaluate(() => {
    globalThis.__elmOriginalIsFixerEnabled = globalThis.ELMMathFixerUI.isFixerEnabled;
    globalThis.__elmOriginalGetFixerMode = globalThis.ELMMathFixerUI.getFixerMode;
    globalThis.ELMMathFixerUI.isFixerEnabled = () => false;
    globalThis.ELMMathFixerUI.getFixerMode = () => 'off';
    const cached = document.createElement('section');
    cached.id = 'cached-history-chat';
    cached.className = 'markdown';
    cached.hidden = true;
    cached.innerHTML = '<p>Cached history: $\\kappa_1(u)$.</p>';
    document.querySelector('main').appendChild(cached);
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    globalThis.ELMMathFixerUI.isFixerEnabled = globalThis.__elmOriginalIsFixerEnabled;
    globalThis.ELMMathFixerUI.getFixerMode = globalThis.__elmOriginalGetFixerMode;
    delete globalThis.__elmOriginalIsFixerEnabled;
    delete globalThis.__elmOriginalGetFixerMode;
    const cached = document.querySelector('#cached-history-chat');
    cached.hidden = false;
    cached.querySelector('p').appendChild(document.createTextNode(' Restored.'));
  });
  await page.waitForTimeout(1100);
  const cachedHistoryRendered = await page.evaluate(() =>
    document.querySelectorAll('#cached-history-chat .katex').length
  );
  assert(cachedHistoryRendered > 0,
    'showing a cached chat through an attribute-only change did not trigger math repair');

  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  await page.waitForTimeout(100);
  const restored = await page.evaluate(() => ({
    blocks: document.querySelectorAll('.elm-math-rescued-block').length,
    wrappers: document.querySelectorAll('.elm-math-rescued-wrapper').length,
    codeHosts: document.querySelectorAll('.elm-math-rescued-code').length,
    codeBlockEscapeRestored: document.querySelector('#code-block-escape-case code')?.textContent,
    codeBlockEscapeUnescapedLeft: document.querySelectorAll('#code-block-escape-case code.elm-math-code-unescaped').length,
    codeBlockMixedRestored: document.querySelector('#code-block-mixed-case code')?.textContent,
    codeBlockMixedUnescapedLeft: document.querySelectorAll('#code-block-mixed-case code.elm-math-code-unescaped').length,
    codeBlockLatexInlineRestored: document.querySelector('#code-block-latex-inline code')?.textContent,
    codeBlockLatexInlineUnescapedLeft: document.querySelectorAll('#code-block-latex-inline code.elm-math-code-unescaped').length,
    codeBlockLatexEnvRestored: document.querySelector('#code-block-latex-env code')?.textContent,
    codeBlockLatexEnvUnescapedLeft: document.querySelectorAll('#code-block-latex-env code.elm-math-code-unescaped').length,
    boundarySpacers: document.querySelectorAll('.elm-math-boundary-space').length,
    nativeBraceRepairs: document.querySelectorAll('.elm-math-native-brace-repair').length,
    codeBlockDocRestored: document.querySelector('#code-block-doc-case code')?.textContent,
    nativeBraceOriginal: document.querySelector('#native-paired-braces annotation[encoding="application/x-tex"]')?.textContent,
    localChains: document.querySelectorAll('.elm-math-local-chain').length,
    mispairedNativeOriginal: document.querySelectorAll('#mispaired-native .katex').length,
    mispairedChainOriginal: document.querySelectorAll('#mispaired-native-chain .katex').length,
    multipleOriginal: document.querySelectorAll('#mispaired-native-multiple .katex').length,
    multipleStrongText: document.querySelector('#mispaired-native-multiple > strong')?.textContent,
    mixedOriginal: document.querySelectorAll('#mixed-valid-and-mispaired .katex').length,
    mixedRescuedText: document.querySelectorAll('#mixed-valid-and-mispaired .elm-math-rescued-text').length,
    mixedStrongText: document.querySelector('#mixed-valid-and-mispaired > strong')?.textContent,
    unknownOriginal: document.querySelectorAll('#mispaired-native-unknown .katex').length,
    unknownRescuedText: document.querySelectorAll('#mispaired-native-unknown .elm-math-rescued-text').length,
    mixedEmphasisRestoredEm: document.querySelectorAll('#mixed-emphasis-inline em').length,
    mixedCrossingRestoredEm: document.querySelectorAll('#mixed-emphasis-crossing em').length,
    b4Fr5RestoredEm: document.querySelectorAll('#b4-fr5 em').length,
    setextHeadingVisible: getComputedStyle(document.querySelector('#setext-case > h1')).display !== 'none',
    splitMarkerUlVisible: getComputedStyle(document.querySelector('#split-marker-case > ul')).display !== 'none',
    splitMarkerUlClass: document.querySelector('#split-marker-case > ul')?.className
  }));
  assert(restored.blocks === 0 && restored.wrappers === 0 && restored.codeHosts === 0 && restored.boundarySpacers === 0 && restored.localChains === 0 && restored.nativeBraceRepairs === 0,
    `turning Fixer off did not restore the original DOM: ${JSON.stringify({ blocks: restored.blocks, wrappers: restored.wrappers, codeHosts: restored.codeHosts, boundarySpacers: restored.boundarySpacers, localChains: restored.localChains, nativeBraceRepairs: restored.nativeBraceRepairs })}`);
  assert(restored.codeBlockEscapeRestored?.includes('\\\\frac') && restored.codeBlockEscapeUnescapedLeft === 0,
    'turning Fixer off did not restore the escaped code block content');
  assert(restored.codeBlockMixedRestored?.includes('\\\\frac') && restored.codeBlockMixedUnescapedLeft === 0,
    'turning Fixer off did not restore the mixed code block content');
  assert(restored.codeBlockLatexInlineRestored === 'The ratio is $\\\\frac{1}{2}$.' && restored.codeBlockLatexInlineUnescapedLeft === 0,
    'turning Fixer off did not restore the inline latex code block content');
  assert(restored.codeBlockLatexEnvRestored?.includes('\\\\begin{aligned}') && restored.codeBlockLatexEnvUnescapedLeft === 0,
    'turning Fixer off did not restore the latex environment code block content');
  assert(restored.setextHeadingVisible, 'turning Fixer off left the original heading hidden');
  assert(restored.splitMarkerUlVisible && !restored.splitMarkerUlClass?.includes('elm-math-split-original'),
    'turning Fixer off left the empty list marker hidden');
  assert(restored.mispairedNativeOriginal === 1,
    'turning Fixer off did not restore the original mispaired native math');
  assert(restored.mispairedChainOriginal === 2,
    'turning Fixer off did not restore the original continuous native mismatch');
  assert(restored.multipleOriginal === 2 && restored.multipleStrongText === 'Cases (1), (2), and (3).',
    'turning Fixer off did not restore multiple local mismatches and bold markup');
  assert(restored.mixedOriginal === 1 && restored.mixedRescuedText === 0 && restored.mixedStrongText === '$w=-1$',
    'turning Fixer off did not restore mixed valid and mispaired inline math');
  assert(restored.mixedEmphasisRestoredEm === 1 && restored.mixedCrossingRestoredEm === 1 && restored.b4Fr5RestoredEm === 2,
    `FR5 did not restore original <em> nodes on toggle off: inline=${restored.mixedEmphasisRestoredEm}, crossing=${restored.mixedCrossingRestoredEm}, b4=${restored.b4Fr5RestoredEm}`);
  assert(restored.unknownOriginal === 1 && restored.unknownRescuedText === 0,
    'turning Fixer off did not restore an undefined-command local repair');
  assert(restored.nativeBraceOriginal === 'S=\\\\{(\\mathfrak{p})\\\\}',
    'turning Fixer off did not restore native doubled set braces');
  assert(restored.codeBlockDocRestored === '\\\\author{} and $\\\\frac{1}{2}$',
    `FR6d turning Fixer off reverted updated code block to stale chunk: ${restored.codeBlockDocRestored}`);

  await page.close();
  return { initial, afterMutation, restored };
}

async function runModernUiTest(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 500 } });
  await page.setContent(`<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; }
    header { align-items: center; background: #e5e5e5; display: flex; height: 92px; justify-content: space-between; padding: 0 30px; }
    aside { background: #eee; height: 408px; width: 270px; }
    nav { display: flex; flex-direction: column; width: 270px; }
    .nav-item { align-items: center; border: 0; display: flex; height: 54px; padding: 0 26px; width: 100%; }
    #tools { height: 42px; width: 90px; }
    .right { align-items: center; display: flex; gap: 10px; }
    .right button { height: 40px; }
    .composer { align-items: center; background: #ddd; bottom: 0; display: flex; gap: 8px; height: 56px; justify-content: flex-end; padding: 0 16px; position: absolute; width: 100%; }
    .composer button { height: 34px; }
    .banner { background: #fffbe6; font-size: 13px; height: 180px; padding: 16px 70px 16px 30px; position: relative; }
    .banner-dismiss { height: 34px; position: absolute; right: 16px; top: 16px; width: 34px; }
    @media (max-width: 1120px) { aside { display: none; } }
  </style></head><body>
    <div class="banner">Hi everyone! We're very happy to see everyone jumping into the new Claude/Anthropic models! However, please keep in mind that Opus is very expensive to the university. Try to rely on it only for your most difficult tasks, and use Sonnet for everything else. Check out the new Model Guides (under Tools) to see the relative costs of all the models ELM has to offer. <button class="banner-dismiss" id="banner-dismiss">&#215;</button></div>
    <header><button id="tools">Tools</button><div class="right"><button id="chat-icon">Chat</button><button id="api-key">Request an API Key</button></div></header>
    <aside><nav><button class="nav-item"><span>Prompts</span></button><button class="nav-item" id="model-guide"><span>Model Guide</span></button><button class="nav-item"><span>Folders</span></button></nav></aside>
    <main class="markdown"><p>Modern response.</p></main>
    <div class="composer"><button id="composer-attach">Attach</button><button id="composer-emoji">Emoji</button><button id="composer-send">Send</button></div>
  </body></html>`);
  await loadContentScripts(page);
  await page.waitForTimeout(500);

  const result = await page.evaluate(() => {
    const prompt = document.querySelector('#elm-math-fixer-prompt-button');
    const toggle = document.querySelector('#elm-math-fixer-toggle');
    return {
      promptInSidebar: prompt?.parentElement?.tagName === 'NAV',
      promptLabel: prompt?.querySelector('.elm-mf-launcher-label')?.textContent?.trim(),
      promptBeforePrompts: prompt?.nextElementSibling?.textContent?.trim() === 'Prompts',
      toggleBeforeChatIcon: toggle?.nextElementSibling?.id === 'chat-icon',
      toggleInComposer: Boolean(toggle?.closest('.composer')),
      toggleInBanner: Boolean(toggle?.closest('.banner')),
      toggleCompactClass: toggle?.classList.contains('elm-mf-compact'),
      toggleFallbackClass: toggle?.classList.contains('elm-mf-fallback'),
      switchRole: toggle?.getAttribute('role'),
      ariaChecked: toggle?.getAttribute('aria-checked'),
      enabledAttr: toggle?.dataset.enabled,
      labelVisible: getComputedStyle(toggle?.querySelector('.elm-mf-switch-label')).display !== 'none',
      trackVisible: getComputedStyle(toggle?.querySelector('.elm-mf-switch-track')).display !== 'none',
      powerIconHidden: getComputedStyle(toggle?.querySelector('.elm-mf-power-icon')).display === 'none',
      promptClass: prompt?.className
    };
  });

  assert(result.promptInSidebar && result.promptBeforePrompts && result.promptLabel === 'Math Fixer',
    `Math Fixer launcher is not in the expected sidebar position: ${JSON.stringify(result)}`);
  assert(result.toggleBeforeChatIcon,
    'Fixer switch is not placed left of the top bar control cluster');
  assert(!result.toggleInComposer,
    'Fixer switch was inserted into the bottom chat input bar');
  assert(!result.toggleInBanner,
    'Fixer switch was anchored to the dismissible message banner instead of the top bar');
  assert(!result.toggleCompactClass && !result.toggleFallbackClass,
    'wide layout still uses the compact Fixer switch');
  assert(result.switchRole === 'switch' && result.ariaChecked === 'true' && result.enabledAttr === 'true',
    'Fixer control is not an enabled role=switch');
  assert(result.labelVisible && result.trackVisible && result.powerIconHidden,
    'wide Fixer switch did not render label + track');

  await page.evaluate(() => document.querySelector('#elm-math-fixer-prompt-button').click());
  await page.evaluate(() => document.querySelector('#elm-math-fixer-workspace [data-tab="prompts"]').click());
  const copyButtons = await page.locator('#elm-math-fixer-workspace .elm-mf-copy').count();
  assert(copyButtons === 2, 'prompt catalog did not load in the modern UI workspace');
  await page.evaluate(() => document.querySelector('#elm-math-fixer-workspace .elm-mf-ws-back').click());

  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  const offState = await page.evaluate(() => {
    const toggle = document.querySelector('#elm-math-fixer-toggle');
    return {
      ariaChecked: toggle?.getAttribute('aria-checked'),
      enabledAttr: toggle?.dataset.enabled
    };
  });
  assert(offState.ariaChecked === 'false' && offState.enabledAttr === 'false',
    'clicking the Fixer switch did not toggle off');

  await page.setViewportSize({ width: 900, height: 500 });
  await page.waitForTimeout(300);
  const narrow = await page.evaluate(() => {
    const prompt = document.querySelector('#elm-math-fixer-prompt-button');
    const toggle = document.querySelector('#elm-math-fixer-toggle');
    const rect = toggle.getBoundingClientRect();
    return {
      promptHidden: getComputedStyle(prompt).display === 'none',
      powerIconVisible: getComputedStyle(toggle.querySelector('.elm-mf-power-icon')).display !== 'none',
      labelHidden: getComputedStyle(toggle.querySelector('.elm-mf-switch-label')).display === 'none',
      trackHidden: getComputedStyle(toggle.querySelector('.elm-mf-switch-track')).display === 'none',
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      switchVisible: getComputedStyle(toggle).display !== 'none'
    };
  });
  assert(narrow.promptHidden, 'prompt launcher should be hidden when the sidebar is unavailable');
  assert(narrow.powerIconVisible && narrow.labelHidden && narrow.trackHidden && narrow.switchVisible,
    'narrow layout did not switch the Fixer control into compact power-icon mode');
  assert(narrow.width === 42 && narrow.height === 42,
    `narrow compact switch size unexpected: ${narrow.width}x${narrow.height}`);

  await page.close();
  return { wide: result, narrow };
}

async function runNoTopBarControlsTest(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 500 } });
  await page.setContent(`<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; }
    header { background: #e5e5e5; height: 92px; }
    main.markdown { padding: 10px; }
    .composer { align-items: center; background: #ddd; bottom: 0; display: flex; gap: 8px; height: 56px; justify-content: flex-end; padding: 0 16px; position: absolute; width: 100%; }
    .composer button { height: 34px; }
    .banner { background: #fffbe6; height: 120px; padding: 14px; position: relative; }
    .banner-dismiss { height: 34px; position: absolute; right: 16px; top: 16px; width: 34px; }
  </style></head><body>
    <div class="banner">Dismissible message banner with its own dismiss control. <button class="banner-dismiss" id="banner-dismiss">&#215;</button></div>
    <header></header>
    <main class="markdown"><p>No top bar controls.</p></main>
    <div class="composer"><button id="composer-attach">Attach</button><button id="composer-emoji">Emoji</button><button id="composer-send">Send</button></div>
  </body></html>`);
  await loadContentScripts(page);
  await page.waitForTimeout(500);

  const result = await page.evaluate(() => {
    const toggle = document.querySelector('#elm-math-fixer-toggle');
    const rect = toggle?.getBoundingClientRect();
    return {
      compact: toggle?.classList.contains('elm-mf-compact'),
      fallback: toggle?.classList.contains('elm-mf-fallback'),
      powerIconVisible: Boolean(toggle && getComputedStyle(toggle.querySelector('.elm-mf-power-icon')).display !== 'none'),
      width: Math.round(rect?.width || 0),
      height: Math.round(rect?.height || 0),
      positionFixed: getComputedStyle(toggle).position === 'fixed',
      inComposer: Boolean(toggle?.closest('.composer')),
      inBanner: Boolean(toggle?.closest('.banner'))
    };
  });
  assert(result.compact && result.fallback && result.powerIconVisible && result.positionFixed &&
    result.width === 42 && result.height === 42,
    'a missing top bar did not fall back to the compact power-icon Fixer control');
  assert(!result.inComposer,
    'without top bar controls the Fixer switch was inserted into the chat input bar');
  assert(!result.inBanner,
    'a lone banner dismiss control was treated as a top bar anchor');
  await page.close();
  return result;
}

async function runSearchResultsAnchorTest(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  await page.setContent(`<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; }
    header { align-items: center; background: #e5e5e5; display: flex; height: 92px; justify-content: space-between; padding: 0 30px; }
    .right { align-items: center; display: flex; gap: 10px; }
    .right button { height: 40px; }
    main.markdown { padding: 10px 30px 200px 560px; }
    main.markdown ul { list-style: disc; margin: 8px 0; padding-left: 20px; }
    main.markdown li { line-height: 28px; }
    main.markdown li a { display: inline-block; height: 24px; line-height: 24px; }
    .composer { background: #ddd; bottom: 0; height: 56px; position: fixed; width: 100%; }
    .composer textarea { height: 40px; width: 100%; }
  </style></head><body>
    <header><button id="tools">Tools</button><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button><button id="responsible-ai">Responsible AI</button><button id="support">Support</button></div></header>
    <main class="markdown" id="search-main"><p>Search results used for answer:</p><ul id="search-results"><li><a href="https://example.com/1">ag.algebraic geometry - Tannakian de Rham fundamental group</a></li><li><a href="https://example.com/2">arXiv:1303.6484v6 [math.NT] 24 Jan 2017</a></li><li><a href="https://example.com/3">Tannaka duality revisited</a></li><li><a href="https://example.com/4">Tannaka-Krein duality</a></li></ul></main>
    <div class="composer"><textarea>Ask anything...</textarea></div>
  </body></html>`);
  await loadContentScripts(page);
  await page.waitForTimeout(600);

  const state = () => page.evaluate(() => {
    const toggle = document.querySelector('#elm-math-fixer-toggle');
    return {
      missing: !toggle,
      parent: toggle?.parentElement?.id || toggle?.parentElement?.tagName,
      next: toggle?.nextElementSibling?.id || null,
      inContent: Boolean(toggle?.closest('main, article, ul, ol, li, p')),
      inMarkdown: Boolean(toggle?.closest('.markdown')),
      compact: Boolean(toggle?.classList.contains('elm-mf-compact')),
      fallback: Boolean(toggle?.classList.contains('elm-mf-fallback'))
    };
  });

  // Search result links sit in the top half of the viewport and satisfy the
  // old geometric filters; they must never win the top bar anchor vote.
  let result = await state();
  assert(!result.missing, 'search results page did not create the Fixer switch');
  assert(result.parent === 'top-bar-right' && result.next === 'chat-icon',
    'search result links hijacked the Fixer switch anchor');
  assert(!result.inContent && !result.inMarkdown && !result.compact && !result.fallback,
    'Fixer switch docked into body content instead of the top bar');

  // A previously misdocked switch (e.g. inserted by an older version into a
  // search result item) must heal back to the top bar on the next scan.
  await page.evaluate(() => {
    const toggle = document.querySelector('#elm-math-fixer-toggle');
    const victim = document.querySelector('#search-results li:nth-child(2) a');
    victim.parentElement.insertBefore(toggle, victim);
  });
  await page.waitForTimeout(800);
  result = await state();
  assert(result.parent === 'top-bar-right' && !result.inContent && !result.inMarkdown,
    'a misdocked Fixer switch did not heal back to the top bar');

  // Without an explicit top bar label row, content links must never be
  // elected as the anchor: the switch either keeps its existing docked spot
  // (transient re-render preservation) or falls back to compact, but it must
  // not move into the results list.
  await page.evaluate(() => {
    document.querySelector('#api-key')?.remove();
    document.querySelector('#responsible-ai')?.remove();
    document.querySelector('#support')?.remove();
    document.querySelector('#chat-icon')?.remove();
    const solo = document.createElement('button');
    solo.id = 'solo-tool';
    solo.style.height = '40px';
    solo.textContent = 'Tools';
    document.querySelector('#top-bar-right').appendChild(solo);
  });
  await page.waitForTimeout(800);
  result = await state();
  assert(!result.inContent && !result.inMarkdown,
    'content links were elected as the top bar anchor without an explicit label');

  await page.close();
  return result;
}

async function runWelcomePageTest(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.setContent(`<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; }
    header { align-items: center; background: #e5e5e5; display: flex; height: 92px; justify-content: space-between; padding: 0 30px; }
    #tools { height: 42px; width: 90px; }
    .right { align-items: center; display: flex; gap: 10px; }
    .right button { height: 40px; }
    .banner { background: #fffbe6; font-size: 13px; height: 90px; padding: 14px 60px 14px 24px; position: relative; }
    .banner-dismiss { height: 34px; position: absolute; right: 16px; top: 16px; width: 34px; }
    .composer { background: #ddd; left: 350px; position: absolute; top: 58%; width: 700px; }
    .composer-input { background: #fff; box-sizing: border-box; height: 44px; padding: 10px; width: 100%; }
    .composer-row { align-items: center; display: flex; gap: 8px; padding: 8px 12px; }
    .composer-row button { height: 34px; }
    #model-menu { background: #fff; border: 1px solid #ccc; position: fixed; top: 0; z-index: 500; }
  </style></head><body>
    <div class="banner">Cost banner. <button class="banner-dismiss" id="banner-dismiss">&#215;</button></div>
    <header><button id="tools">Tools</button><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button><button id="responsible-ai">Responsible AI</button><button id="support">Support</button><button id="avatar">Account</button></div></header>
    <div class="composer"><div class="composer-input" contenteditable="true">Ask anything...</div><div class="composer-row"><button id="composer-plus">+</button><button id="composer-empty">Empty Prompt</button><button id="composer-model">GPT 5.6 Sol</button><button id="composer-web">Include Web Search</button><button id="composer-image">Image</button><button id="composer-send">Send</button></div></div>
  </body></html>`);
  await loadContentScripts(page);
  await page.waitForTimeout(800);

  const state = () => page.evaluate(() => {
    const toggle = document.querySelector('#elm-math-fixer-toggle');
    const prompt = document.querySelector('#elm-math-fixer-prompt-button');
    return {
      toggleMissing: !toggle,
      toggleInComposer: Boolean(toggle?.closest('.composer')),
      toggleInMenu: Boolean(toggle?.closest('#model-menu')),
      toggleCompact: Boolean(toggle?.classList.contains('elm-mf-compact')),
      toggleFallback: Boolean(toggle?.classList.contains('elm-mf-fallback')),
      toggleParent: toggle?.parentElement?.id || toggle?.parentElement?.tagName,
      toggleNext: toggle?.nextElementSibling?.id || null,
      promptHidden: getComputedStyle(prompt).display === 'none',
      guideAbsent: !document.getElementById('elm-math-fixer-tools-guide')
    };
  });

  // Welcome page: no message container and a closed sidebar must still dock
  // the switch into the top bar row, and the composer row (six controls,
  // above the old 70% line on tall viewports) must never win the anchor vote.
  let result = await state();
  assert(!result.toggleMissing, 'welcome page did not create the Fixer switch');
  assert(result.toggleParent === 'top-bar-right' && result.toggleNext === 'chat-icon',
    'welcome page did not dock the Fixer switch left of the top bar cluster');
  assert(!result.toggleInComposer && !result.toggleCompact && !result.toggleFallback,
    'welcome page placed the Fixer switch in the composer or in compact mode');
  assert(result.promptHidden, 'welcome page should hide the prompt launcher without the sidebar');
  assert(result.guideAbsent, 'the removed onboarding guide bubble came back');

  // A model picker menu covering the leftmost top bar control must not drag
  // the switch into the menu or into compact mode: the switch stays docked
  // and the menu simply covers it.
  await page.evaluate(() => {
    const icon = document.querySelector('#chat-icon').getBoundingClientRect();
    const menu = document.createElement('div');
    menu.id = 'model-menu';
    menu.style.left = `${icon.left - 20}px`;
    menu.style.width = `${icon.width + 40}px`;
    menu.style.height = '100vh';
    document.body.appendChild(menu);
  });
  await page.waitForTimeout(800);
  result = await state();
  assert(result.toggleParent === 'top-bar-right' && !result.toggleInMenu &&
    !result.toggleCompact && !result.toggleFallback,
    'an open menu bounced the docked Fixer switch out of the top bar');
  assert(result.toggleNext === 'api-key',
    'Fixer switch did not re-anchor to the closest visible top bar control under the menu');

  // With the whole top bar row covered, an already docked switch must stay
  // exactly where it is instead of moving or changing mode.
  await page.evaluate(() => {
    const menu = document.querySelector('#model-menu');
    menu.style.left = '0px';
    menu.style.width = '100vw';
  });
  await page.waitForTimeout(800);
  result = await state();
  assert(result.toggleParent === 'top-bar-right' && result.toggleNext === 'api-key' &&
    !result.toggleCompact && !result.toggleInMenu,
    'a full overlay moved the docked Fixer switch or changed its mode');

  await page.evaluate(() => document.querySelector('#model-menu').remove());
  await page.waitForTimeout(800);
  result = await state();
  assert(result.toggleParent === 'top-bar-right' && result.toggleNext === 'chat-icon',
    'closing the menu did not restore the Fixer switch position');

  await page.evaluate(() => document.querySelector('.banner').remove());
  await page.waitForTimeout(800);
  result = await state();
  assert(result.toggleParent === 'top-bar-right' && result.toggleNext === 'chat-icon' &&
    !result.toggleCompact,
    'dismissing the banner did not keep the Fixer switch docked');

  await page.close();
  return result;
}

async function runRepairedContainerStreamingTests(browser) {
  const results = {};
  for (const type of ['characterData', 'mixedChildren']) {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><html><body><main class="markdown" id="repaired-stream"><p>$$x +</p><p>y$$</p><p id="real-stream">Streaming text</p></main></body></html>');
    await loadContentScripts(page);
    await page.waitForTimeout(1000);
    const fixture = await page.evaluate(() => ({
      marked: document.querySelector('#repaired-stream').classList.contains('elm-math-rescued-container'),
      repaired: Boolean(document.querySelector('#repaired-stream > .elm-math-rescued-block .katex')),
      quiet: globalThis.ELMMathFixerRuntime.isMathQuiet()
    }));
    assert(fixture.marked && fixture.repaired && fixture.quiet,
      `repaired streaming fixture must start repaired and quiet: ${JSON.stringify(fixture)}`);
    const active = await page.evaluate(async (type) => {
      const runtime = globalThis.ELMMathFixerRuntime;
      const target = document.querySelector('#real-stream');
      for (let i = 0; i < 4; i++) {
        if (type === 'characterData') {
          target.firstChild.appendData(` token ${i}`);
        } else {
          const self = document.createElement('span');
          self.className = 'elm-math-boundary-space';
          target.replaceChildren(self, document.createTextNode(`Real token ${i}`));
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      globalThis.__quietCallback = false;
      runtime.runWhenMathQuiet(() => { globalThis.__quietCallback = true; });
      return { quiet: runtime.isMathQuiet(), callback: globalThis.__quietCallback };
    }, type);
    assert(!active.quiet && !active.callback,
      `${type} mutations inside a repaired original container did not defer the quiet callback: ${JSON.stringify(active)}`);
    await page.waitForFunction(() => globalThis.__quietCallback, null, { timeout: 5000 });
    assert(await page.evaluate(() => globalThis.ELMMathFixerRuntime.isMathQuiet()),
      `${type} streaming did not become quiet after real mutations stopped`);
    results[type] = true;
    await page.close();
  }
  return results;
}

async function runStreamingToggleTests(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  await page.setContent(`<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; }
    header { align-items: center; background: #e5e5e5; display: flex; height: 92px; justify-content: space-between; padding: 0 30px; }
    .right { align-items: center; display: flex; gap: 10px; }
    .right button { height: 40px; }
    main.markdown { padding: 10px 30px 200px; }
    .composer { align-items: center; background: #ddd; bottom: 0; display: flex; gap: 8px; height: 56px; justify-content: flex-end; padding: 0 16px; position: fixed; width: 100%; }
    .composer button { height: 34px; }
  </style></head><body>
    <header><button id="tools">Tools</button><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
    <main class="markdown" id="stream-main"><p>History: $x_1 + y_2$.</p><p>Filler one.</p><p>Filler two.</p></main>
    <div class="composer"><button id="composer-send">Send</button></div>
  </body></html>`);
  await loadContentScripts(page);
  await page.waitForTimeout(600);

  const docked = await page.evaluate(() => {
    const toggle = document.querySelector('#elm-math-fixer-toggle');
    return {
      connected: Boolean(toggle?.isConnected),
      parent: toggle?.parentElement?.id || null,
      next: toggle?.nextElementSibling?.id || null
    };
  });
  assert(docked.connected && docked.parent === 'top-bar-right' && docked.next === 'chat-icon',
    'streaming test did not start with a docked Fixer switch');

  // Single burst must stay immediate: one append then toggle off restores quickly.
  await page.evaluate(() => {
    const p = document.createElement('p');
    p.id = 'burst-math';
    p.textContent = 'Burst: $a_1 + b_2$.';
    document.querySelector('#stream-main').appendChild(p);
  });
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  await page.waitForTimeout(600);
  const burstOff = await page.evaluate(() => ({
    enabled: globalThis.ELMMathFixerUI.isFixerEnabled(),
    blocks: document.querySelectorAll('#stream-main .elm-math-rescued-block, #stream-main .elm-math-rescued-wrapper').length
  }));
  assert(burstOff.enabled === false, 'single-burst toggle off did not flip state instantly');
  assert(burstOff.blocks === 0, 'single-burst toggle off was wrongly deferred by the quiet gate');
  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  await page.waitForTimeout(800);

  // Sustained streaming: rapid token growth + top-bar send->stop swap mid-stream,
  // toggle off mid-stream. State must flip instantly; content restore waits for
  // quiet; the switch must never detach or bounce into the composer.
  await page.evaluate(async () => {
    const main = document.querySelector('#stream-main');
    globalThis.__elmStreamDone = false;
    (async () => {
      for (let i = 0; i < 10; i++) {
        const p = document.createElement('p');
        p.className = 'stream-chunk';
        p.textContent = `Stream chunk ${i}: $s_${i} + t_${i}$ with filler text to grow the page.`;
        main.appendChild(p);
        if (i === 4) {
          document.querySelector('#composer-send')?.remove();
          const stop = document.createElement('button');
          stop.id = 'composer-stop';
          stop.textContent = 'Stop';
          document.querySelector('.composer').appendChild(stop);
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      globalThis.__elmStreamDone = true;
    })();
  });
  await page.waitForTimeout(550);
  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  const midStream = await page.evaluate(() => ({
    enabled: globalThis.ELMMathFixerUI.isFixerEnabled(),
    connected: Boolean(document.querySelector('#elm-math-fixer-toggle')?.isConnected),
    inComposer: Boolean(document.querySelector('#elm-math-fixer-toggle')?.closest('.composer'))
  }));
  assert(midStream.enabled === false, 'streaming toggle off did not flip state instantly');
  assert(midStream.connected && !midStream.inComposer,
    'Fixer switch detached or bounced into the composer during streaming re-render');
  await page.waitForFunction(() => globalThis.__elmStreamDone === true, null, { timeout: 10000 });
  await page.waitForTimeout(2600);
  const afterQuiet = await page.evaluate(() => ({
    enabled: globalThis.ELMMathFixerUI.isFixerEnabled(),
    connected: Boolean(document.querySelector('#elm-math-fixer-toggle')?.isConnected),
    parent: document.querySelector('#elm-math-fixer-toggle')?.parentElement?.id || null,
    inComposer: Boolean(document.querySelector('#elm-math-fixer-toggle')?.closest('.composer')),
    blocks: document.querySelectorAll('#stream-main .elm-math-rescued-block').length,
    wrappers: document.querySelectorAll('#stream-main .elm-math-rescued-wrapper').length,
    chains: document.querySelectorAll('#stream-main .elm-math-local-chain').length
  }));
  assert(afterQuiet.connected && afterQuiet.parent === 'top-bar-right' && !afterQuiet.inComposer,
    'Fixer switch did not stay docked across streaming and top-bar swap');
  assert(afterQuiet.blocks === 0 && afterQuiet.wrappers === 0 && afterQuiet.chains === 0,
    'streaming toggle off did not restore the original DOM after quiet');

  // Rapid re-click guard: off->on->off quickly ends in the last state with content matching.
  await page.evaluate(() => {
    document.querySelector('#elm-math-fixer-toggle').click();
    document.querySelector('#elm-math-fixer-toggle').click();
  });
  await page.waitForTimeout(2500);
  const rapid = await page.evaluate(() => ({
    enabled: globalThis.ELMMathFixerUI.isFixerEnabled(),
    blocks: document.querySelectorAll('#stream-main .elm-math-rescued-block').length,
    wrappers: document.querySelectorAll('#stream-main .elm-math-rescued-wrapper').length
  }));
  assert(rapid.enabled === false && rapid.blocks === 0 && rapid.wrappers === 0,
    'rapid double toggle did not settle on the last (off) state with restored DOM');

  await page.close();
  return { docked: docked.parent, afterQuietParent: afterQuiet.parent };
}

async function runScrollPinTests(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  let paragraphs = '';
  for (let i = 0; i < 24; i++) {
    paragraphs += `<p id="pin-p${i}">Message ${i}: $$a_{${i}} + b_{${i}} = c_{${i}}$$ tail text to fill the line.</p>`;
  }
  await page.setContent(`<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; }
    header { align-items: center; background: #e5e5e5; display: flex; height: 92px; justify-content: space-between; padding: 0 30px; }
    .right { align-items: center; display: flex; gap: 10px; }
    .right button { height: 40px; }
    #chat-scroll { height: 300px; margin: 10px 30px; overflow-y: auto; border: 1px solid #ccc; }
    #chat-scroll .markdown { padding: 8px; }
    #chat-scroll p { margin: 10px 0; }
  </style></head><body>
    <header><button id="tools">Tools</button><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
    <div id="chat-scroll"><main class="markdown" id="pin-main">${paragraphs}</main></div>
  </body></html>`);
  await loadContentScripts(page);
  await page.waitForTimeout(900);

  const remaining = () => page.evaluate(() => {
    const scroller = document.querySelector('#chat-scroll');
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  });

  // Start from ON (repaired), pin to bottom, toggle OFF then ON: must re-pin.
  await page.evaluate(() => document.querySelector('#chat-scroll').scrollTop =
    document.querySelector('#chat-scroll').scrollHeight);
  await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  await page.waitForTimeout(2600);
  let bottomOff = await remaining();
  assert(bottomOff <= 40, `bottom pin lost after toggle off: ${bottomOff}px from bottom`);
  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  // Simulate a late settle scan landing after the first restore.
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const p = document.createElement('p');
    p.id = 'pin-late';
    p.textContent = 'Late: $l_1 + l_2$.';
    document.querySelector('#pin-main').appendChild(p);
  });
  await page.waitForTimeout(2600);
  let bottomOn = await remaining();
  assert(bottomOn <= 40, `bottom pin lost after toggle on + late growth: ${bottomOn}px from bottom`);

  // Center-reading: anchor paragraph must stay in view across a toggle.
  const centerId = await page.evaluate(() => {
    const scroller = document.querySelector('#chat-scroll');
    scroller.scrollTop = Math.floor((scroller.scrollHeight - scroller.clientHeight) / 2);
    const rect = scroller.getBoundingClientRect();
    const el = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const p = el?.closest?.('p');
    return p?.id || null;
  });
  assert(centerId, 'could not find a center anchor paragraph');
  await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  await page.waitForTimeout(2600);
  const centerVisible = await page.evaluate((id) => {
    const scroller = document.querySelector('#chat-scroll');
    const target = document.getElementById(id);
    if (!target) return false;
    const s = scroller.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    return r.bottom >= s.top - 40 && r.top <= s.bottom + 40;
  }, centerId);
  assert(centerVisible, `center anchor ${centerId} left the viewport after toggle`);

  // Short content: barely scrollable before repair must not count as
  // bottom-following; a top-anchored reader stays at top across off->on even
  // though the repaired height grows the scroll range.
  await page.evaluate(() => {
    let html = '';
    for (let i = 0; i < 6; i++) {
      html += `<p id="short-p${i}">Short ${i}: $$s_{${i}} + t_{${i}} = u_{${i}}$$ end.</p>`;
    }
    document.querySelector('#pin-main').innerHTML = html;
    document.querySelector('#chat-scroll').scrollTop = 0;
  });
  await page.waitForTimeout(900);
  const shortBefore = await page.evaluate(() => {
    const scroller = document.querySelector('#chat-scroll');
    return {
      max: scroller.scrollHeight - scroller.clientHeight,
      top: scroller.scrollTop,
      enabled: globalThis.ELMMathFixerUI.isFixerEnabled()
    };
  });
  assert(shortBefore.max <= 40 && shortBefore.top === 0,
    `short-content fixture invalid: max=${shortBefore.max}, top=${shortBefore.top}`);
  // Normalize to OFF first (repairs cleared), then top-anchored OFF->ON.
  await page.evaluate(() => {
    if (globalThis.ELMMathFixerUI.isFixerEnabled()) {
      document.querySelector('#elm-math-fixer-toggle').click();
    }
  });
  await page.waitForTimeout(2600);
  await page.evaluate(() => {
    document.querySelector('#chat-scroll').scrollTop = 0;
    if (!globalThis.ELMMathFixerUI.isFixerEnabled()) {
      document.querySelector('#elm-math-fixer-toggle').click();
    }
  });
  await page.waitForTimeout(2600);
  const shortAfter = await page.evaluate(() => {
    const scroller = document.querySelector('#chat-scroll');
    return {
      max: scroller.scrollHeight - scroller.clientHeight,
      top: scroller.scrollTop,
      wrappers: document.querySelectorAll('#pin-main .elm-math-rescued-wrapper').length
    };
  });
  assert(shortAfter.max > 120,
    `short-content fixture did not grow a scroll range: max=${shortAfter.max}`);
  assert(shortAfter.wrappers > 0, 'short content was not repaired on toggle on');
  assert(shortAfter.top <= 40,
    `short content yanked from top on toggle on: scrollTop=${shortAfter.top}, max=${shortAfter.max}`);

  await page.close();
  return { centerId, bottomOn };
}

async function runToggleGateTests(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  let paragraphs = '';
  for (let i = 0; i < 12; i++) {
    paragraphs += `<p id="gate-p${i}">Gate ${i}: $$g_{${i}} + h_{${i}} = k_{${i}}$$ filler text here.</p>`;
  }
  await page.setContent(`<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; }
    header { align-items: center; background: #e5e5e5; display: flex; height: 92px; justify-content: space-between; padding: 0 30px; }
    .right { align-items: center; display: flex; gap: 10px; }
    .right button { height: 40px; }
    #gate-scroll { height: 300px; margin: 10px 30px; overflow-y: auto; border: 1px solid #ccc; }
    #gate-scroll .markdown { padding: 8px; }
    #gate-scroll p { margin: 10px 0; }
  </style></head><body>
    <header><button id="tools">Tools</button><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
    <div id="gate-scroll"><main class="markdown" id="gate-main">${paragraphs}</main></div>
  </body></html>`);
  await loadContentScripts(page);
  await page.waitForTimeout(900);

  // 1. Our own toggle-off teardown must not trip the quiet gate.
  const quietBefore = await page.evaluate(() => globalThis.ELMMathFixerRuntime.isMathQuiet());
  assert(quietBefore === true, 'gate test did not start quiet');
  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  await page.waitForTimeout(450);
  const quietAfterOff = await page.evaluate(() => ({
    quiet: globalThis.ELMMathFixerRuntime.isMathQuiet(),
    blocks: document.querySelectorAll('#gate-main .elm-math-rescued-block').length,
    wrappers: document.querySelectorAll('#gate-main .elm-math-rescued-wrapper').length
  }));
  assert(quietAfterOff.quiet === true, 'toggle-off teardown polluted the quiet gate');
  assert(quietAfterOff.blocks === 0 && quietAfterOff.wrappers === 0, 'toggle off did not restore');

  // 2. Re-enable must act immediately, not deferred ~1.5s by a stale gate.
  await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
  await page.waitForTimeout(700);
  const immediateOn = await page.evaluate(() => ({
    enabled: globalThis.ELMMathFixerUI.isFixerEnabled(),
    wrappers: document.querySelectorAll('#gate-main .elm-math-rescued-wrapper').length
  }));
  assert(immediateOn.enabled === true && immediateOn.wrappers > 0,
    'toggle on was deferred by a stale quiet gate');

  // 3. Alternating cycles preserve position with pin-aware invariants:
  // top-pinned stays at top, bottom-pinned stays at bottom, middle keeps the
  // captured anchor at its viewport offset. (ON/OFF legitimately changes total
  // height, so a fixed paragraph cannot stay put in all cases.)
  for (let cycle = 0; cycle < 5; cycle++) {
    const before = await page.evaluate(() => {
      const scroller = document.querySelector('#gate-scroll');
      const max = scroller.scrollHeight - scroller.clientHeight;
      const saved = globalThis.ELMMathFixerRepair.captureScrollAnchor();
      return {
        top: Math.round(scroller.scrollTop),
        remaining: Math.round(max - scroller.scrollTop),
        max: Math.round(max),
        anchorId: saved?.anchor.id || null,
        anchorTop: saved ? Math.round(saved.anchor.getBoundingClientRect().top) : null
      };
    });
    assert(before.anchorId, `could not capture an anchor before toggle cycle ${cycle}`);
    const mode = before.top <= 40 ? 'top' : (before.max > 120 && before.remaining <= 40 ? 'bottom' : 'middle');
    await page.evaluate(() => document.querySelector('#elm-math-fixer-toggle').click());
    await page.waitForTimeout(650);
    const check = await page.evaluate((args) => {
      const scroller = document.querySelector('#gate-scroll');
      const max = scroller.scrollHeight - scroller.clientHeight;
      const out = { top: Math.round(scroller.scrollTop), remaining: Math.round(max - scroller.scrollTop) };
      if (args.mode === 'middle') {
        const target = document.getElementById(args.anchorId);
        out.missing = !target;
        if (target) out.anchorTop = Math.round(target.getBoundingClientRect().top);
      }
      return out;
    }, { mode, anchorId: before.anchorId });
    if (mode === 'top') {
      assert(check.top <= 40, `top pin lost after toggle cycle ${cycle}: scrollTop=${check.top}`);
    } else if (mode === 'bottom') {
      assert(check.remaining <= 40, `bottom pin lost after toggle cycle ${cycle}: ${check.remaining}px from bottom`);
    } else {
      assert(!check.missing, `anchor ${before.anchorId} detached after toggle cycle ${cycle}`);
      assert(Math.abs(check.anchorTop - before.anchorTop) <= 80,
        `anchor ${before.anchorId} moved ${before.anchorTop}->${check.anchorTop} across toggle cycle ${cycle}`);
    }
  }

  await page.close();
  return { anchorId: 'pin-aware-per-cycle' };
}

async function runIdempotencyAndDistributionTests(browser) {
  const nativeKatex = (source) =>
    `<span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">${source}</annotation></semantics></math></span></span>`;
  const fullKatex = (source, glyphs) =>
    `<span class="katex copytex-interactive" data-copytex-ready="1" data-copytex-latex="${source}"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mtext>g</mtext></mrow><annotation encoding="application/x-tex">${source}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span class="base"><span class="strut" style="height: 1em;"></span><span class="mord mathnormal">${glyphs}</span></span></span></span>`;

  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
    <main>
      <section class="markdown" id="prop-idempotency-case"><blockquote><p id="prop-p"><strong>Proposition（待证）.</strong> 设 ${nativeKatex('p\\notin S')}。则 ${nativeKatex('p')}-adic 实现诱导同构
$$
\\mathcal G^{\\mathrm{cris},\\mathrm{dR}}<em>{S\\cup\\{p\\}}\\ \\xrightarrow{\\ \\sim\\ }\\ \\mathcal G^{MT}</em>{\\mathbb Q,S}\\otimes\\mathbb Q_p ,
$$
且在此同构下 $ b_p=(\\eta^{\\mathrm{ur}}<em>p)^{-1} $,</em><em>$ s</em>{\\sigma_H} <span>${nativeKatex('对应')}</span> \\mathbb G_m $-等变 cocycle 描述。因此本文的主定理在 mixed Tate 情形回到 [BKL, Thm 3.2] + [CDC20a]。</p></blockquote></section>
      <section class="markdown" id="full-katex-heal-case"><blockquote><p id="full-p"><strong>Proposition.</strong> Set ${fullKatex('p\\notin S', 'p∉S')}. Then ${fullKatex('p', 'p')}-adic gives
$$
\\mathcal G^{D}<em>{S\\cup\\{p\\}}\\to \\mathcal G^{MT}</em>{\\mathbb Q,S}\\otimes R ,
$$
and $ b_p=(\\eta^{U}<em>p)^{-1} $,</em><span class="elm-math-local-chain" data-raw-text="$ s{H} $ CC $ G_m $"><span class="elm-math-local-original" style="display: none;"><em>$ s</em>{H} <span>${fullKatex('CC', 'CC')}</span> G_m $</span><span class="elm-math-local-rendered">${fullKatex('s{H}', 'sσH')} ${fullKatex('G_m', 'Gm')}</span></span> tail.</p></blockquote></section>
      <section class="markdown" id="distribution-case">
        <p id="distribution-p">Let <span><span class="katex"><annotation encoding="application/x-tex">\\xi</annotation></span></span> be a primitive <span><span class="katex"><annotation encoding="application/x-tex">r</annotation></span></span>-th root of unity and put <span><span class="katex"><annotation encoding="application/x-tex">c=p^{n-1}</annotation></span></span>. The distribution relation gives $ \\operatorname{Li}<em>n^{\\mathfrak u}(\\xi)=c\\sum</em>{x^p=\\xi}\\operatorname{Li}_n^{\\mathfrak u}(x) $.</p>
      </section>
      <section class="markdown" id="split-em-textnodes-case"></section>
    </main>
  </body></html>`);
  await page.evaluate(() => {
    const host = document.querySelector('#split-em-textnodes-case');
    const bq = document.createElement('blockquote');
    const p = document.createElement('p');
    p.id = 'split-em-p';
    const katex1 = document.createElement('span');
    katex1.className = 'katex';
    katex1.innerHTML = '<annotation encoding="application/x-tex">p\\notin S</annotation>';
    p.appendChild(document.createTextNode('设 '));
    p.appendChild(katex1);
    p.appendChild(document.createTextNode(' 且 $$ \\mathcal G^{D}'));
    p.appendChild(document.createTextNode(''));
    const em1 = document.createElement('em');
    em1.appendChild(document.createTextNode('{S\\cup\\{p\\}}'));
    em1.appendChild(document.createTextNode('\\to \\mathcal G^{MT}'));
    p.appendChild(em1);
    p.appendChild(document.createTextNode('{\\mathbb Q,S}\\otimes\\mathbb Q_p $$ 且 $ b'));
    const em2 = document.createElement('em');
    em2.appendChild(document.createTextNode('p=(\\eta^{\\mathrm{ur}}'));
    p.appendChild(em2);
    p.appendChild(document.createTextNode('p)^{-1} $, 结束。'));
    bq.appendChild(p);
    host.appendChild(bq);
  });
  await loadContentScripts(page);
  await page.waitForTimeout(900);

  const initial = await page.evaluate(() => {
    const propRoot = document.querySelector('#prop-idempotency-case');
    const propChains = [...propRoot.querySelectorAll('.elm-math-local-rendered annotation[encoding="application/x-tex"]')].map((a) => a.textContent || '');
    const propAnnotations = [...propRoot.querySelectorAll('annotation[encoding="application/x-tex"]')].map((a) => a.textContent || '');
    const fullAnnotations = [...document.querySelectorAll('#full-katex-heal-case annotation[encoding="application/x-tex"]')].map((a) => a.textContent || '');
    const distP = document.querySelector('#distribution-p');
    const splitEmP = document.querySelector('#split-em-p');
    const splitEmRescued = splitEmP.querySelectorAll('.elm-math-rescued-text').length;
    const splitEmTex = [...splitEmP.querySelectorAll('.elm-math-rescued-text annotation[encoding="application/x-tex"]')].map((a) => a.textContent || '');
    return {
      propChains,
      proseKept: (propRoot.textContent || '').includes('对应'),
      propAnnotations,
      fullAnnotations,
      distRescued: distP.querySelectorAll('.elm-math-rescued-text').length,
      distEm: distP.querySelectorAll(':scope em').length,
      distTex: [...distP.querySelectorAll('.elm-math-rescued-text annotation[encoding="application/x-tex"]')].map((n) => n.textContent || '').join('|'),
      splitEmRescued,
      splitEmTex,
      settledBefore: globalThis.ELMMathFixerRuntime.isScanSettled(),
      propSnapA: propRoot.innerHTML,
      fullSnapA: document.querySelector('#full-katex-heal-case').innerHTML
    };
  });
  assert(initial.propChains.length > 0 && initial.propChains.every((t) => /[A-Za-z0-9\\]/.test(t)),
    `proposition tail chain invalid: ${JSON.stringify(initial.propChains)}`);
  assert(initial.proseKept, 'inter-formula CJK prose was lost in proposition case');
  assert(initial.propAnnotations.some((t) => t.includes('S\\cup') || t.includes('S\\\\cup')) && initial.propAnnotations.some((t) => t.includes('b_p')),
    `proposition math missing: ${JSON.stringify(initial.propAnnotations)}`);
  assert(initial.fullAnnotations.some((t) => t.includes('_{S\\cup')) && initial.fullAnnotations.some((t) => t.includes('b_p=')),
    `full-katex proposition failed to heal: ${JSON.stringify(initial.fullAnnotations)}`);
  assert(initial.distRescued === 1 && initial.distEm === 0 && initial.distTex.includes('\\operatorname{Li}_n^{\\mathfrak u}(\\xi)=c\\sum_{x^p=\\xi}'),
    `distribution relation emphasis+subscript case failed: ${JSON.stringify(initial)}`);
  assert(
    initial.splitEmRescued >= 1 &&
    initial.splitEmTex.some((t) => t.includes('_{S\\cup\\{p\\}}')) &&
    initial.splitEmTex.some((t) => t.includes('_{\\mathbb Q,S}')),
    `split-textnode emphasis formula failed on first ON pass: ${JSON.stringify({ splitEmRescued: initial.splitEmRescued, splitEmTex: initial.splitEmTex })}`
  );
  assert(initial.settledBefore, 'runtime did not report settled after quiet period');

  // Second scan must remain byte-identical and settled.
  await page.evaluate(() => globalThis.ELMMathFixerRuntime.scan());
  await page.waitForTimeout(700);
  const afterRescan = await page.evaluate(() => ({
    propSnapB: document.querySelector('#prop-idempotency-case').innerHTML,
    fullSnapB: document.querySelector('#full-katex-heal-case').innerHTML,
    settledAfter: globalThis.ELMMathFixerRuntime.isScanSettled()
  }));
  assert(initial.propSnapA === afterRescan.propSnapB && initial.fullSnapA === afterRescan.fullSnapB,
    'second manual scan was not byte-identical');
  assert(afterRescan.settledAfter, 'manual scan left runtime unsettled');

  // Off->On restore + rescan must converge semantically.
  const semanticSnapshot = () => page.evaluate(() => {
    const root = document.querySelector('#prop-idempotency-case');
    return {
      em: [...root.querySelectorAll('em')].filter((el) => (el.textContent || '').length > 0).length,
      chains: root.querySelectorAll('.elm-math-local-chain').length,
      katex: root.querySelectorAll('.katex').length,
      annotations: [...root.querySelectorAll('annotation[encoding="application/x-tex"]')].map((a) => a.textContent || '')
    };
  });
  const semA = await semanticSnapshot();
  const splitOffCheck = await page.evaluate(() => {
    let offState = null;
    globalThis.ELMMathFixerRuntime.runUnobserved(() => {
      globalThis.ELMMathFixerRepair.restoreAllRescuedMath();
      const splitP = document.querySelector('#split-em-p');
      offState = {
        rescued: splitP.querySelectorAll('.elm-math-rescued-text').length,
        emCount: splitP.querySelectorAll('em').length,
        nativeKatex: splitP.querySelectorAll('.katex').length
      };
      globalThis.ELMMathFixerRuntime.scan();
    });
    return offState;
  });
  assert(
    splitOffCheck.rescued === 0 && splitOffCheck.emCount === 2 && splitOffCheck.nativeKatex === 1,
    `restore did not cleanly restore split-em nodes: ${JSON.stringify(splitOffCheck)}`
  );
  await page.waitForTimeout(600);
  const semC = await semanticSnapshot();
  assert(JSON.stringify(semA) === JSON.stringify(semC),
    `restore+rescan diverged semantically:\nA=${JSON.stringify(semA)}\nC=${JSON.stringify(semC)}`);

  await page.close();
  return { distTex: initial.distRescued, idempotent: true };
}

async function runAuditRegressions(browser) {
  // 1. math-repair regressions: Angular comment nodes, <strong> split, streaming Setext, Phase 1 normalize.
  {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    await page.setContent(`<!doctype html><html><head><style>
      header { display: flex; justify-content: flex-end; align-items: center; height: 60px; padding: 0 20px; }
      #green-anchor { background: rgb(16, 130, 80); color: #fff; height: 32px; padding: 0 12px; }
      #green-anchor:hover { background: rgb(12, 95, 58); }
    </style></head><body>
      <header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="green-anchor">Request an ELM API Key</button></div></header>
      <main>
        <section class="markdown" id="audit-sec">
          <p id="comment-runs"></p>
          <p id="comment-em"></p>
          <p id="strong-split">$L<strong>_n</strong>(z)$</p>
          <p id="native-comment"></p>
          <h1 id="stream-setext-h">$$ x_1 +</h1>
          <p id="stream-setext-p"><span class="elm-math-hidden-original" style="display:none;">y_2 $$</span><span class="elm-math-rescued-wrapper"><span>y_2 $$</span></span></p>
          <p id="phase1-chain-em">Lead <!--c--> <span class="elm-math-local-chain" data-raw-text="$ a $ ok"><span class="elm-math-local-original" style="display:none;">$ a $ ok</span><span class="elm-math-local-rendered">ok</span></span> <em>$x_1$ and</em> $y_2$.</p>
        </section>
      </main>
    </body></html>`);

    // Hover #green-anchor BEFORE loading scripts so initial readElmAccentColor hits :hover.
    await page.hover('#green-anchor');
    await page.evaluate(() => {
      const makeKatexHtml = (tex) => `<span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">${tex}</annotation></semantics></math></span><span class="katex-html">${tex}</span></span>`;
      const cr = document.getElementById('comment-runs');
      cr.append(document.createTextNode('$a_'), document.createComment('ng'), document.createTextNode('1$'));
      const ce = document.getElementById('comment-em');
      const em = document.createElement('em');
      em.append(document.createComment('ng-in'), document.createTextNode('n(z'));
      ce.append(document.createTextNode('$L'), document.createComment('ng-pre'), em, document.createComment('ng-post'), document.createTextNode('1)$'));
      const nc = document.getElementById('native-comment');
      nc.innerHTML = `lead <!--ng-b--> ${makeKatexHtml('x')} <!--ng-a--> tail`;
    });

    await loadContentScripts(page);
    await page.waitForTimeout(400);

    // Move mouse off #green-anchor and refresh UI -> accent color should recover!
    await page.mouse.move(10, 10);
    await page.evaluate(() => globalThis.ELMMathFixerUI.ensurePromptLauncher());

    const auditState = await page.evaluate(() => {
      const sec = document.getElementById('audit-sec');
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--elm-mf-accent').trim();
      const strongKatex = document.querySelectorAll('#strong-split .katex').length;
      const commentRunsKatex = document.querySelectorAll('#comment-runs .katex').length;
      const commentEmKatex = document.querySelectorAll('#comment-em .katex').length;
      const boundarySpacers = document.querySelectorAll('#native-comment .elm-math-boundary-space').length;
      const setextRaw = sec.querySelector('.elm-math-rescued-block')?.dataset.rawText || '';
      // Verify comment nodes remained in #comment-em (were not deleted/moved away on rescue).
      globalThis.ELMMathFixerUI.setFixerEnabled(false);
      globalThis.ELMMathFixerRuntime.scan();
      const restoredEmCount = document.querySelectorAll('#phase1-chain-em em').length;
      const restoredStrongCount = document.querySelectorAll('#strong-split strong').length;
      return {
        accent,
        strongKatex,
        commentRunsKatex,
        commentEmKatex,
        boundarySpacers,
        setextRaw,
        restoredEmCount,
        restoredStrongCount
      };
    });
    assert(Boolean(auditState.accent), `readElmAccentColor did not recover after unhover: ${JSON.stringify(auditState)}`);
    assert(auditState.strongKatex === 1 && auditState.restoredStrongCount === 1,
      `<strong> split math failed repair/restore: ${JSON.stringify(auditState)}`);
    assert(auditState.commentRunsKatex === 1 && auditState.commentEmKatex === 1,
      `Angular comment nodes broke math rescue: ${JSON.stringify(auditState)}`);
    assert(auditState.boundarySpacers >= 2,
      `protectNativeMathBoundaryWhitespace missed across comment nodes: ${JSON.stringify(auditState)}`);
    assert(!auditState.setextRaw.includes('y_2 $$\ny_2'),
      `streaming Setext duplicated hidden-original fragment: ${JSON.stringify(auditState)}`);
    assert(auditState.restoredEmCount === 1,
      `Phase 1 restoreLocalMathChain lost <em>: ${JSON.stringify(auditState)}`);
    await page.close();
  }

  // 2. diagnostics.js diagFullDocCache element identity + workspace.js built-in override preview refresh.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.setContent(`<!doctype html><html><head><style>
      body { margin: 0; }
      header { display: flex; justify-content: flex-end; align-items: center; height: 80px; }
      aside { position: fixed; top: 80px; left: 0; width: 240px; }
      nav { display: flex; flex-direction: column; }
      nav button { height: 48px; }
      main { margin-left: 240px; }
    </style></head><body>
      <header><div class="right" id="top-bar-right"><button id="chat-icon">Chat</button><button id="api-key">Request an ELM API Key</button></div></header>
      <aside><nav><button><span>Prompts</span></button><button><span>Model Guide</span></button></nav></aside>
      <main>
        <section class="markdown" id="ui-anchor-msg"><p>ok</p></section>
        <section class="diag-host" id="diag-swap" data-full-gen="same-gen" data-full-engine="doc">
          <span class="elm-math-full-original" style="display:none;">orig</span>
          <div class="elm-math-full-doc"><span class="katex"><annotation encoding="application/x-tex">x_1</annotation></span></div>
        </section>
      </main>
    </body></html>`);
    await loadContentScripts(page);
    await page.waitForTimeout(250);

    // Open dev panel, check katexNodes=1, swap .elm-math-full-doc keeping same fullGen & childCount=2, verify katexNodes updates to 3!
    await page.click('#elm-math-fixer-toggle', { modifiers: ['Alt'] });
    const diagSwap = await page.evaluate(() => {
      const kpiText = () => document.querySelector('#elm-math-fixer-dev-panel .elm-mf-dev-kpi-grid')?.textContent || '';
      const preText = kpiText();
      const box = document.getElementById('diag-swap');
      const newDoc = document.createElement('div');
      newDoc.className = 'elm-math-full-doc';
      newDoc.innerHTML = [1, 2, 3].map((i) => `<span class="katex"><annotation encoding="application/x-tex">y_${i}</annotation></span>`).join('');
      box.querySelector('.elm-math-full-doc').replaceWith(newDoc);
      globalThis.ELMMathFixerUI.refreshOpenDevViews();
      const postText = kpiText();
      return {
        preHas1: preText.includes('1 rescued'),
        postHas3: postText.includes('3 rescued'),
        preText,
        postText
      };
    });
    assert(diagSwap.preHas1 && diagSwap.postHas3,
      `diagFullDocCache served stale counts after fullDoc element swap: ${JSON.stringify(diagSwap)}`);

    // Workspace built-in override preview staleness check (direct & indirect built-in override).
    await page.click('#elm-math-fixer-prompt-button');
    await page.click('#elm-math-fixer-workspace [data-tab="macros"]');
    await page.click('#elm-math-fixer-workspace [data-macro-view="table"]');
    const wsOverrideCheck = await page.evaluate(() => {
      globalThis.ELMMathFixerSettings.setMacros([
        { name: '\\Longleftrightarrow', expansion: '\\mathrm{CUSTOMARROW}', enabled: true },
        { name: '\\usesIff', expansion: '\\iff', enabled: true }
      ]);
      // Close and reopen Macros table to load those macros fresh
      document.querySelector('#elm-math-fixer-workspace [data-tab="general"]')?.click();
      document.querySelector('#elm-math-fixer-workspace [data-tab="macros"]')?.click();
      document.querySelector('#elm-math-fixer-workspace [data-macro-view="table"]')?.click();
      const rowsBefore = document.querySelectorAll('#elm-math-fixer-workspace .elm-mf-macro-row');
      const usesIffWithOverride = rowsBefore[1]?.querySelector('.elm-mf-col-prev')?.textContent || '';
      // Delete \Longleftrightarrow override (indirectly controls KaTeX's built-in \iff)
      rowsBefore[0]?.querySelector('.elm-mf-icon-delete')?.click();
      const rowsAfter = document.querySelectorAll('#elm-math-fixer-workspace .elm-mf-macro-row');
      const usesIffAfterDelete = rowsAfter[0]?.querySelector('.elm-mf-col-prev')?.textContent || '';
      globalThis.ELMMathFixerSettings.setMacros([]);
      return { usesIffWithOverride, usesIffAfterDelete };
    });
    assert(
      wsOverrideCheck.usesIffWithOverride.includes('CUSTOMARROW') &&
      !wsOverrideCheck.usesIffAfterDelete.includes('CUSTOMARROW'),
      `workspace macro preview stayed stale after deleting indirect built-in override: ${JSON.stringify(wsOverrideCheck)}`
    );
    await page.close();
  }
  return true;
}

(async () => {
  const executablePath = findChrome();
  if (!executablePath) throw new Error('Chrome was not found. Set CHROME_PATH to run browser tests.');

  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const repairedStreaming = await runRepairedContainerStreamingTests(browser);
    const result = await runMathRepairTests(browser);
    const idempotency = await runIdempotencyAndDistributionTests(browser);
    const auditRegressions = await runAuditRegressions(browser);
    const modern = await runModernUiTest(browser);
    const noControls = await runNoTopBarControlsTest(browser);
    const searchAnchor = await runSearchResultsAnchorTest(browser);
    const welcome = await runWelcomePageTest(browser);
    const streaming = await runStreamingToggleTests(browser);
    const scrollPin = await runScrollPinTests(browser);
    const gate = await runToggleGateTests(browser);
    console.log(`Browser tests passed: ${JSON.stringify({
      setext: result.initial.setextReason,
      splitBlocks: result.initial.splitBlocks,
      incrementalMath: result.afterMutation.lateRendered,
      restoredBlocks: result.restored.blocks,
      modernSidebar: modern.wide.promptInSidebar,
      toggleBeforeChatIcon: modern.wide.toggleBeforeChatIcon,
      compactFixer: modern.narrow.powerIconVisible,
      fallbackToggle: noControls.compact,
      searchAnchorParent: searchAnchor.parent,
      welcomeDocked: welcome.toggleNext === 'chat-icon',
      streamingDocked: streaming.afterQuietParent,
      scrollPinBottom: scrollPin.bottomOn,
      scrollPinCenter: scrollPin.centerId,
      toggleGateAnchor: gate.anchorId,
      idempotency,
      repairedStreaming,
      auditRegressions
    })}`);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
