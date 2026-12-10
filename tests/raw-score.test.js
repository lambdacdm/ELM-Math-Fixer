// Raw pairing thresholds (node-only, no browser): CJK-anchored and strong
// English-head matches pair with the raw reply; short-head English-only
// matches must fall back to local heuristics (null) on the single-container
// path. Order-backed batch alignment relaxes weak pairs only with
// corroboration; math-skeleton pairing covers zero-prose containers.
// Standalone: node tests/raw-score.test.js
const path = require('path');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertDeepEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${message}: got ${a}, want ${b}`);
}

const LONG_PROSE = 'Introduction to the theory of linear operators on finite dimensional spaces';
const LONG_RAW = `${LONG_PROSE} with $x_1$ and $y_2$.`;
const SHORT_RAW = 'Note $x$ ok.';
const CJK_RAW = '中文指纹甲乙丙丁散文内容 with $L_n(z_1)$ 结束';

globalThis.location = {
  protocol: 'https:',
  hostname: 'elm.edina.ac.uk',
  href: 'https://elm.edina.ac.uk/c/score-case'
};
globalThis.fetch = async () => ({
  status: 200,
  json: async () => ({
    chatId: 'chat-score',
    reply: [
      { reply: SHORT_RAW, id: 'r-short', replyType: 'assistant', modelId: 'm', timestamp: 1 },
      { reply: LONG_RAW, id: 'r-long', replyType: 'assistant', modelId: 'm', timestamp: 2 },
      { reply: CJK_RAW, id: 'r-cjk', replyType: 'assistant', modelId: 'm', timestamp: 3 }
    ]
  })
});

require(path.join(__dirname, '..', 'math-core.js'));
require(path.join(__dirname, '..', 'raw-source.js'));
const raw = globalThis.ELMMathFixerRaw;
assert(raw, 'ELMMathFixerRaw did not load');

const box = (textContent) => ({ isConnected: true, textContent });

// Rich box with surviving KaTeX annotations (what the DOM keeps after
// rendering damage elsewhere).
const richBox = (textContent, annotations = []) => ({
  isConnected: true,
  textContent,
  querySelectorAll: (selector) => {
    if (String(selector).includes('annotation')) {
      return annotations.map((text) => ({ textContent: text }));
    }
    return [];
  }
});

const phase1 = (async () => {
  await raw.ensureRaw();
  assert(/^chat-score:3:r-cjk:\d+$/.test(raw.getCacheKey()), `unexpected cache key: ${raw.getCacheKey()}`);

  // CJK-anchored container pairs.
  const cjkHit = raw.getRawForContainer(box('中文指纹甲乙丙丁散文内容 with Ln(z1) 结束'));
  assert(cjkHit === CJK_RAW, 'CJK-anchored container did not pair with its raw reply');

  // Strong English head (long distinctive prose, math damaged away) pairs,
  // routing to the long reply.
  const longHit = raw.getRawForContainer(box(`${LONG_PROSE} with and .`));
  assert(longHit === LONG_RAW, `strong English head did not pair: ${longHit}`);

  // Short-head English-only mutual include must NOT pair (below threshold).
  // At the old threshold this prose-only container paired with SHORT_RAW.
  const shortMiss = raw.getRawForContainer(box('Note ok.'));
  assert(shortMiss === null, `short English head wrongly paired: ${shortMiss}`);

  // Unrelated text pairs with nothing.
  const unrelated = raw.getRawForContainer(box('Completely unrelated weather report about rain.'));
  assert(unrelated === null, `unrelated text wrongly paired: ${unrelated}`);

  console.log('Raw-score tests passed: cjk/long pair, short/unrelated fall back.');
})();
phase1.catch((error) => {
  console.error(error);
  process.exit(1);
});

// Order-backed batch alignment, math skeleton, tolerant shapes, stickiness.
// Runs after phase 1 (both swap the global fetch stub).
phase1.then(async () => {
  const R1 = '甲乙丙丁第一条散文内容很长很长 $a_1$ 结束';
  const R2 = 'Note ok $b_1$ fine.';
  const R3 = '甲乙丙丁第三条散文内容很长很长 $c_3$ 结束';
  const orderFetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-order',
      reply: [
        { reply: R1, id: 'o1', replyType: 'assistant', modelId: 'm', timestamp: 1 },
        { reply: R2, id: 'o2', replyType: 'assistant', modelId: 'm', timestamp: 2 },
        { reply: R3, id: 'o3', replyType: 'assistant', modelId: 'm', timestamp: 3 }
      ]
    })
  });
  globalThis.fetch = orderFetch;
  raw.clearCache();
  await raw.ensureRaw();
  assert(/^chat-order:3:o3:\d+$/.test(raw.getCacheKey()), `unexpected order key: ${raw.getCacheKey()}`);

  // Weak middle (legacy 45) is accepted when strong neighbors corroborate.
  const weakBox = box('Note ok fine.');
  assert(raw.getRawForContainer(weakBox) === null, 'single path must still reject the weak head');
  const aligned = raw.getRawForContainerBatch([
    box('甲乙丙丁第一条散文内容很长很长 a1 结束'),
    weakBox,
    box('甲乙丙丁第三条散文内容很长很长 c3 结束')
  ]);
  assert(aligned.size === 3, `batch should pair all three, got ${aligned.size}`);
  const weakHit = aligned.get(weakBox);
  assert(weakHit && weakHit.raw === R2, 'order-backed weak pair missed its reply');
  assert(weakHit.orderOk === true && weakHit.score === 45, `weak pair flags wrong: ${JSON.stringify(weakHit)}`);

  // Same weak box placed where it violates order is still rejected.
  // (Fresh object: reusing weakBox would hit the sticky table, which is
  // correct production behavior — stable pairing for the same element.)
  const shuffledWeak = box('Note ok fine.');
  const shuffled = raw.getRawForContainerBatch([
    box('甲乙丙丁第一条散文内容很长很长 a1 结束'),
    box('甲乙丙丁第三条散文内容很长很长 c3 结束'),
    shuffledWeak
  ]);
  assert(shuffled.size === 2, `shuffled weak must stay unpaired, got ${shuffled.size}`);
  assert(!shuffled.has(shuffledWeak), 'order-violating weak pair was accepted');

  // Sticky: the same element re-queries from the sticky table.
  const stickyBox = box('甲乙丙丁第一条散文内容很长很长 a1 结束');
  assert(raw.getRawForContainer(stickyBox) === R1, 'sticky box did not pair');
  const stickyBatch = raw.getRawForContainerBatch([stickyBox]);
  assert(stickyBatch.get(stickyBox)?.sticky === true, 'sticky fast path missed');
  const stickyReport = raw.getPairingReport();
  assert(stickyReport.decisions.length === 1, 'all-sticky batch must replace previous diagnostic rows');
  assertDeepEqual(
    [stickyReport.decisions[0].replyId, stickyReport.decisions[0].paired, stickyReport.decisions[0].orderOk],
    ['o1', true, false],
    'sticky single match must retain its ID and actual order evidence'
  );
  const weakSticky = raw.getRawForContainerBatch([weakBox]).get(weakBox);
  assertDeepEqual(
    [weakSticky.replyId, weakSticky.score, weakSticky.fpScore, weakSticky.mathScore, weakSticky.orderOk],
    ['o2', 45, 45, 0, true],
    'weak sticky must preserve original match scores'
  );
  assert(raw.getRawForContainer(weakBox) === R2, 'sticky single lookup must return raw text');
  const weakReport = raw.getPairingReport().decisions[0];
  assertDeepEqual(
    [weakReport.replyId, weakReport.paired, weakReport.score, weakReport.fpScore, weakReport.orderOk, weakReport.sticky],
    ['o2', true, 45, 45, true, true],
    'sticky single diagnostics must retain actual match metadata'
  );

  // Math skeleton pairs zero-prose containers via surviving annotations.
  const RM = 'See $$\\omega_{\\mathrm{dR}}(V) + \\operatorname{Ext}^1$$ end.';
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ chatId: 'chat-math', reply: [{ reply: RM, id: 'm1' }] })
  });
  raw.clearCache();
  await raw.ensureRaw();
  const mathBox = richBox('Hi', ['\\omega_{\\mathrm{dR}}(V)', '\\operatorname{Ext}^1']);
  const mathHit = raw.getRawForContainer(mathBox);
  assert(mathHit === RM, 'math-skeleton pair missed a zero-prose container');
  const mathSticky = raw.getRawForContainerBatch([mathBox]).get(mathBox);
  assertDeepEqual(
    [mathSticky.replyId, mathSticky.score, mathSticky.fpScore, mathSticky.mathScore, mathSticky.orderOk],
    ['m1', 90, 0, 90, false],
    'math sticky must retain skeleton evidence without fabricated prose or order scores'
  );
  const mathMiss = raw.getRawForContainer(richBox('Hi', ['\\alpha+\\beta']));
  assert(mathMiss === null, 'unrelated formula skeleton wrongly paired');

  // Tolerant shapes: alternate field names.
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-alt',
      messages: [{ content: CJK_RAW, messageId: 'alt-1', role: 'assistant' }]
    })
  });
  raw.clearCache();
  await raw.ensureRaw();
  // Derive the damaged container from the constant itself: retyping CJK in
  // two places risks silent drift (identical-looking strings that differ).
  const damagedCjk = CJK_RAW.replace('$L_n(z_1)$', 'Ln(z1)');
  assert(
    raw.getRawForContainer(box(damagedCjk)) === CJK_RAW,
    'alternate messages/content shape did not pair'
  );

  // Tolerant shapes: top-level array on a chat URL.
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => [{ reply: CJK_RAW, id: 'top-1' }]
  });
  raw.clearCache();
  await raw.ensureRaw();
  assert(
    raw.getRawForContainer(box(damagedCjk)) === CJK_RAW,
    'top-level array on chat URL did not pair'
  );

  // Untrusted shape off a chat URL stays rejected (no cross-chat leakage).
  const savedHref = globalThis.location.href;
  globalThis.location.href = 'https://elm.edina.ac.uk/chats';
  raw.clearCache();
  await raw.ensureRaw();
  assert(
    raw.getRawForContainer(box(damagedCjk)) === null,
    'top-level array off chat URL must not pair'
  );
  globalThis.location.href = savedHref;

  // Garbage shape yields null without throwing.
  globalThis.fetch = async () => ({ status: 200, json: async () => ({ foo: 1 }) });
  raw.clearCache();
  await raw.ensureRaw();
  assert(raw.getCacheKey() === null, 'garbage shape should leave no cache');

  assertDeepEqual(
    [raw.getPairingReport().fetch.status, raw.getPairingReport().fetch.error],
    [200, 'shape-mismatch'],
    'unusable HTTP 200 must retain its status'
  );

  const diagnosticFetch = async () => ({
    status: 200,
    json: async () => ({ chatId: 'diagnostics', reply: [{ reply: LONG_RAW }] })
  });
  globalThis.fetch = diagnosticFetch;
  await raw.ensureRaw({ force: true });
  const noIdBox = box(`${LONG_PROSE} with and .`);
  assert(raw.getRawForContainer(noIdBox) === LONG_RAW, 'missing ID single match must pair');
  let decision = raw.getPairingReport().decisions[0];
  assertDeepEqual([decision.replyId, decision.paired, decision.score], [null, true, 60], 'missing ID single diagnostics');
  raw.getRawForContainerBatch([noIdBox, box('unrelated')]);
  assertDeepEqual(
    raw.getPairingReport().decisions.map(({ replyId, paired }) => [replyId, paired]),
    [[null, true], [null, false]],
    'batch paired flags must not depend on reply IDs'
  );
  raw.clearCache();
  assertDeepEqual(
    [raw.getPairingReport().cache, raw.getPairingReport().fetch, raw.getPairingReport().decisions],
    [null, null, []],
    'clearCache must reset all diagnostics'
  );

  const failures = [
    [async () => ({ status: 503 }), 503, 'http-503'],
    [async () => { throw new Error('offline'); }, null, 'fetch-threw:offline'],
    [async () => ({ status: 200, json: async () => { throw new Error('invalid'); } }), 200, 'bad-json'],
    [async () => ({ status: 200, json: async () => ({ foo: 1 }) }), 200, 'shape-mismatch'],
    [async () => ({ status: 200, json: async () => ({ reply: [{}] }) }), 200, 'empty-replies']
  ];
  for (const [fetchFailure, status, error] of failures) {
    globalThis.fetch = diagnosticFetch;
    await raw.ensureRaw({ force: true });
    raw.getRawForContainer(noIdBox);
    globalThis.fetch = fetchFailure;
    assert(await raw.ensureRaw({ force: true }) === null, 'failed forced refresh must return null');
    let report = raw.getPairingReport();
    assertDeepEqual([report.cache, report.decisions, raw.getRawReplies()], [null, [], []], 'failed forced refresh must discard old cache and rows');
    assert(raw.getRawForContainer(noIdBox) === null, 'failed forced refresh must disable cache-only pairing');
    assertDeepEqual([report.fetch.status, report.fetch.error, report.fetch.source], [status, error, 'network'], 'network failure diagnostics');
    globalThis.document = {
      querySelectorAll: () => [{ textContent: JSON.stringify({ reply: [{ reply: LONG_RAW, id: 'embedded' }] }) }]
    };
    assert(await raw.ensureRaw({ force: true }) !== null, 'embedded fallback must recover failed fetch');
    report = raw.getPairingReport();
    assertDeepEqual(
      [report.fetch.status, report.fetch.error, report.fetch.source, report.fetch.shape],
      [status, error, 'embedded', 'embedded'],
      'embedded fallback must preserve network failure diagnostics'
    );
    delete globalThis.document;
  }

  const pending = [];
  globalThis.fetch = () => new Promise((resolve) => pending.push(resolve));
  const response = (id) => ({ status: 200, json: async () => ({ chatId: id, reply: [{ reply: LONG_RAW, id }] }) });
  raw.clearCache();
  const oldRequest = raw.ensureRaw();
  const sameRequest = raw.ensureRaw();
  assert(pending.length === 1, 'same-URL fetches must share their inflight request without a cache');
  globalThis.location.href = savedHref + '-new';
  const newRequest = raw.ensureRaw();
  assert(pending.length === 2, 'chat switch must start a new request immediately');
  pending[0]({ status: 503 });
  assert(await oldRequest === null && await sameRequest === null, 'stale requests must return null');
  assert(raw.getPairingReport().fetch === null, 'stale errors must not publish diagnostics');
  const joinedNewRequest = raw.ensureRaw();
  assert(pending.length === 2, 'old request cleanup must not clear the new inflight request');
  pending[1](response('new'));
  await Promise.all([newRequest, joinedNewRequest]);
  assert(raw.getPairingReport().cache.chatId === 'new', 'new chat must own the cache');

  raw.clearCache();
  const clearedRequest = raw.ensureRaw();
  raw.clearCache();
  const replacementRequest = raw.ensureRaw();
  assert(pending.length === 4, 'clearCache must permit a new same-URL request');
  pending[3](response('replacement'));
  await replacementRequest;
  const replacementReport = raw.getPairingReport();
  pending[2](response('cleared'));
  assert(await clearedRequest === null, 'cleared generation must not return data');
  assertDeepEqual(raw.getPairingReport().fetch, replacementReport.fetch, 'cleared generation must not overwrite fetch metadata');
  assert(raw.getPairingReport().cache.chatId === 'replacement', 'cleared generation must not overwrite cache');

  const supersededRequest = raw.ensureRaw({ force: true });
  const forcedRequest = raw.ensureRaw({ force: true });
  pending[5]({ status: 503 });
  assert(await forcedRequest === null, 'latest forced request failure must return null');
  pending[4](response('superseded'));
  assert(await supersededRequest === null, 'superseded force must not resurrect cache');
  assertDeepEqual(
    [raw.getPairingReport().cache, raw.getPairingReport().fetch.status],
    [null, 503],
    'failed latest force must retain its diagnostics and discarded cache'
  );

  const navigatedRequest = raw.ensureRaw();
  globalThis.location.href = savedHref;
  pending[6]({ status: 401 });
  assert(await navigatedRequest === null, 'URL change without a new fetch must reject old response');
  assertDeepEqual(
    [raw.getPairingReport().cache, raw.getPairingReport().fetch, raw.getPairingReport().decisions],
    [null, null, []],
    'report must not expose another URL diagnostics'
  );

  // English reply with Markdown headings/bold and early inline math pairs cleanly.
  const EN_MD_RAW = '### 1. **Overview**\nLet $x_1$ be a continuous linear operator on a Banach space $X$ with norm $\\|x\\|.';
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-en-md',
      reply: [{ reply: EN_MD_RAW, id: 'en-1', replyType: 'assistant' }]
    })
  });
  raw.clearCache();
  await raw.ensureRaw();
  const enDomText = '1. Overview\nLet x1 be a continuous linear operator on a Banach space X with norm ||x||.';
  assert(
    raw.getRawForContainer(box(enDomText)) === EN_MD_RAW,
    'English reply with Markdown and early math failed to pair'
  );

  // domMathCounts ignores annotations inside hidden backup nodes so rebuilt
  // containers never double-count and halve Jaccard.
  const RM_REBUILT = 'See $$\\omega_{\\mathrm{dR}}(V) + \\operatorname{Ext}^1 + \\mathbb{Q}$$ end.';
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ chatId: 'chat-rebuilt', reply: [{ reply: RM_REBUILT, id: 'm2' }] })
  });
  raw.clearCache();
  await raw.ensureRaw();
  const rebuiltMock = {
    isConnected: true,
    textContent: 'Hi',
    querySelectorAll: (selector) => {
      if (String(selector).includes('annotation')) {
        return [
          { textContent: '\\omega_{\\mathrm{dR}}(V) + \\operatorname{Ext}^1 + \\mathbb{Q}', closest: () => null },
          { textContent: '\\omega_{\\mathrm{dR}}(V)', closest: (s) => (s.includes('elm-math-full-original') ? {} : null) },
          { textContent: '\\alpha+\\beta+\\gamma', closest: (s) => (s.includes('elm-math-hidden-original') ? {} : null) }
        ];
      }
      return [];
    }
  };
  assert(
    raw.getRawForContainer(rebuiltMock) === RM_REBUILT,
    'domMathCounts failed to ignore hidden backup annotations'
  );

  // getRawById matches exact entry UUID/ID (including prompt entries) and ignores misses.
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-by-id',
      reply: [
        { id: '0c2ddb5c-user-1', prompt: 'Short prompt $H^1(\\Gamma, U)$', replyType: 'user' },
        { id: 'ai-2', reply: 'AI answer text $x^2$' }
      ]
    })
  });
  raw.clearCache();
  await raw.ensureRaw();
  assert(raw.getRawById('0c2ddb5c-user-1') === 'Short prompt $H^1(\\Gamma, U)$', 'getRawById failed on user prompt UUID');
  assert(raw.getRawById('ai-2') === 'AI answer text $x^2$', 'getRawById failed on AI reply ID');
  assert(raw.getRawById('missing-id') === null, 'getRawById must return null for unknown ID');
  assert(raw.getRawById('') === null && raw.getRawById(null) === null, 'getRawById must return null for empty ID');

  // R1: Short CJK containers and math-heavy English containers with tiny prose must not false-pair.
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-r1-guard',
      reply: [
        { id: 'r1-cjk', reply: '我们来求解这个非常复杂的微积分方程，首先需要引入辅助函数并验证边界条件成立。' },
        { id: 'r1-en', reply: 'Let us carefully analyze the linear transformation properties across finite dimensional spaces.' }
      ]
    })
  });
  raw.clearCache();
  await raw.ensureRaw();
  assert(
    raw.getRawForContainer(box('方程')) === null,
    'short 2-char CJK container falsely paired via reverse fullCjk include'
  );
  const tinyEnBox = richBox(
    'Let ' + 'x_1 y_2 z_3 w_4 u_5 v_6 a_7 b_8 c_9 d_0 '.repeat(2),
    ['\\alpha_1 + \\beta_2']
  );
  assert(
    raw.getRawForContainer(tinyEnBox) === null,
    'math-heavy container with tiny prose word falsely paired against unrelated English reply'
  );

  // R2: Single-token math skeletons ($a_1$ vs $b_2$) must not false-pair at 90.
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-r2-guard',
      reply: [{ id: 'r2-1', reply: 'Look at $a_1$.' }]
    })
  });
  raw.clearCache();
  await raw.ensureRaw();
  assert(
    raw.getRawForContainer(richBox('The answer is', ['b_2'])) === null,
    'unrelated 1-token math skeleton wrongly paired'
  );

  // R4: Sticky containers act as order anchors and block duplicate live claims.
  {
    const S1 = '甲乙丙丁第一条散文内容很长很长 s1 结束';
    const S2 = 'Note ok fine.';
    const S3 = '甲乙丙丁第三条散文内容很长很长 s3 结束';
    globalThis.fetch = async () => ({
      status: 200,
      json: async () => ({
        chatId: 'chat-r4-sticky',
        reply: [
          { id: 'st-1', reply: S1 },
          { id: 'st-2', reply: S2 },
          { id: 'st-3', reply: S3 }
        ]
      })
    });
    raw.clearCache();
    await raw.ensureRaw();
    const c1 = box(S1);
    const c3 = box(S3);
    assert(raw.getRawForContainer(c1) === S1 && raw.getRawForContainer(c3) === S3, 'sticky setup failed');
    const weakMid = box(S2);
    const dupFirst = box(S1);
    const batch = raw.getRawForContainerBatch([c1, weakMid, dupFirst, c3]);
    assert(batch.get(weakMid)?.raw === S2, 'sticky neighbors failed to corroborate weak live container');
    assert(!batch.has(dupFirst), 'live duplicate container stole reply already claimed by sticky');
  }

  // R5: getCacheKey & getRawReplies respect location.href changes immediately.
  globalThis.location.href = savedHref + '-r5-other';
  assert(raw.getCacheKey() === null, 'getCacheKey exposed stale chat after href change');
  assert(raw.getRawReplies().length === 0, 'getRawReplies exposed stale replies after href change');
  globalThis.location.href = savedHref;

  // R6: Empty reply array yields to populated alternate field, and embedded unrelated arrays do not short-circuit.
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-r6-alt',
      reply: [],
      messages: [{ id: 'm-real', content: CJK_RAW }]
    })
  });
  raw.clearCache();
  await raw.ensureRaw();
  assert(raw.getRawForContainer(box(damagedCjk)) === CJK_RAW, 'empty reply[] shadowed populated messages[]');

  globalThis.fetch = async () => ({ status: 503 });
  globalThis.document = {
    querySelectorAll: () => [{
      textContent: JSON.stringify({ data: [1, 2, 3], nested: { replies: [{ reply: CJK_RAW, id: 'emb-nested' }] } })
    }]
  };
  raw.clearCache();
  await raw.ensureRaw({ force: true });
  assert(raw.getRawForContainer(box(damagedCjk)) === CJK_RAW, 'unrelated data array short-circuited deepFindReplyList');
  delete globalThis.document;

  // Unchanged forced refresh preserves cache revision so full-doc keeps its stamp,
  // while changed content or explicit clearCache() bumps revision.
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ chatId: 'chat-rev', reply: [{ reply: CJK_RAW, id: 'rv-1' }] })
  });
  raw.clearCache();
  await raw.ensureRaw();
  const revKey1 = raw.getCacheKey();
  assert(typeof revKey1 === 'string' && revKey1.startsWith('chat-rev:1:rv-1:'), `unexpected revKey1: ${revKey1}`);
  await raw.ensureRaw({ force: true });
  assert(raw.getCacheKey() === revKey1, `unchanged force refresh bumped cache revision: ${revKey1} -> ${raw.getCacheKey()}`);

  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ chatId: 'chat-rev', reply: [{ reply: CJK_RAW + ' v2', id: 'rv-1' }] })
  });
  await raw.ensureRaw({ force: true });
  const revKey2 = raw.getCacheKey();
  assert(revKey2 !== revKey1, 'changed force refresh must bump cache revision');

  raw.clearCache();
  await raw.ensureRaw();
  assert(raw.getCacheKey() !== revKey2, 'explicit clearCache must bump cache revision');

  // R7: Empty-string IDs ("") must normalize to null and never collide in sticky cache.
  const R7_A = '第一条空ID消息中文指纹甲乙丙丁非常长确保区分';
  const R7_B = '第二条空ID消息中文指纹戊己庚辛完全不同非常长';
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-r7',
      reply: [
        { reply: R7_A, id: '' },
        { reply: R7_B, id: '' }
      ]
    })
  });
  raw.clearCache();
  await raw.ensureRaw();
  const r7BoxA = box(R7_A);
  const r7BoxB = box(R7_B);
  assert(raw.getRawForContainer(r7BoxA) === R7_A, 'R7 first lookup mismatch');
  assert(raw.getRawForContainer(r7BoxB) === R7_B, 'R7 second lookup mismatch');
  assert(raw.getRawForContainer(r7BoxB) === R7_B, 'R7 sticky collided on empty string ID');

  // L1b: Unchanged forced refresh preserves sticky pairing while changed content invalidates it.
  const STICKY_A = '粘性配对测试甲乙丙丁第一条很长的回复内容在这里';
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ chatId: 'chat-sticky', reply: [{ reply: STICKY_A, id: 'st-1' }] })
  });
  raw.clearCache();
  await raw.ensureRaw();
  const stBox = box(STICKY_A);
  raw.getRawForContainerBatch([stBox]);
  assert(raw.getPairingReport().decisions[0]?.reason === 'aligned', 'expected initial aligned pairing');
  await raw.ensureRaw({ force: true });
  raw.getRawForContainerBatch([stBox]);
  assert(raw.getPairingReport().decisions[0]?.reason === 'sticky', 'unchanged force refresh invalidated sticky pairing');
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ chatId: 'chat-sticky', reply: [{ reply: STICKY_A + ' updated', id: 'st-1' }] })
  });
  await raw.ensureRaw({ force: true });
  raw.getRawForContainerBatch([stBox]);
  assert(raw.getPairingReport().decisions[0]?.reason === 'aligned', 'changed content must invalidate old sticky pairing');

  // L1c: Strict prefix-preserving tail append keeps old containers sticky,
  // while skipSticky (dirty container), clearCache(), and chat truncation invalidate sticky.
  const INC_A = '增量粘性配对第一条消息甲乙丙丁戊己庚辛壬癸';
  const INC_B = '增量粘性配对第二条消息子丑寅卯辰巳午未申酉';
  const INC_C = '增量粘性配对第三条消息乾坤震巽坎离艮兑春夏';
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({ chatId: 'chat-inc', reply: [{ reply: INC_A, id: 'inc-1' }] })
  });
  raw.clearCache();
  await raw.ensureRaw();
  const incBoxA = box(INC_A);
  raw.getRawForContainerBatch([incBoxA]);
  assert(raw.getPairingReport().decisions[0]?.reason === 'aligned', 'L1c initial pairing should be aligned');

  // Tail append preserves sticky on incBoxA and aligns new incBoxB.
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-inc',
      reply: [
        { reply: INC_A, id: 'inc-1' },
        { reply: INC_B, id: 'inc-2' }
      ]
    })
  });
  await raw.ensureRaw({ force: true });
  const incBoxB = box(INC_B);
  const incBatch = raw.getRawForContainerBatch([incBoxA, incBoxB]);
  assert(incBatch.get(incBoxA)?.raw === INC_A && incBatch.get(incBoxB)?.raw === INC_B, 'L1c tail append pairing mismatch');
  const incDecisions = raw.getPairingReport().decisions;
  assert(incDecisions[0]?.reason === 'sticky' && incDecisions[1]?.reason === 'aligned',
    `L1c expected sticky + aligned on tail append, got ${JSON.stringify(incDecisions.map((d) => d.reason))}`);

  // skipSticky (dirty/recycled container) forces fresh re-scoring even on prefix tail append.
  incBoxA.textContent = INC_C;
  globalThis.fetch = async () => ({
    status: 200,
    json: async () => ({
      chatId: 'chat-inc',
      reply: [
        { reply: INC_A, id: 'inc-1' },
        { reply: INC_B, id: 'inc-2' },
        { reply: INC_C, id: 'inc-3' }
      ]
    })
  });
  await raw.ensureRaw({ force: true });
  const dirtySet = new WeakSet([incBoxA]);
  const dirtyBatch = raw.getRawForContainerBatch([incBoxA, incBoxB], { skipSticky: dirtySet });
  assert(dirtyBatch.get(incBoxA)?.raw === INC_C && dirtyBatch.get(incBoxB)?.raw === INC_B,
    'L1c skipSticky failed to re-pair recycled container');

  // Explicit clearCache() must NOT resurrect pre-clear sticky entries on refetch of same chat.
  raw.clearCache();
  await raw.ensureRaw();
  const afterClear = raw.getRawForContainerBatch([incBoxB]);
  assert(afterClear.get(incBoxB)?.raw === INC_B, 'L1c refetch after clearCache pairing mismatch');
  assert(raw.getPairingReport().decisions[0]?.reason === 'aligned',
    'L1c explicit clearCache must not resurrect old sticky entries');

  // L1d: Ephemeral/rotated reply UUIDs (ELM mints fresh UUIDs per /api/chat-history fetch)
  // preserve cacheKey and sticky pairing when chatId is real and prefix raw+type match,
  // bound unchanged ID maps to <= 2N, survive consecutive tail appends, and still invalidate
  // when chatId is missing (URL fallback) or when ID presence / type / raw changes.
  {
    const ROT_A = '随机UUID轮换测试第一条消息中文指纹甲乙丙丁戊己庚辛';
    const ROT_B = '随机UUID轮换测试第二条消息中文指纹子丑寅卯辰巳午未';
    const ROT_C = '随机UUID轮换测试第三条消息中文指纹乾坤震巽坎离艮兑';
    const ROT_SINGLE = '随机UUID单容器查询粘性测试中文指纹甲乙丙丁壬癸子丑';

    globalThis.fetch = async () => ({
      status: 200,
      json: async () => ({
        chatId: 'real-chat-uuid-rot',
        reply: [
          { id: 'u1-a', replyType: 'user', reply: ROT_SINGLE },
          { id: 'u1-b', replyType: 'assistant', reply: ROT_A }
        ]
      })
    });
    raw.clearCache();
    await raw.ensureRaw();
    const rotKey1 = raw.getCacheKey();
    const singleBox = box(ROT_SINGLE);
    const batchBoxA = box(ROT_A);
    assert(raw.getRawForContainer(singleBox) === ROT_SINGLE, 'L1d single lookup setup failed');
    raw.getRawForContainerBatch([singleBox, batchBoxA]);

    // Unchanged force refresh with completely rotated UUIDs keeps cacheKey & sticky,
    // and getRawById hits both pinned (u1-*) and latest (u2-*) IDs.
    globalThis.fetch = async () => ({
      status: 200,
      json: async () => ({
        chatId: 'real-chat-uuid-rot',
        reply: [
          { id: 'u2-a', replyType: 'user', reply: ROT_SINGLE },
          { id: 'u2-b', replyType: 'assistant', reply: ROT_A }
        ]
      })
    });
    await raw.ensureRaw({ force: true });
    assert(raw.getCacheKey() === rotKey1, `L1d unchanged rotated UUID must keep cacheKey: ${rotKey1} vs ${raw.getCacheKey()}`);
    assert(raw.getRawById('u1-a') === ROT_SINGLE && raw.getRawById('u2-a') === ROT_SINGLE, 'L1d getRawById must match pinned and latest rotated ID');

    // A third rotation keeps pinned u1-* and latest u3-* while evicting stale middle u2-* (bounded <= 2N).
    globalThis.fetch = async () => ({
      status: 200,
      json: async () => ({
        chatId: 'real-chat-uuid-rot',
        reply: [
          { id: 'u3-a', replyType: 'user', reply: ROT_SINGLE },
          { id: 'u3-b', replyType: 'assistant', reply: ROT_A }
        ]
      })
    });
    await raw.ensureRaw({ force: true });
    assert(raw.getCacheKey() === rotKey1, 'L1d third rotated refresh must still keep cacheKey');
    assert(
      raw.getRawById('u1-a') === ROT_SINGLE &&
      raw.getRawById('u3-a') === ROT_SINGLE &&
      raw.getRawById('u2-a') === null,
      'L1d unchanged index maps must stay bounded (evicting stale middle rotation)'
    );
    const rotBatch1 = raw.getRawForContainerBatch([singleBox, batchBoxA]);
    assert(rotBatch1.get(singleBox)?.raw === ROT_SINGLE && rotBatch1.get(batchBoxA)?.raw === ROT_A, 'L1d unchanged sticky mismatch');
    assert(
      raw.getPairingReport().decisions.every((d) => d.reason === 'sticky'),
      `L1d expected all sticky after unchanged UUID rotation, got ${JSON.stringify(raw.getPairingReport().decisions.map((d) => d.reason))}`
    );

    // Consecutive tail appends with rotated UUIDs keep prior containers (including single-paired) sticky.
    globalThis.fetch = async () => ({
      status: 200,
      json: async () => ({
        chatId: 'real-chat-uuid-rot',
        reply: [
          { id: 'u4-a', replyType: 'user', reply: ROT_SINGLE },
          { id: 'u4-b', replyType: 'assistant', reply: ROT_A },
          { id: 'u4-c', replyType: 'assistant', reply: ROT_B }
        ]
      })
    });
    await raw.ensureRaw({ force: true });
    const batchBoxB = box(ROT_B);
    const rotBatch2 = raw.getRawForContainerBatch([singleBox, batchBoxA, batchBoxB]);
    assert(
      rotBatch2.get(singleBox)?.raw === ROT_SINGLE &&
      rotBatch2.get(batchBoxA)?.raw === ROT_A &&
      rotBatch2.get(batchBoxB)?.raw === ROT_B,
      'L1d first rotated tail append pairing mismatch'
    );
    assertDeepEqual(
      raw.getPairingReport().decisions.map((d) => d.reason),
      ['sticky', 'sticky', 'aligned'],
      'L1d first rotated tail append should keep old containers sticky'
    );

    globalThis.fetch = async () => ({
      status: 200,
      json: async () => ({
        chatId: 'real-chat-uuid-rot',
        reply: [
          { id: 'u5-a', replyType: 'user', reply: ROT_SINGLE },
          { id: 'u5-b', replyType: 'assistant', reply: ROT_A },
          { id: 'u5-c', replyType: 'assistant', reply: ROT_B },
          { id: 'u5-d', replyType: 'assistant', reply: ROT_C }
        ]
      })
    });
    await raw.ensureRaw({ force: true });
    const batchBoxC = box(ROT_C);
    const rotBatch3 = raw.getRawForContainerBatch([singleBox, batchBoxA, batchBoxB, batchBoxC]);
    assert(rotBatch3.get(batchBoxC)?.raw === ROT_C, 'L1d second rotated tail append pairing mismatch');
    assertDeepEqual(
      raw.getPairingReport().decisions.map((d) => d.reason),
      ['sticky', 'sticky', 'sticky', 'aligned'],
      'L1d second consecutive rotated tail append should keep all prior containers sticky'
    );

    // Guardrail 1: If reply.id drops to empty/null, prefix must NOT treat as unchanged/sticky.
    globalThis.fetch = async () => ({
      status: 200,
      json: async () => ({
        chatId: 'real-chat-uuid-rot',
        reply: [
          { id: '', replyType: 'user', reply: ROT_SINGLE },
          { id: 'u6-b', replyType: 'assistant', reply: ROT_A },
          { id: 'u6-c', replyType: 'assistant', reply: ROT_B },
          { id: 'u6-d', replyType: 'assistant', reply: ROT_C }
        ]
      })
    });
    const keyBeforeDrop = raw.getCacheKey();
    await raw.ensureRaw({ force: true });
    assert(raw.getCacheKey() !== keyBeforeDrop, 'L1d dropping an ID to empty must bump revision');
    raw.getRawForContainerBatch([singleBox, batchBoxA, batchBoxB, batchBoxC]);
    assert(
      raw.getPairingReport().decisions.every((d) => d.reason !== 'sticky'),
      'L1d dropping an ID to empty must invalidate stickyGen'
    );

    // Guardrail 2: Without a real server chatId (URL fallback), rotated IDs must NOT match prefix.
    globalThis.fetch = async () => ({
      status: 200,
      json: async () => ({
        reply: [{ id: 'noid-1', replyType: 'assistant', reply: ROT_A }]
      })
    });
    raw.clearCache();
    await raw.ensureRaw();
    const noIdKey1 = raw.getCacheKey();
    const noIdBox = box(ROT_A);
    raw.getRawForContainerBatch([noIdBox]);
    globalThis.fetch = async () => ({
      status: 200,
      json: async () => ({
        reply: [{ id: 'noid-2', replyType: 'assistant', reply: ROT_A }]
      })
    });
    await raw.ensureRaw({ force: true });
    assert(raw.getCacheKey() !== noIdKey1, 'L1d URL-fallback chatId must NOT ignore rotated reply IDs');
    raw.getRawForContainerBatch([noIdBox]);
    assert(
      raw.getPairingReport().decisions[0]?.reason === 'aligned',
      'L1d URL-fallback chatId must invalidate sticky when reply ID changes'
    );
  }

  console.log('Raw batch/order/skeleton/shape/diagnostics tests passed.');
}).catch((error) => {
  console.error(error);
  process.exit(1);
});
