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
  const CORE = globalThis.ELMMathFixerCore;
  const MAX_EMBEDDED_ENTRIES = 500;
  const MAX_EMBEDDED_BYTES = 2000000;
  const HIDDEN_BACKUP_SELECTOR = CORE.HIDDEN_BACKUP_SELECTOR;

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
  let decisionRowByContainer = new WeakMap();

  function resetDecisions(key = null, rows = []) {
    lastDecisions = rows;
    lastDecisionKey = key;
    decisionRowByContainer = new WeakMap();
  }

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

  function isRealChatIdValue(value) {
    return (
      (typeof value === 'string' && value.trim() !== '') ||
      (typeof value === 'number' && Number.isFinite(value))
    );
  }

  function chatIdOf(json, hrefAtStart) {
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      const id = json.chatId ?? json.id ?? json.conversationId ?? json.conversation_id;
      if (isRealChatIdValue(id)) return { chatId: id, hasRealChatId: true };
    }
    return { chatId: hrefAtStart, hasRealChatId: false };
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
    return CORE.stripMarkdownSyntax(text, { stripBoundaryEmphasis: false });
  }

  function stripRawMathSegments(text) {
    return String(text || '').replace(
      /\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g,
      ' '
    ).replace(/\$(?!\$)[^$\r\n]+?\$/g, ' ');
  }

  const CJK_RUN_RE = /[\u4e00-\u9fff]{4,}/g;
  const MATH_TOKEN_RE = /\\[A-Za-z]+|[\^_{}A-Za-z0-9]/g;
  const ZERO_PAIR_SCORE = Object.freeze({ fp: 0, math: 0, combined: 0 });

  function getCjkPrefix24(compact) {
    if (!compact) return '';
    CJK_RUN_RE.lastIndex = 0;
    let out = '';
    let count = 0;
    let m;
    while (count < 3 && (m = CJK_RUN_RE.exec(compact)) !== null) {
      out += m[0];
      count++;
      if (out.length >= 24) break;
    }
    return out.slice(0, 24);
  }

  function fingerprintText(text) {
    const source = String(text || '');
    const mdStripped = stripMarkdownForFingerprint(source);
    const compact = mdStripped.replace(/\s+/g, '');
    const runs = compact.match(CJK_RUN_RE) || [];
    const fullCjk = runs.slice(0, 3).join('');
    const noMath = stripMarkdownForFingerprint(stripRawMathSegments(source));
    const mathSplitter = new RegExp(CORE.RAW_MATH_SEGMENT_SOURCE, 'g');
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
    const cjk = fullCjk.slice(0, 60);
    return {
      cjk,
      cjkPrefix24: cjk.slice(0, 24),
      fullCjk,
      head: noMath.replace(/\s+/g, '').slice(0, 80),
      proseChunks: proseChunks.slice(0, 6)
    };
  }

  function prepareContainerForScoring(container) {
    const rawText = safeContainerText(container);
    const compact = String(rawText || '').replace(/\s+/g, '');
    let cjkPrefixReady = false;
    let cjkPrefix = '';
    let proseReady = false;
    let proseCompact = '';
    return {
      compact,
      getCjkPrefix24() {
        if (!cjkPrefixReady) {
          cjkPrefix = getCjkPrefix24(compact);
          cjkPrefixReady = true;
        }
        return cjkPrefix;
      },
      getProseCompact() {
        if (!proseReady) {
          proseCompact = stripRawMathSegments(safeContainerProseText(container)).replace(/\s+/g, '');
          proseReady = true;
        }
        return proseCompact;
      }
    };
  }

  // Confidence score of a rendered container against one raw reply.
  // Rendering damages math glyphs but keeps CJK prose, hence CJK-first.
  // Head-only matches are weak evidence (English-only threads have no CJK
  // anchor): they count only when both sides carry enough prose to be
  // distinctive. Short-head mutual includes score below the match threshold
  // so they fall back to local heuristics instead of risking a false pairing.
  function scoreContainerAgainstReply(containerInput, fp, containerProseText) {
    const isPrepared = Boolean(containerInput && typeof containerInput === 'object');
    const compact = isPrepared
      ? containerInput.compact
      : String(containerInput || '').replace(/\s+/g, '');
    if (!compact) return 0;
    if (fp.cjk) {
      if (compact.includes(fp.cjk)) return 100;
      if (fp.fullCjk && compact.length >= 16 && fp.fullCjk.includes(compact.slice(0, 60))) return 100;
      const containerPrefix = isPrepared ? containerInput.getCjkPrefix24() : getCjkPrefix24(compact);
      const replyPrefix = fp.cjkPrefix24 !== undefined ? fp.cjkPrefix24 : fp.cjk.slice(0, 24);
      if (containerPrefix && replyPrefix === containerPrefix) return 90;
    }
    const proseCompact = isPrepared
      ? containerInput.getProseCompact()
      : stripRawMathSegments(
        containerProseText !== undefined && containerProseText !== null ? containerProseText : containerInput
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
    const replies = normalizeList(extracted.list);
    if (replies.length === 0) return { status: response.status, error: 'empty-replies' };
    const { chatId, hasRealChatId } = chatIdOf(json, hrefAtStart);
    return { replies, chatId, hasRealChatId, shape: extracted.via, status: response.status };
  }

  function fetchEmbeddedRaw(hrefAtStart) {
    const blobs = scanEmbeddedReplies();
    for (const found of blobs) {
      if (!found.trusted && !looksLikeChatUrl(hrefAtStart)) continue;
      const replies = normalizeList(found.list);
      if (replies.length > 0) return { replies, chatId: hrefAtStart, hasRealChatId: false };
    }
    return null;
  }

  let lastFetchSuccessAt = 0;

  function finalizeCachedReplies(rawReplies, prevSameHref) {
    let prevFpByRaw = null;
    if (prevSameHref && Array.isArray(prevSameHref.replies) && prevSameHref.replies.length > 0) {
      prevFpByRaw = new Map();
      for (const prev of prevSameHref.replies) {
        if (prev && typeof prev.raw === 'string' && !prevFpByRaw.has(prev.raw)) {
          prevFpByRaw.set(prev.raw, prev);
        }
      }
    }
    const replyIndexById = new Map();
    const replyIndexByStrId = new Map();
    const replies = new Array(rawReplies.length);
    for (let i = 0; i < rawReplies.length; i++) {
      const entry = rawReplies[i];
      const cachedFp = prevFpByRaw ? prevFpByRaw.get(entry.raw) : null;
      const reply = cachedFp
        ? {
            ...entry,
            cjk: cachedFp.cjk,
            cjkPrefix24: cachedFp.cjkPrefix24,
            fullCjk: cachedFp.fullCjk,
            head: cachedFp.head,
            proseChunks: cachedFp.proseChunks,
            mathCounts: cachedFp.mathCounts
          }
        : withFingerprints(entry);
      replies[i] = reply;
      if (reply && hasId(reply.id)) {
        if (!replyIndexById.has(reply.id)) replyIndexById.set(reply.id, i);
        const strId = String(reply.id);
        if (!replyIndexByStrId.has(strId)) replyIndexByStrId.set(strId, i);
      }
    }
    return { replies, replyIndexById, replyIndexByStrId };
  }

  function buildUnchangedIndexMaps(pinnedReplies, fetchedReplies, prevCache) {
    let anyIdChanged = false;
    for (let i = 0; i < pinnedReplies.length; i++) {
      if (pinnedReplies[i].id !== fetchedReplies[i].id) {
        anyIdChanged = true;
        break;
      }
    }
    if (!anyIdChanged) {
      return {
        replies: pinnedReplies,
        replyIndexById: prevCache.replyIndexById,
        replyIndexByStrId: prevCache.replyIndexByStrId
      };
    }
    const replyIndexById = new Map();
    const replyIndexByStrId = new Map();
    for (let i = 0; i < pinnedReplies.length; i++) {
      const id = pinnedReplies[i]?.id;
      if (hasId(id)) {
        if (!replyIndexById.has(id)) replyIndexById.set(id, i);
        const strId = String(id);
        if (!replyIndexByStrId.has(strId)) replyIndexByStrId.set(strId, i);
      }
    }
    for (let i = 0; i < fetchedReplies.length; i++) {
      const id = fetchedReplies[i]?.id;
      if (hasId(id)) {
        if (!replyIndexById.has(id)) replyIndexById.set(id, i);
        const strId = String(id);
        if (!replyIndexByStrId.has(strId)) replyIndexByStrId.set(strId, i);
      }
    }
    return { replies: pinnedReplies, replyIndexById, replyIndexByStrId };
  }

  async function ensureRaw(options = {}) {
    try {
      const force = Boolean(options?.force);
      if (!isElmPage()) {
        clearCache();
        lastFetchMeta = { status: null, shape: null, source: null, at: Date.now(), error: 'not-elm-page' };
        return null;
      }
      const now = Date.now();
      if (location.href !== activeHref) clearCache();
      activeHref = location.href;
      if (!force && isCacheFresh(now) && cache) return cache;
      const hrefAtStart = location.href;
      const reusable = inflight && inflight.href === hrefAtStart && inflight.gen === inflightGen;
      if (reusable && !force) return await inflight.promise;
      const prevSameHref = (cache && cache.href === hrefAtStart) ? cache : null;
      if (force) {
        resetCacheState(false);
        activeHref = hrefAtStart;
      }
      const currentGen = inflightGen;
      const promise = (async () => {
        try {
          // Network first (the payload the page itself loads); DOM-embedded
          // JSON only as a fallback when the network fails or changes shape.
          let fetched = null;
          let meta = null;
          const fetchStartedAt = Date.now();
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
          const allowIdRotation = Boolean(prevSameHref?.hasRealChatId && fetched.hasRealChatId);
          const prefixMatches = Boolean(
            prevSameHref &&
            prevSameHref.chatId === fetched.chatId &&
            fetched.replies.length >= prevSameHref.replies.length &&
            prevSameHref.replies.every((r, i) => {
              const f = fetched.replies[i];
              const idOk = r.id === f.id || (allowIdRotation && hasId(r.id) && hasId(f.id));
              return idOk && r.raw === f.raw && (r.type ?? null) === (f.type ?? null);
            })
          );
          const unchanged = prefixMatches && prevSameHref.replies.length === fetched.replies.length;
          const revision = unchanged ? prevSameHref.revision : ++cacheRevision;
          const nextStickyGen = prefixMatches && prevSameHref.stickyGen ? prevSameHref.stickyGen : ++stickyGen;
          const finalized = unchanged
            ? buildUnchangedIndexMaps(prevSameHref.replies, fetched.replies, prevSameHref)
            : finalizeCachedReplies(fetched.replies, prevSameHref);
          cache = {
            href: hrefAtStart,
            chatId: fetched.chatId,
            hasRealChatId: Boolean(fetched.hasRealChatId),
            replies: finalized.replies,
            replyIndexById: finalized.replyIndexById,
            replyIndexByStrId: finalized.replyIndexByStrId,
            fetchedAt: Date.now(),
            revision,
            stickyGen: nextStickyGen
          };
          lastFetchSuccessAt = fetchStartedAt;
          return cache;
        } catch {
          return null;
        } finally {
          if (inflight && inflight.promise === promise) inflight = null;
        }
      })();
      inflight = { href: hrefAtStart, gen: currentGen, promise };
      return (await promise) || null;
    } catch {
      return null;
    }
  }

  function hasId(value) {
    return value !== null && value !== undefined && value !== '';
  }

  function hasCacheForCurrentHref() {
    return Boolean(cache && (typeof location === 'undefined' || location.href === cache.href));
  }

  function getCacheKey() {
    try {
      if (!hasCacheForCurrentHref()) return null;
      const last = cache.replies.length > 0 ? cache.replies[cache.replies.length - 1] : null;
      const lastId = last?.id ?? last?.timestamp ?? 'none';
      return `${cache.chatId}:${cache.replies.length}:${lastId}:${cache.revision}`;
    } catch {
      return null;
    }
  }

  function getRawReplies() {
    try {
      if (!hasCacheForCurrentHref()) return [];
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
    const src = String(source || '');
    let total = 0;
    MATH_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = MATH_TOKEN_RE.exec(src)) !== null) {
      const token = m[0];
      counts.set(token, (counts.get(token) || 0) + 1);
      total++;
    }
    counts._total = total;
    return counts;
  }

  function sumMapValues(map) {
    let total = 0;
    for (const v of map.values()) total += v;
    return total;
  }

  function extractRawMathBodies(raw) {
    const bodies = [];
    const text = String(raw || '');
    const pattern = new RegExp(CORE.RAW_MATH_SEGMENT_SOURCE, 'g');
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
      const hasHiddenBackup = typeof container?.querySelector === 'function'
        ? Boolean(container.querySelector(HIDDEN_BACKUP_SELECTOR))
        : true;
      const sources = [];
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (hasHiddenBackup && node.closest?.(HIDDEN_BACKUP_SELECTOR)) continue;
        if (node.textContent) sources.push(node.textContent);
      }
      if (sources.length === 0 && container && container.querySelectorAll) {
        const katexNodes = container.querySelectorAll('.katex');
        for (let i = 0; i < katexNodes.length; i++) {
          const node = katexNodes[i];
          if (hasHiddenBackup && node.closest?.(HIDDEN_BACKUP_SELECTOR)) continue;
          const latex = node.dataset && node.dataset.copytexLatex;
          if (latex) sources.push(latex);
        }
      }
      if (sources.length === 0 && container) {
        const rawText = safeContainerText(container);
        if (rawText && (rawText.includes('$') || rawText.includes('\\(') || rawText.includes('\\['))) {
          const fallbackBodies = extractRawMathBodies(rawText);
          for (let i = 0; i < fallbackBodies.length; i++) {
            if (fallbackBodies[i]) sources.push(fallbackBodies[i]);
          }
        }
      }
      return mathTokenCounts(sources.join('\n'));
    } catch {
      const empty = new Map();
      empty._total = 0;
      return empty;
    }
  }

  function multisetJaccard(a, b) {
    try {
      if (!a || !b || a.size === 0 || b.size === 0) return 0;
      const sumA = typeof a._total === 'number' ? a._total : sumMapValues(a);
      const sumB = typeof b._total === 'number' ? b._total : sumMapValues(b);
      if (sumA < 3 || sumB < 3) return 0;
      const [small, large] = a.size <= b.size ? [a, b] : [b, a];
      let inter = 0;
      for (const [key, x] of small) {
        const y = large.get(key);
        if (y) inter += x < y ? x : y;
      }
      if (inter < 3) return 0;
      const union = sumA + sumB - inter;
      if (union < 3) return 0;
      return (inter / union) * 100;
    } catch {
      return 0;
    }
  }

  function scorePair(containerInput, domMath, reply, containerProseText) {
    const fp = scoreContainerAgainstReply(containerInput, reply, containerProseText);
    const math = multisetJaccard(domMath, reply.mathCounts) * 0.9;
    return { fp, math, combined: Math.max(fp, math) };
  }

  function safeContainerText(container) {
    return CORE.getTextExcluding(container, HIDDEN_BACKUP_SELECTOR, { fallbackOnError: '' });
  }

  function safeContainerProseText(container) {
    return CORE.getTextExcluding(container, `${HIDDEN_BACKUP_SELECTOR}, .katex, .katex-display`, { fallbackOnError: '' });
  }

  // ---- sticky pairing (stable across scans) ----

  const stickyPairing = new WeakMap();

  function readSticky(container, key) {
    try {
      if (!cache) return null;
      const hit = stickyPairing.get(container);
      if (!hit || hit.gen !== cache.stickyGen || hit.chatId !== cache.chatId) return null;
      if (!hasId(hit.replyId)) return null;
      let idx = cache.replyIndexById
        ? cache.replyIndexById.get(hit.replyId)
        : cache.replies.findIndex((entry) => entry && entry.id === hit.replyId);
      if (idx === undefined || idx < 0) {
        if (
          Number.isInteger(hit.replyIndex) &&
          hit.replyIndex >= 0 &&
          hit.replyIndex < cache.replies.length
        ) {
          const byIndex = cache.replies[hit.replyIndex];
          if (
            byIndex &&
            hasId(byIndex.id) &&
            byIndex.raw &&
            byIndex.raw === hit.raw &&
            (byIndex.type ?? null) === (hit.type ?? null)
          ) {
            idx = hit.replyIndex;
            hit.replyId = byIndex.id;
          }
        }
      }
      if (idx === undefined || idx < 0) return null;
      const reply = cache.replies[idx];
      if (!reply || !reply.raw || reply.raw !== hit.raw) return null;
      return { ...hit.match, raw: reply.raw, replyId: reply.id, replyIndex: idx, paired: true, sticky: true };
    } catch {
      return null;
    }
  }

  function writeSticky(container, key, reply, match, replyIndex = -1) {
    try {
      if (cache && reply && hasId(reply.id)) {
        const { score, orderOk, fpScore, mathScore } = match;
        stickyPairing.set(container, {
          replyId: reply.id,
          replyIndex: Number.isInteger(replyIndex) && replyIndex >= 0 ? replyIndex : -1,
          type: reply.type ?? null,
          raw: reply.raw,
          chatId: cache.chatId,
          key,
          gen: cache.stickyGen,
          match: { score, orderOk, fpScore, mathScore }
        });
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
    if (!text.trim()) return { reply: null, replyIndex: -1, score: 0, fpScore: 0, mathScore: 0 };
    const proseText = safeContainerProseText(container);
    const domMath = domMathCounts(container);
    let best = null;
    let bestIndex = -1;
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
        bestIndex = idx;
      }
    }
    return { reply: best, replyIndex: bestIndex, score: bestScore, fpScore: bestFp, mathScore: bestMath };
  }

  // ---- pairing diagnostics (memory-only, for the dev panel) ----

  function previewOf(container) {
    return CORE.getPreviewText(container, HIDDEN_BACKUP_SELECTOR, 16);
  }

  function unmatchedReason(score) {
    return score <= 0 ? 'no-candidate' : `below-threshold(${Math.round(score)})`;
  }

  function buildDecisionRow(container, outcome, paired) {
    return {
      preview: previewOf(container),
      replyId: outcome.replyId ?? null,
      paired,
      score: outcome.score ?? 0,
      orderOk: outcome.orderOk === true,
      fpScore: outcome.fpScore ?? 0,
      mathScore: outcome.mathScore ?? 0,
      sticky: outcome.sticky === true,
      reason: outcome.reason || 'unknown',
      at: Date.now()
    };
  }

  function recordSingleDecision(container, key, outcome) {
    // outcome: { raw|null, replyId, score, orderOk, fpScore, mathScore, reason }
    try {
      if (lastDecisionKey !== key) {
        resetDecisions(key, []);
      }
      const row = buildDecisionRow(
        container,
        outcome,
        typeof outcome.raw === 'string' && outcome.raw.length > 0
      );
      const existing = decisionRowByContainer.get(container);
      const index = existing ? lastDecisions.indexOf(existing) : -1;
      if (index >= 0) lastDecisions[index] = row;
      else lastDecisions.push(row);
      decisionRowByContainer.set(container, row);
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
        decisions: lastDecisions.map((row) => ({ ...row }))
      };
    } catch {
      return null;
    }
  }

  // Synchronous cache-only lookup: high-confidence match returns the raw
  // Markdown, anything else returns null so callers keep the legacy path.
  function getRawForContainer(container) {
    try {
      if (!hasCacheForCurrentHref() || !CORE.isConnectedSafe(container)) return null;
      const key = getCacheKey();
      const sticky = readSticky(container, key);
      if (sticky !== null) {
        recordSingleDecision(container, key, { ...sticky, reason: 'sticky' });
        return sticky.raw;
      }
      const best = bestSingleMatch(container);
      if (!best.reply || best.score < MATCH_THRESHOLD) {
        recordSingleDecision(container, key, {
          raw: null, replyId: null, score: best.score, orderOk: false,
          fpScore: best.fpScore, mathScore: best.mathScore,
          reason: unmatchedReason(best.score)
        });
        return null;
      }
      writeSticky(container, key, best.reply, { ...best, orderOk: false }, best.replyIndex);
      recordSingleDecision(container, key, {
        raw: best.reply.raw, replyId: best.reply.id, score: best.score,
        orderOk: false, fpScore: best.fpScore, mathScore: best.mathScore, reason: 'legacy-single'
      });
      return best.reply.raw;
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
    if (!Array.isArray(replies) || !sticky || !hasId(sticky.replyId)) return -1;
    if (
      Number.isInteger(sticky.replyIndex) &&
      sticky.replyIndex >= 0 &&
      sticky.replyIndex < replies.length
    ) {
      const entry = replies[sticky.replyIndex];
      if (entry && entry.id === sticky.replyId && entry.raw === sticky.raw) {
        return sticky.replyIndex;
      }
    }
    if (cache && cache.replies === replies && cache.replyIndexById) {
      const hit = cache.replyIndexById.get(sticky.replyId);
      return hit !== undefined ? hit : -1;
    }
    return replies.findIndex((entry) => entry && entry.id === sticky.replyId);
  }

  function alignContainersToReplies(containers, replies, fixedByIndex = null, blockedReplies = null) {
    const FIXED_ANCHOR_SCORE = 1000;
    const prepared = containers.map((container, idx) =>
      (fixedByIndex && fixedByIndex.has(idx)) ? null : prepareContainerForScoring(container)
    );
    const scored = containers.map((container, idx) => {
      if (fixedByIndex && fixedByIndex.has(idx)) {
        return null;
      }
      const struct = prepared[idx];
      const domMath = domMathCounts(container);
      return replies.map((reply, replyIdx) => {
        if (!reply.raw || (blockedReplies && blockedReplies.has(replyIdx))) return ZERO_PAIR_SCORE;
        return scorePair(struct, domMath, reply);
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
    const aligned = kept.map(({ containerIndex, replyIndex }) => ({
      container: containers[containerIndex],
      reply: replies[replyIndex],
      replyIndex,
      fpScore: scored[containerIndex][replyIndex].fp,
      mathScore: scored[containerIndex][replyIndex].math,
      combined: scored[containerIndex][replyIndex].combined,
      orderOk: true
    }));
    return { aligned, scored, prepared };
  }

  // Batch pairing for one scan tick: sticky hits, then order-backed
  // alignment, then legacy single pairing for leftovers. Returns
  // Map(container -> { raw, replyId, score, orderOk, fpScore, mathScore }).
  function getRawForContainerBatch(containers, options = null) {
    const out = new Map();
    try {
      if (!hasCacheForCurrentHref() || !Array.isArray(containers) || containers.length === 0) return out;
      const key = getCacheKey();
      const skipSticky = options && typeof options.skipSticky?.has === 'function' ? options.skipSticky : null;
      const ordered = [];
      const live = [];
      const livePositions = [];
      const stickyRows = [];
      const stickyContainers = [];
      const fixedByIndex = new Map();
      const claimedReplies = new Set();
      containers.forEach((container) => {
        if (!CORE.isConnectedSafe(container)) return;
        const pos = ordered.length;
        ordered.push(container);
        const isSkipped = Boolean(skipSticky && skipSticky.has(container));
        if (isSkipped) stickyPairing.delete(container);
        const sticky = isSkipped ? null : readSticky(container, key);
        if (sticky !== null) {
          const replyIndex = findReplyIndexForSticky(cache.replies, sticky);
          if (replyIndex >= 0 && !claimedReplies.has(replyIndex)) {
            const { replyIndex: _idx, ...stickyResult } = sticky;
            out.set(container, stickyResult);
            fixedByIndex.set(pos, { sticky: stickyResult, replyIndex });
            claimedReplies.add(replyIndex);
            stickyRows.push(buildDecisionRow(container, { ...stickyResult, sticky: true, reason: 'sticky' }, true));
            stickyContainers.push(container);
            return;
          }
        }
        live.push(container);
        livePositions.push(pos);
      });
      if (live.length === 0) {
        resetDecisions(key, stickyRows);
        for (let i = 0; i < stickyRows.length; i++) decisionRowByContainer.set(stickyContainers[i], stickyRows[i]);
        return out;
      }
      const { aligned, scored, prepared } = alignContainersToReplies(ordered, cache.replies, fixedByIndex, claimedReplies);
      const rows = [];
      const rowContainers = [];
      const note = (container, outcome) => {
        rows.push(buildDecisionRow(container, outcome, out.has(container)));
        rowContainers.push(container);
      };
      aligned.forEach(({ container, reply, replyIndex, fpScore, mathScore, combined, orderOk }) => {
        out.set(container, { raw: reply.raw, replyId: reply.id, score: combined, orderOk, fpScore, mathScore });
        claimedReplies.add(replyIndex);
        writeSticky(container, key, reply, { score: combined, orderOk, fpScore, mathScore }, replyIndex);
        note(container, {
          replyId: reply.id, score: combined, orderOk, fpScore, mathScore,
          reason: combined >= MATCH_THRESHOLD ? 'aligned' : 'aligned-weak'
        });
      });
      live.forEach((container, liveIdx) => {
        if (out.has(container)) return;
        const pos = livePositions[liveIdx];
        const struct = prepared[pos];
        const row = struct && struct.compact ? scored[pos] : null;
        let bestReply = null;
        let bestIndex = -1;
        let bestScore = 0;
        let bestFp = 0;
        let bestMath = 0;
        if (row) {
          for (let idx = 0; idx < cache.replies.length; idx++) {
            if (claimedReplies.has(idx)) continue;
            const cell = row[idx];
            if (!cell || cell.combined <= bestScore) continue;
            const reply = cache.replies[idx];
            if (!reply.raw) continue;
            bestScore = cell.combined;
            bestFp = cell.fp;
            bestMath = cell.math;
            bestReply = reply;
            bestIndex = idx;
          }
        }
        if (bestReply && bestScore >= MATCH_THRESHOLD) {
          if (bestIndex >= 0) claimedReplies.add(bestIndex);
          out.set(container, {
            raw: bestReply.raw,
            replyId: bestReply.id,
            score: bestScore,
            orderOk: false,
            fpScore: bestFp,
            mathScore: bestMath
          });
          writeSticky(container, key, bestReply, {
            score: bestScore,
            fpScore: bestFp,
            mathScore: bestMath,
            orderOk: false
          }, bestIndex);
          note(container, {
            replyId: bestReply.id, score: bestScore, orderOk: false,
            fpScore: bestFp, mathScore: bestMath, reason: 'legacy-single'
          });
          return;
        }
        note(container, {
          replyId: null, score: bestScore, orderOk: false,
          fpScore: bestFp, mathScore: bestMath,
          reason: unmatchedReason(bestScore)
        });
      });
      resetDecisions(key, stickyRows.concat(rows));
      for (let i = 0; i < stickyRows.length; i++) decisionRowByContainer.set(stickyContainers[i], stickyRows[i]);
      for (let i = 0; i < rows.length; i++) decisionRowByContainer.set(rowContainers[i], rows[i]);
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
      if (!hasCacheForCurrentHref() || !hasId(id)) return null;
      const target = String(id);
      const idx = cache.replyIndexByStrId?.get(target);
      const entry = idx !== undefined
        ? cache.replies[idx]
        : cache.replies.find((item) => item && hasId(item.id) && String(item.id) === target);
      return entry && typeof entry.raw === 'string' ? entry.raw : null;
    } catch {
      return null;
    }
  }

  function resetCacheState(bumpStickyGen) {
    cache = null;
    inflight = null;
    inflightGen++;
    if (bumpStickyGen) stickyGen++;
    activeHref = null;
    resetDecisions(null, []);
    lastFetchMeta = null;
    lastFetchSuccessAt = 0;
  }

  function clearCache() {
    resetCacheState(true);
  }

  globalThis.ELMMathFixerRaw = {
    ensureRaw,
    getRawById,
    getRawForContainer,
    getRawForContainerBatch,
    getRawReplies,
    getCacheKey,
    hasInflight,
    getPairingReport,
    isElmPage,
    getLastFetchAt: () => lastFetchSuccessAt,
    clearCache
  };
})();
