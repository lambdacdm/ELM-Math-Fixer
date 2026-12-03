(function () {
  'use strict';

  // Raw ground-truth layer: reads the page's own first-party chat history
  // (the same data the page already loads) so ambiguous repairs can consult
  // the original Markdown instead of guessing. Read-only, memory-only,
  // never throws: any failure yields null and callers transparently fall
  // back to the legacy heuristic pipeline.
  const ENDPOINT = '/api/chat-history';
  const RAW_TTL_MS = 60000;
  const MATCH_THRESHOLD = 50;
  // Relaxed bar, used ONLY for pairs corroborated by monotonic order
  // agreement (see alignContainersToReplies). Order-violating pairs and
  // single-container lookups keep MATCH_THRESHOLD: a wrong pairing renders
  // wrong math, which is strictly worse than a miss.
  const ORDER_MATCH_THRESHOLD = 30;
  const REPLY_LIST_FIELDS = ['reply', 'replies', 'messages', 'history', 'data'];
  const REPLY_TEXT_FIELDS = ['reply', 'content', 'text', 'markdown', 'prompt'];
  const MAX_EMBEDDED_ENTRIES = 500;
  const MAX_EMBEDDED_BYTES = 2000000;
  const HIDDEN_BACKUP_SELECTOR = '.elm-math-full-original, .elm-math-hidden-original, .elm-math-split-original, .elm-math-local-original, .elm-math-native-brace-original, .elm-math-code-original';

  let cache = null; // { href, chatId, replies, fetchedAt }
  let inflight = null;
  let inflightGen = 0;
  let cacheRevision = 0;
  let stickyGen = 0;
  let activeHref = null;
  // Last fetch outcome (for diagnostics, never throws, memory-only).
  let lastFetchMeta = null; // { status, shape, source, at, error }
  // Last batch pairing decisions (for diagnostics).
  let lastDecisions = []; // [{ preview, replyId, score, orderOk, reason, at }]
  let lastDecisionKey = null;

  function isElmPage() {
    try {
      const { protocol, hostname } = location;
      if (protocol !== 'http:' && protocol !== 'https:') return false;
      return hostname === 'elm.edina.ac.uk' || hostname.endsWith('.elm.edina.ac.uk');
    } catch {
      return false;
    }
  }

  function pickReplyText(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    for (const field of REPLY_TEXT_FIELDS) {
      if (typeof entry[field] === 'string' && entry[field].trim()) return entry[field];
    }
    return null;
  }

  function normalizeReply(entry) {
    const text = pickReplyText(entry);
    if (text === null) return null;
    const rawId = entry.id ?? entry.messageId ?? entry.key ?? null;
    return {
      id: rawId === '' ? null : rawId,
      type: entry.replyType ?? entry.role ?? entry.type ?? null,
      modelId: entry.modelId ?? entry.model ?? null,
      timestamp: entry.timestamp ?? entry.createdAt ?? entry.created_at ?? null,
      raw: text
    };
  }

  function looksLikeChatUrl(href) {
    return /\/c\/|\/chat\//.test(String(href || ''));
  }

  // Tolerant list extraction. Returns { list, trusted } or null. Shapes that
  // do not prove chat scope (top-level arrays, e.g. a chat-list page) are
  // marked untrusted and only accepted on chat-like URLs, so one chat's data
  // can never leak into another chat's pairing.
  function extractReplyList(json) {
    if (!json || typeof json !== 'object') return null;
    if (Array.isArray(json)) return { list: json, trusted: false, via: 'top-array' };
    let fallback = null;
    for (const field of REPLY_LIST_FIELDS) {
      if (Array.isArray(json[field])) {
        const candidate = { list: json[field], trusted: field === 'reply' || field === 'replies', via: field };
        if (json[field].some((item) => pickReplyText(item) !== null)) return candidate;
        if (!fallback || (fallback.list.length === 0 && candidate.list.length > 0)) {
          fallback = candidate;
        }
      }
    }
    if (json.reply && typeof json.reply === 'object' && !Array.isArray(json.reply)) {
      const single = { list: [json.reply], trusted: true, via: 'single' };
      if (pickReplyText(json.reply) !== null) return single;
      if (!fallback) fallback = single;
    }
    return fallback;
  }

  function normalizeList(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, MAX_EMBEDDED_ENTRIES).map(normalizeReply).filter(Boolean);
  }

  function chatIdOf(json, hrefAtStart) {
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      const id = json.chatId ?? json.id ?? json.conversationId ?? json.conversation_id;
      if (id !== null && id !== undefined && id !== '') return id;
    }
    return hrefAtStart;
  }

  // DOM-embedded fallback (read-only): some SPA builds ship the same reply
  // payload inside __NEXT_DATA__ / application/json script blobs. Used only
  // when the network fetch fails or yields an unusable shape.
  function deepFindReplyList(node, depth, seen) {
    if (!node || typeof node !== 'object' || depth < 0 || seen.has(node)) return null;
    seen.add(node);
    if (Array.isArray(node)) {
      if (node.length > 0 && node.length <= MAX_EMBEDDED_ENTRIES && node.some((item) => pickReplyText(item) !== null)) {
        return { list: node, trusted: false };
      }
      for (const item of node) {
        const found = deepFindReplyList(item, depth - 1, seen);
        if (found) return found;
      }
      return null;
    }
    const direct = extractReplyList(node);
    if (direct && direct.list.some((item) => pickReplyText(item) !== null)) return direct;
    for (const key of Object.keys(node)) {
      const found = deepFindReplyList(node[key], depth - 1, seen);
      if (found) return found;
    }
    return null;
  }

  function scanEmbeddedReplies() {
    const out = [];
    try {
      if (typeof document === 'undefined' || !document.querySelectorAll) return out;
      const scripts = document.querySelectorAll('script#__NEXT_DATA__, script[type="application/json"]');
      scripts.forEach((node) => {
        try {
          const text = node.textContent || '';
          if (!text.trim() || text.length > MAX_EMBEDDED_BYTES) return;
          const json = JSON.parse(text);
          const found = deepFindReplyList(json, 4, new Set());
          if (found && found.list.length > 0) out.push(found);
        } catch {
          // Malformed blob — ignore and try the next one.
        }
      });
    } catch {
      // No DOM access — ignore.
    }
    return out;
  }

  function stripMarkdownForFingerprint(text) {
    const lines = String(text || '').split(/\r?\n/).map((line) => {
      let s = line.replace(/^\s*(?:>\s?)+/, '');
      if (/^\s*#{1,6}\s+/.test(s)) {
        s = s.replace(/^\s*#{1,6}\s+/, '').replace(/\s+#+\s*$/, '');
      } else if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(s)) {
        s = s.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '');
      } else if (/^\s*([*_-])\1{2,}\s*$/.test(s) || /^\s*={3,}\s*$/.test(s)) {
        s = '';
      } else if (/^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(s)) {
        s = '';
      }
      if (/^\s*\|.*\|\s*$/ .test(s)) {
        s = s.replace(/\|/g, ' ');
      }
      return s;
    });
    let s = lines.join('\n');
    s = s.replace(/!\[([^\]]*)\]\([^)\n]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)\n]*\)/g, '$1');
    s = s.replace(/<(https?:\/\/[^<>\s]+)>/g, '$1');
    s = s.replace(/`+/g, '');
    s = s.replace(/\*\*(.+?)\*\*/g, '$1');
    s = s.replace(/__(.+?)__/g, '$1');
    s = s.replace(/~~(.+?)~~/g, '$1');
    s = s.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '$1');
    s = s.replace(/(?<![A-Za-z0-9_])_([^_\n]+?)_(?![A-Za-z0-9_])/g, '$1');
    s = s.replace(/(?<!\\)\*\*/g, '');
    s = s.replace(/(?<!\\)~~/g, '');
    s = s.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1');
    return s;
  }

  function stripRawMathSegments(text) {
    return String(text || '').replace(
      /\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g,
      ' '
    ).replace(/\$(?!\$)[^$\r\n]+?\$/g, ' ');
  }

  function fingerprintText(text) {
    const source = String(text || '');
    const compact = source.replace(/\s+/g, '');
    const runs = compact.match(/[一-鿿]{4,}/g) || [];
    const fullCjk = runs.slice(0, 3).join('');
    const noMath = stripMarkdownForFingerprint(stripRawMathSegments(source));
    const mathSplitter = /\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$(?!\$)[^$\r\n]+?\$/g;
    const proseChunks = [];
    let last = 0;
    let m;
    while ((m = mathSplitter.exec(source)) !== null) {
      if (m.index > last) {
        const chunk = stripMarkdownForFingerprint(source.slice(last, m.index)).replace(/\s+/g, '');
        if (chunk.length >= 12) proseChunks.push(chunk);
      }
      last = m.index + m[0].length;
      if (proseChunks.length >= 6) break;
    }
    if (proseChunks.length < 6 && last < source.length) {
      const chunk = stripMarkdownForFingerprint(source.slice(last)).replace(/\s+/g, '');
      if (chunk.length >= 12) proseChunks.push(chunk);
    }
    return {
      cjk: fullCjk.slice(0, 60),
      fullCjk,
      head: noMath.replace(/\s+/g, '').slice(0, 80),
      proseChunks: proseChunks.slice(0, 6)
    };
  }

  // Confidence score of a rendered container against one raw reply.
  // Rendering damages math glyphs but keeps CJK prose, hence CJK-first.
  // Head-only matches are weak evidence (English-only threads have no CJK
  // anchor): they count only when both sides carry enough prose to be
  // distinctive. Short-head mutual includes score below the match threshold
  // so they fall back to local heuristics instead of risking a false pairing.
  function scoreContainerAgainstReply(containerText, fp, containerProseText) {
    const compact = String(containerText || '').replace(/\s+/g, '');
    if (!compact) return 0;
    if (fp.cjk) {
      if (compact.includes(fp.cjk)) return 100;
      if (fp.fullCjk && compact.length >= 16 && fp.fullCjk.includes(compact.slice(0, 60))) return 100;
      const containerFp = fingerprintText(compact);
      if (containerFp.cjk && fp.cjk.slice(0, 24) === containerFp.cjk.slice(0, 24)) return 90;
    }
    const proseCompact = stripRawMathSegments(
      containerProseText !== undefined && containerProseText !== null ? containerProseText : containerText
    ).replace(/\s+/g, '');
    if (fp.head) {
      const compactForward = compact.includes(fp.head);
      const compactReverse = compact.length >= 12 && fp.head.includes(compact.slice(0, 80));
      const proseForward = Boolean(proseCompact) && proseCompact.includes(fp.head);
      const proseReverse = Boolean(proseCompact) && proseCompact.length >= 12 && fp.head.includes(proseCompact.slice(0, 80));
      if (compactForward || compactReverse || proseForward || proseReverse) {
        const matchedLen = Math.max(
          compactForward || compactReverse ? compact.length : 0,
          proseForward || proseReverse ? proseCompact.length : 0
        );
        const strong = fp.head.length >= 40 && matchedLen >= 40;
        return strong ? 60 : 45;
      }
    }
    if (Array.isArray(fp.proseChunks) && fp.proseChunks.length > 0 && compact.length >= 40) {
      let cursor = 0;
      let matchedChars = 0;
      for (const chunk of fp.proseChunks) {
        const pos = compact.indexOf(chunk, cursor);
        if (pos !== -1) {
          matchedChars += chunk.length;
          cursor = pos + chunk.length;
          if (matchedChars >= 40) return 60;
        }
      }
    }
    return 0;
  }

  function isCacheFresh(now) {
    return Boolean(cache) && (now - cache.fetchedAt) < RAW_TTL_MS;
  }

  function withFingerprints(reply) {
    return { ...reply, ...fingerprintText(reply.raw), mathCounts: mathTokenCounts(extractRawMathBodies(reply.raw).join('\n')) };
  }

  async function fetchNetworkRaw(hrefAtStart) {
    let response = null;
    try {
      response = await fetch(ENDPOINT, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' }
      });
    } catch (error) {
      return { error: 'fetch-threw:' + String((error && error.message) || error).slice(0, 120) };
    }
    if (!response || response.status !== 200) {
      return { status: response ? response.status : null, error: 'http-' + (response ? response.status : 'no-response') };
    }
    let json = null;
    try {
      json = await response.json();
    } catch {
      return { status: response.status, error: 'bad-json' };
    }
    const extracted = extractReplyList(json);
    if (!extracted || extracted.list.length === 0) return { status: response.status, error: 'shape-mismatch' };
    if (!extracted.trusted && !looksLikeChatUrl(hrefAtStart)) return { status: response.status, error: 'untrusted-shape' };
    const replies = normalizeList(extracted.list).map(withFingerprints);
    if (replies.length === 0) return { status: response.status, error: 'empty-replies' };
    return { replies, chatId: chatIdOf(json, hrefAtStart), shape: extracted.via, status: response.status };
  }

  function fetchEmbeddedRaw(hrefAtStart) {
    const blobs = scanEmbeddedReplies();
    for (const found of blobs) {
      if (!found.trusted && !looksLikeChatUrl(hrefAtStart)) continue;
      const replies = normalizeList(found.list).map(withFingerprints);
      if (replies.length > 0) return { replies, chatId: hrefAtStart };
    }
    return null;
  }

  async function fetchCurrentRaw(options = {}) {
    if (!isElmPage()) {
      clearCache();
      lastFetchMeta = { status: null, shape: null, source: null, at: Date.now(), error: 'not-elm-page' };
      return null;
    }
    const now = Date.now();
    try {
      if (location.href !== activeHref) clearCache();
      activeHref = location.href;
    } catch {
      return null;
    }
    if (!options.force && isCacheFresh(now) && cache) return cache;
    const hrefAtStart = location.href;
    const reusable = inflight && inflight.href === hrefAtStart && inflight.gen === inflightGen;
    if (reusable && !options.force) return inflight.promise;
    const prevSameHref = (cache && cache.href === hrefAtStart) ? cache : null;
    if (options.force) {
      clearCache();
      activeHref = hrefAtStart;
    }
    const currentGen = inflightGen;
    const promise = (async () => {
      try {
        // Network first (the payload the page itself loads); DOM-embedded
        // JSON only as a fallback when the network fails or changes shape.
        let fetched = null;
        let meta = null;
        try {
          fetched = await fetchNetworkRaw(hrefAtStart);
        } catch {
          fetched = null;
        }
        if (inflightGen !== currentGen || location.href !== hrefAtStart) return null;
        if (fetched && fetched.replies) {
          meta = { status: fetched.status, shape: fetched.shape, source: 'network', at: Date.now(), error: null };
        } else {
          meta = {
            status: fetched?.status ?? null,
            shape: null,
            source: 'network',
            at: Date.now(),
            error: (fetched && fetched.error) || 'unknown'
          };
          let embedded = null;
          try {
            embedded = fetchEmbeddedRaw(hrefAtStart);
          } catch {
            embedded = null;
          }
          if (embedded && embedded.replies) {
            fetched = embedded;
            meta = {
              status: meta.status,
              shape: 'embedded',
              source: 'embedded',
              at: Date.now(),
              error: meta.error
            };
          }
        }
        if (inflightGen !== currentGen || location.href !== hrefAtStart) return null;
        lastFetchMeta = meta;
        if (!fetched || !fetched.replies) return null;
        // A stale in-flight response must never populate a new chat's cache.
        if (location.href !== hrefAtStart) return null;
        const unchanged = Boolean(
          prevSameHref &&
          prevSameHref.chatId === fetched.chatId &&
          prevSameHref.replies.length === fetched.replies.length &&
          prevSameHref.replies.every((r, i) => r.id === fetched.replies[i].id && r.raw === fetched.replies[i].raw)
        );
        const revision = unchanged ? prevSameHref.revision : ++cacheRevision;
        const nextStickyGen = unchanged && prevSameHref.stickyGen ? prevSameHref.stickyGen : ++stickyGen;
        cache = {
          href: hrefAtStart,
          chatId: fetched.chatId,
          replies: fetched.replies,
          fetchedAt: Date.now(),
          revision,
          stickyGen: nextStickyGen
        };
        return cache;
      } catch {
        return null;
      } finally {
        if (inflight && inflight.promise === promise) inflight = null;
      }
    })();
    inflight = { href: hrefAtStart, gen: currentGen, promise };
    return promise;
  }

  function ensureRaw(options = {}) {
    try {
      return Promise.resolve(fetchCurrentRaw(options)).then((result) => result || null);
    } catch {
      return Promise.resolve(null);
    }
  }

  function getCacheKey() {
    try {
      if (!cache) return null;
      if (typeof location !== 'undefined' && location.href !== cache.href) return null;
      const last = cache.replies.length > 0 ? cache.replies[cache.replies.length - 1] : null;
      const lastId = last?.id ?? last?.timestamp ?? 'none';
      return `${cache.chatId}:${cache.replies.length}:${lastId}:${cache.revision}`;
    } catch {
      return null;
    }
  }

  function getRawReplies() {
    try {
      if (!cache) return [];
      if (typeof location !== 'undefined' && location.href !== cache.href) return [];
      return cache.replies.map((reply) => reply.raw);
    } catch {
      return [];
    }
  }

  // ---- math-skeleton signal ----
  //
  // Second pairing signal for math-heavy messages with little prose. Both
  // sides reduce to a multiset of LaTeX command/structure tokens; the DOM
  // side reads rendering survivors (KaTeX annotations), which Markdown
  // damage cannot touch.

  function mathTokenCounts(source) {
    const counts = new Map();
    const bump = (token) => counts.set(token, (counts.get(token) || 0) + 1);
    const rest = String(source || '').replace(/\\[A-Za-z]+/g, (cmd) => {
      bump(cmd);
      return ' ';
    });
    rest.replace(/[\^_{}A-Za-z0-9]/g, bump);
    return counts;
  }

  function extractRawMathBodies(raw) {
    const bodies = [];
    const text = String(raw || '');
    const pattern = /\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$(?!\$)[^$\r\n]+?\$/g;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const segment = match[0];
      const inner = segment.startsWith('$') && !segment.startsWith('$$')
        ? segment.slice(1, -1)
        : segment.slice(2, -2);
      bodies.push(inner);
    }
    return bodies;
  }

  function domMathCounts(container) {
    try {
      const nodes = container && container.querySelectorAll
        ? container.querySelectorAll('annotation[encoding="application/x-tex"]')
        : [];
      const sources = [];
      Array.from(nodes).forEach((node) => {
        if (node.closest?.(HIDDEN_BACKUP_SELECTOR)) return;
        if (node.textContent) sources.push(node.textContent);
      });
      if (sources.length === 0 && container && container.querySelectorAll) {
        Array.from(container.querySelectorAll('.katex')).forEach((node) => {
          if (node.closest?.(HIDDEN_BACKUP_SELECTOR)) return;
          const latex = node.dataset && node.dataset.copytexLatex;
          if (latex) sources.push(latex);
        });
      }
      return mathTokenCounts(sources.join('\n'));
    } catch {
      return new Map();
    }
  }

  function multisetJaccard(a, b) {
    try {
      if ((!a || a.size === 0) && (!b || b.size === 0)) return 0;
      const keys = new Set([...(a ? a.keys() : []), ...(b ? b.keys() : [])]);
      let inter = 0;
      let union = 0;
      keys.forEach((key) => {
        const x = (a && a.get(key)) || 0;
        const y = (b && b.get(key)) || 0;
        inter += Math.min(x, y);
        union += Math.max(x, y);
      });
      if (inter < 3 || union < 3) return 0;
      return (inter / union) * 100;
    } catch {
      return 0;
    }
  }

  function scorePair(containerText, domMath, reply, containerProseText) {
    const fp = scoreContainerAgainstReply(containerText, reply, containerProseText);
    const math = multisetJaccard(domMath, reply.mathCounts) * 0.9;
    return { fp, math, combined: Math.max(fp, math) };
  }

  function safeContainerText(container) {
    try {
      if (
        typeof container?.cloneNode === 'function' &&
        typeof container?.querySelector === 'function' &&
        container.querySelector(HIDDEN_BACKUP_SELECTOR)
      ) {
        const clone = container.cloneNode(true);
        clone.querySelectorAll?.(HIDDEN_BACKUP_SELECTOR).forEach((node) => node.remove());
        return clone.textContent || '';
      }
      return container.textContent || '';
    } catch {
      return '';
    }
  }

  function safeContainerProseText(container) {
    try {
      const selector = `${HIDDEN_BACKUP_SELECTOR}, .katex, .katex-display`;
      if (
        typeof container?.cloneNode === 'function' &&
        typeof container?.querySelector === 'function' &&
        container.querySelector(selector)
      ) {
        const clone = container.cloneNode(true);
        clone.querySelectorAll?.(selector).forEach((node) => node.remove());
        return clone.textContent || '';
      }
      return safeContainerText(container);
    } catch {
      return '';
    }
  }

  // ---- sticky pairing (stable across scans) ----

  const stickyPairing = new WeakMap();

  function readSticky(container, key) {
    try {
      if (!cache) return null;
      const hit = stickyPairing.get(container);
      if (!hit || hit.key !== key || hit.gen !== cache.stickyGen) return null;
      if (hit.replyId === null || hit.replyId === undefined || hit.replyId === '') return null;
      const reply = cache.replies.find((entry) => entry.id === hit.replyId);
      return reply && reply.raw ? { ...hit.match, raw: reply.raw, replyId: reply.id, paired: true, sticky: true } : null;
    } catch {
      return null;
    }
  }

  function writeSticky(container, key, reply, match) {
    try {
      if (cache && reply && reply.id !== null && reply.id !== undefined && reply.id !== '') {
        const { score, orderOk, fpScore, mathScore } = match;
        stickyPairing.set(container, { replyId: reply.id, key, gen: cache.stickyGen, match: { score, orderOk, fpScore, mathScore } });
      }
    } catch {
      // WeakMap pressure — ignore, pairing just recomputes.
    }
  }

  // Legacy single-container pairing (threshold MATCH_THRESHOLD, order-free).
  // Behavior is unchanged; also serves as the fallback for batch leftovers.
  // bestSingleMatch returns the raw best (for diagnostic reasons);
  // pairBestSingle applies the legacy acceptance gate.
  function bestSingleMatch(container, blockedReplyIndices = null) {
    const text = safeContainerText(container);
    if (!text.trim()) return { reply: null, score: 0, fpScore: 0, mathScore: 0 };
    const proseText = safeContainerProseText(container);
    const domMath = domMathCounts(container);
    let best = null;
    let bestScore = 0;
    let bestFp = 0;
    let bestMath = 0;
    for (let idx = 0; idx < cache.replies.length; idx++) {
      if (blockedReplyIndices && blockedReplyIndices.has(idx)) continue;
      const reply = cache.replies[idx];
      if (!reply.raw) continue;
      const scored = scorePair(text, domMath, reply, proseText);
      if (scored.combined > bestScore) {
        bestScore = scored.combined;
        bestFp = scored.fp;
        bestMath = scored.math;
        best = reply;
      }
    }
    return { reply: best, score: bestScore, fpScore: bestFp, mathScore: bestMath };
  }

  function pairBestSingle(container, key, blockedReplyIndices = null) {
    const found = bestSingleMatch(container, blockedReplyIndices);
    if (!found.reply || found.score < MATCH_THRESHOLD) return null;
    return found;
  }

  // ---- pairing diagnostics (memory-only, for the dev panel) ----

  function previewOf(container) {
    try {
      return safeContainerText(container).replace(/\s+/g, ' ').trim().slice(0, 16);
    } catch {
      return '';
    }
  }

  function recordSingleDecision(container, key, outcome) {
    // outcome: { raw|null, replyId, score, orderOk, fpScore, mathScore, reason }
    try {
      if (lastDecisionKey !== key) {
        lastDecisions = [];
        lastDecisionKey = key;
      }
      const row = {
        el: container,
        preview: previewOf(container),
        replyId: outcome.replyId ?? null,
        paired: typeof outcome.raw === 'string' && outcome.raw.length > 0,
        score: outcome.score ?? 0,
        orderOk: outcome.orderOk === true,
        fpScore: outcome.fpScore ?? 0,
        mathScore: outcome.mathScore ?? 0,
        sticky: outcome.sticky === true,
        reason: outcome.reason || 'unknown',
        at: Date.now()
      };
      const index = lastDecisions.findIndex((entry) => entry.el === container);
      if (index >= 0) lastDecisions[index] = row;
      else lastDecisions.push(row);
      if (lastDecisions.length > 200) lastDecisions.splice(0, lastDecisions.length - 200);
    } catch {
      // Diagnostics never break pairing.
    }
  }

  function getPairingReport() {
    try {
      if (activeHref !== null && location.href !== activeHref) clearCache();
      let chars = 0;
      if (cache && Array.isArray(cache.replies)) {
        for (const entry of cache.replies) {
          if (typeof entry?.raw === 'string') chars += entry.raw.length;
        }
      }
      return {
        at: Date.now(),
        fetch: lastFetchMeta ? { ...lastFetchMeta } : null,
        cache: cache
          ? {
            chatId: cache.chatId,
            replies: cache.replies.length,
            chars,
            approxBytes: chars * 2,
            key: getCacheKey(),
            ageMs: Date.now() - cache.fetchedAt
          }
          : null,
        decisions: lastDecisions.map(({ el, ...rest }) => ({ ...rest }))
      };
    } catch {
      return null;
    }
  }

  // Synchronous cache-only lookup: high-confidence match returns the raw
  // Markdown, anything else returns null so callers keep the legacy path.
  function getRawForContainer(container) {
    try {
      if (!cache || !container?.isConnected) return null;
      if (location.href !== cache.href) return null;
      const key = getCacheKey();
      const sticky = readSticky(container, key);
      if (sticky !== null) {
        recordSingleDecision(container, key, { ...sticky, reason: 'sticky' });
        return sticky.raw;
      }
      const paired = pairBestSingle(container, key);
      if (!paired) {
        const best = bestSingleMatch(container);
        recordSingleDecision(container, key, {
          raw: null, replyId: null, score: best.score, orderOk: false,
          fpScore: best.fpScore, mathScore: best.mathScore,
          reason: best.score <= 0 ? 'no-candidate' : `below-threshold(${Math.round(best.score)})`
        });
        return null;
      }
      writeSticky(container, key, paired.reply, { ...paired, orderOk: false });
      recordSingleDecision(container, key, {
        raw: paired.reply.raw, replyId: paired.reply.id, score: paired.score,
        orderOk: false, fpScore: paired.fpScore, mathScore: paired.mathScore, reason: 'legacy-single'
      });
      return paired.reply.raw;
    } catch {
      return null;
    }
  }

  // ---- order-backed batch alignment ----
  //
  // Containers in DOM order, replies in API order. Dynamic programming finds
  // the max-total monotonic assignment over edges scoring >=
  // ORDER_MATCH_THRESHOLD. Pairs >= MATCH_THRESHOLD are kept unconditionally
  // (legacy semantics); weaker pairs are kept only with corroboration: the
  // pair must be the unique row-wise best (order never overrides a clearly
  // better match elsewhere) AND an adjacent assigned pair must be strong with
  // agreeing reply direction. Skipped replies (e.g. a fast-only container
  // that never entered the batch) do not break corroboration; systematic
  // reversals are still rejected. A weak pair standing alone can shuffle
  // generic short texts, so it still falls back.

  function findReplyIndexForSticky(replies, sticky) {
    if (!Array.isArray(replies) || !sticky) return -1;
    if (sticky.replyId !== null && sticky.replyId !== undefined && sticky.replyId !== '') {
      const byId = replies.findIndex((entry) => entry && entry.id === sticky.replyId);
      if (byId >= 0) return byId;
    }
    if (typeof sticky.raw === 'string') {
      return replies.findIndex((entry) => entry && entry.raw === sticky.raw);
    }
    return -1;
  }

  function alignContainersToReplies(containers, replies, fixedByIndex = null, blockedReplies = null) {
    const FIXED_ANCHOR_SCORE = 1000;
    const scored = containers.map((container, idx) => {
      if (fixedByIndex && fixedByIndex.has(idx)) {
        return replies.map(() => ({ fp: 0, math: 0, combined: 0 }));
      }
      const text = safeContainerText(container);
      const proseText = safeContainerProseText(container);
      const domMath = domMathCounts(container);
      return replies.map((reply) => {
        if (!reply.raw) return { fp: 0, math: 0, combined: 0 };
        return scorePair(text, domMath, reply, proseText);
      });
    });
    const n = containers.length;
    const m = replies.length;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    const take = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(false));
    for (let i = 1; i <= n; i++) {
      const fixed = fixedByIndex ? fixedByIndex.get(i - 1) : null;
      for (let j = 1; j <= m; j++) {
        let best = dp[i][j - 1];
        let use = false;
        if (dp[i - 1][j] > best) {
          best = dp[i - 1][j];
        }
        if (fixed) {
          if (j - 1 === fixed.replyIndex && dp[i - 1][j - 1] + FIXED_ANCHOR_SCORE > best) {
            best = dp[i - 1][j - 1] + FIXED_ANCHOR_SCORE;
            use = true;
          }
        } else if (!(blockedReplies && blockedReplies.has(j - 1))) {
          const edge = scored[i - 1][j - 1].combined;
          if (edge >= ORDER_MATCH_THRESHOLD && dp[i - 1][j - 1] + edge > best) {
            best = dp[i - 1][j - 1] + edge;
            use = true;
          }
        }
        dp[i][j] = best;
        take[i][j] = use;
      }
    }
    const assigned = [];
    let i = n;
    let j = m;
    while (i > 0 && j > 0) {
      if (take[i][j]) {
        assigned.push({ containerIndex: i - 1, replyIndex: j - 1 });
        i--;
        j--;
      } else if (dp[i][j - 1] >= dp[i - 1][j]) {
        j--;
      } else {
        i--;
      }
    }
    assigned.reverse();
    const strong = new Set(
      assigned
        .filter(({ containerIndex, replyIndex }) => {
          const fixed = fixedByIndex ? fixedByIndex.get(containerIndex) : null;
          if (fixed) return (fixed.sticky?.score ?? 0) >= MATCH_THRESHOLD;
          return scored[containerIndex][replyIndex].combined >= MATCH_THRESHOLD;
        })
        .map(({ containerIndex }) => containerIndex)
    );
    const kept = [];
    assigned.forEach((pair, position) => {
      const { containerIndex, replyIndex } = pair;
      if (fixedByIndex && fixedByIndex.has(containerIndex)) return;
      const edge = scored[containerIndex][replyIndex];
      if (edge.combined >= MATCH_THRESHOLD) {
        kept.push(pair);
        return;
      }
      // Weak pairs ([ORDER_MATCH_THRESHOLD, MATCH_THRESHOLD)) are kept only
      // with two corroborations: (a) the pair is the UNIQUE row-wise best, so
      // order never overrides a clearly better match elsewhere; (b) an
      // immediately adjacent assigned pair is strong and agrees in direction,
      // so systematic reversals are still rejected. Skipped replies (e.g. a
      // fast-only foreign-chrome container that never entered the batch) do
      // not break corroboration — only direction matters, not index distance.
      const row = scored[containerIndex];
      const uniqueRowBest = row.every(
        (other, otherReply) =>
          otherReply === replyIndex ||
          (blockedReplies && blockedReplies.has(otherReply)) ||
          other.combined < edge.combined
      );
      if (!uniqueRowBest) return;
      const prev = assigned[position - 1];
      const next = assigned[position + 1];
      const directionOk =
        (prev && strong.has(prev.containerIndex) && prev.replyIndex < replyIndex) ||
        (next && strong.has(next.containerIndex) && next.replyIndex > replyIndex);
      if (directionOk) kept.push(pair);
    });
    return kept.map(({ containerIndex, replyIndex }) => ({
      container: containers[containerIndex],
      reply: replies[replyIndex],
      replyIndex,
      fpScore: scored[containerIndex][replyIndex].fp,
      mathScore: scored[containerIndex][replyIndex].math,
      combined: scored[containerIndex][replyIndex].combined,
      orderOk: true
    }));
  }

  // Batch pairing for one scan tick: sticky hits, then order-backed
  // alignment, then legacy single pairing for leftovers. Returns
  // Map(container -> { raw, replyId, score, orderOk, fpScore, mathScore }).
  function getRawForContainerBatch(containers) {
    const out = new Map();
    try {
      if (!cache || !Array.isArray(containers) || containers.length === 0) return out;
      if (location.href !== cache.href) return out;
      const key = getCacheKey();
      const ordered = [];
      const live = [];
      const stickyRows = [];
      const fixedByIndex = new Map();
      const claimedReplies = new Set();
      containers.forEach((container) => {
        let connected = false;
        try {
          connected = Boolean(container && container.isConnected);
        } catch {
          connected = false;
        }
        if (!connected) return;
        const pos = ordered.length;
        ordered.push(container);
        const sticky = readSticky(container, key);
        if (sticky !== null) {
          out.set(container, sticky);
          const replyIndex = findReplyIndexForSticky(cache.replies, sticky);
          if (replyIndex >= 0) {
            fixedByIndex.set(pos, { sticky, replyIndex });
            claimedReplies.add(replyIndex);
          }
          stickyRows.push({
            el: container,
            preview: previewOf(container),
            replyId: sticky.replyId,
            paired: true,
            score: sticky.score,
            orderOk: sticky.orderOk,
            fpScore: sticky.fpScore,
            mathScore: sticky.mathScore,
            sticky: true,
            reason: 'sticky',
            at: Date.now()
          });
        } else {
          live.push(container);
        }
      });
      if (live.length === 0) {
        lastDecisions = stickyRows;
        lastDecisionKey = key;
        return out;
      }
      const aligned = alignContainersToReplies(ordered, cache.replies, fixedByIndex, claimedReplies);
      const rows = [];
      const note = (container, outcome) => {
        rows.push({
          el: container,
          preview: previewOf(container),
          replyId: outcome.replyId ?? null,
          paired: out.has(container),
          score: outcome.score ?? 0,
          orderOk: outcome.orderOk === true,
          fpScore: outcome.fpScore ?? 0,
          mathScore: outcome.mathScore ?? 0,
          sticky: outcome.sticky === true,
          reason: outcome.reason || 'unknown',
          at: Date.now()
        });
      };
      aligned.forEach(({ container, reply, replyIndex, fpScore, mathScore, combined, orderOk }) => {
        out.set(container, { raw: reply.raw, replyId: reply.id, score: combined, orderOk, fpScore, mathScore });
        claimedReplies.add(replyIndex);
        writeSticky(container, key, reply, { score: combined, orderOk, fpScore, mathScore });
        note(container, {
          replyId: reply.id, score: combined, orderOk, fpScore, mathScore,
          reason: combined >= MATCH_THRESHOLD ? 'aligned' : 'aligned-weak'
        });
      });
      live.forEach((container) => {
        if (out.has(container)) return;
        const paired = pairBestSingle(container, key, claimedReplies);
        if (paired) {
          const replyIndex = cache.replies.indexOf(paired.reply);
          if (replyIndex >= 0) claimedReplies.add(replyIndex);
          out.set(container, {
            raw: paired.reply.raw,
            replyId: paired.reply.id,
            score: paired.score,
            orderOk: false,
            fpScore: paired.fpScore,
            mathScore: paired.mathScore
          });
          writeSticky(container, key, paired.reply, { ...paired, orderOk: false });
          note(container, {
            replyId: paired.reply.id, score: paired.score, orderOk: false,
            fpScore: paired.fpScore, mathScore: paired.mathScore, reason: 'legacy-single'
          });
          return;
        }
        const best = bestSingleMatch(container, claimedReplies);
        note(container, {
          replyId: null, score: best.score, orderOk: false,
          fpScore: best.fpScore, mathScore: best.mathScore,
          reason: best.score <= 0 ? 'no-candidate' : `below-threshold(${Math.round(best.score)})`
        });
      });
      lastDecisions = stickyRows.concat(rows);
      lastDecisionKey = key;
    } catch {
      // Batch is best-effort; callers fall back per container only on failure.
      return null;
    }
    return out;
  }

  function hasInflight() {
    try {
      return Boolean(inflight && inflight.href === location.href && inflight.gen === inflightGen);
    } catch {
      return false;
    }
  }

  function getRawById(id) {
    try {
      if (!cache || id === null || id === undefined || id === '') return null;
      if (location.href !== cache.href) return null;
      const target = String(id);
      const entry = cache.replies.find(
        (item) => item && item.id !== null && item.id !== undefined && String(item.id) === target
      );
      return entry && typeof entry.raw === 'string' ? entry.raw : null;
    } catch {
      return null;
    }
  }

  function clearCache() {
    cache = null;
    inflight = null;
    inflightGen++;
    activeHref = null;
    lastDecisions = [];
    lastDecisionKey = null;
    lastFetchMeta = null;
  }

  globalThis.ELMMathFixerRaw = {
    ensureRaw,
    fetchCurrentRaw,
    getRawById,
    getRawForContainer,
    getRawForContainerBatch,
    getRawReplies,
    getCacheKey,
    hasInflight,
    getPairingReport,
    clearCache
  };
})();
