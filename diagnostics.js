(function () {
  'use strict';

  const CORE = globalThis.ELMMathFixerCore;
  const INTERNAL = globalThis.ELMMathFixerUIInternal;
  if (!CORE || !INTERNAL) return;

  const CONTAINER_SELECTOR = CORE.CONTAINER_SELECTOR;
  const DEV_STORAGE_KEY = 'elmMathFixerDev';
  const {
    PROMPT_BUTTON_ID,
    FIXER_TOGGLE_ID,
    WORKSPACE_ID,
    DEV_PANEL_ID,
    HIDDEN_COPY_BACKUP_SELECTOR,
    USER_COPY_BUTTON_CLASS
  } = INTERNAL.constants;

  const {
    warn,
    devEl,
    createCopyActionButton,
    createCardShell,
    isVisible,
    parseRgbColor,
    findSidebarRoot,
    extractKatexTex,
    getSettings,
    getExtensionVersion
  } = INTERNAL.utils;

  function tryOr(fn, fallback = null) {
    try {
      return fn();
    } catch {
      return fallback;
    }
  }

  function positionDevPanel(panel, button) {
    const rect = button.getBoundingClientRect();
    const margin = 12;
    // The dev panel is wider than the prompt panel: measure the actual box
    // (callers position after unhiding) instead of assuming prompt width.
    const measuredWidth = panel.getBoundingClientRect?.().width || 0;
    const panelWidth = Math.min(measuredWidth > 0 ? measuredWidth : 420, window.innerWidth - 32);
    const estimatedHeight = Math.min(520, panel.scrollHeight || 420);

    const left = Math.max(16, Math.min(rect.right - panelWidth, window.innerWidth - panelWidth - 16));
    panel.style.left = `${left}px`;
    const top = rect.top - estimatedHeight - margin;
    const finalTop = top > 16 ? top : rect.bottom + margin;
    panel.style.top = `${finalTop}px`;
    panel.style.maxHeight = `${Math.max(160, Math.floor(window.innerHeight - finalTop - 16))}px`;
  }

  const DEV_REASONS = {
    'sticky': 'sticky hit',
    'aligned': 'paired >=50',
    'aligned-weak': 'paired 30-50 (order-backed)',
    'legacy-single': 'paired >=50 (single)',
    'no-candidate': 'miss: no signal',
    'unknown': 'miss: unknown'
  };

  const DEV_ENGINES = {
    'fast-foreign': 'Lite (foreign chrome)',
    'fast-no-anchors': 'Lite (no anchors)',
    'fast-gaps-noop': 'Lite (gaps skipped)',
    'fast-fallback': 'Lite (gap threw)',
    'raw-skipped-foreign': 'Skipped (foreign)',
    'raw-no-anchors': 'Skipped (no anchors)',
    'raw-gaps-noop': 'Skipped (gaps)',
    'raw-fallback-skipped': 'Skipped (gap threw)',
    'raw-no-cache': 'Skipped (no cache)',
    'raw-fetch-failed': 'Skipped (fetch failed)',
    'raw-unpaired': 'Skipped (unpaired)'
  };

  const DEV_SCAN_KINDS = {
    'full': 'raw',
    'lite': 'lite',
    'fast': 'lite',
    'streaming-fast': 'streaming (lite)',
    'full-no-cache': 'lite fallback (no cache)',
    'full-fetch-failed': 'lite fallback (fetch failed)',
    'full-ensure-failed': 'lite fallback',
    'raw-no-cache': 'raw (no cache)',
    'raw-fetch-failed': 'raw (fetch failed)',
    'raw-ensure-failed': 'raw unavailable',
    'off-restore': 'off'
  };

  function formatScanKindLabel(kind) {
    if (!kind) return null;
    return DEV_SCAN_KINDS[kind] || kind;
  }

  // ---- Developer Diagnostics ----

  const NON_FULLDOC_PATCH_SELECTOR =
    '.elm-math-full-rendered, .elm-math-full-block, .elm-math-rescued-block, .elm-math-rescued-wrapper, .elm-math-rescued-text, .elm-math-rescued-code-rendered, .elm-math-local-rendered, .elm-math-native-brace-repair';
  const RED_KATEX_DESCENDANT_SELECTOR = '.katex [style*="cc0000" i], .katex [style*="rgb(204, 0, 0)"]';
  const diagFullDocCache = new WeakMap();

  function isExcludedDiagNode(node) {
    return Boolean(
      node?.closest?.(HIDDEN_COPY_BACKUP_SELECTOR) ||
      node?.closest?.(`#${WORKSPACE_ID}, #${DEV_PANEL_ID}`)
    );
  }

  function diagPreview(el, stripHidden = true) {
    return CORE.getPreviewText(el, stripHidden ? HIDDEN_COPY_BACKUP_SELECTOR : '', 16);
  }

  function countFormulaStats(root, skipExcluded) {
    const texList = [];
    let katexCount = 0;
    let redKatexNodes = 0;
    let katexErrorNodes = 0;
    if (!root || typeof root.querySelectorAll !== 'function') {
      return { katexCount, redKatexNodes, katexErrorNodes, errorCount: 0, texList };
    }

    root.querySelectorAll('.katex-error').forEach((el) => {
      if (skipExcluded && isExcludedDiagNode(el)) return;
      katexErrorNodes += 1;
    });

    const redRoots = new Set();
    const redNodes = root.querySelectorAll(RED_KATEX_DESCENDANT_SELECTOR);
    for (let i = 0; i < redNodes.length; i++) {
      let outer = redNodes[i].closest?.('.katex');
      while (outer && outer.parentElement) {
        const next = outer.parentElement.closest?.('.katex');
        if (!next || (root !== document && !root.contains(next))) break;
        outer = next;
      }
      if (outer && (!skipExcluded || !isExcludedDiagNode(outer))) {
        redRoots.add(outer);
      }
    }

    root.querySelectorAll('.katex').forEach((el) => {
      if (el.parentElement?.closest?.('.katex')) return;
      if (skipExcluded && isExcludedDiagNode(el)) return;
      katexCount += 1;
      if (redRoots.has(el)) redKatexNodes += 1;
      const tex = extractKatexTex(el).replace(/\s+/g, ' ').trim();
      texList.push(tex);
    });

    return {
      katexCount,
      redKatexNodes,
      katexErrorNodes,
      errorCount: katexErrorNodes + redKatexNodes,
      texList
    };
  }

  function countUnmatchedTex(beforeList, afterList) {
    if (!beforeList.length || !afterList.length) return 0;
    const pool = new Map();
    afterList.forEach((tex) => {
      if (!tex) return;
      pool.set(tex, (pool.get(tex) || 0) + 1);
    });
    let unmatched = 0;
    beforeList.forEach((tex) => {
      if (!tex) return;
      const remaining = pool.get(tex) || 0;
      if (remaining > 0) pool.set(tex, remaining - 1);
      else unmatched += 1;
    });
    return unmatched;
  }

  function analyzePageMathRepairs(bypassCache = false) {
    const empty = {
      dom: { katexNodes: 0, fullDocContainers: 0, gapOrFastPatches: 0, remainingErrors: 0 },
      repairs: { total: 0, rescued: 0, errorsCleared: 0, rewritten: 0, repairedReplies: 0, remainingErrors: 0 },
      byPreview: []
    };
    try {
      const visibleStats = countFormulaStats(document, true);
      let fullDocContainers = 0;
      let gapOrFastPatches = 0;
      let totalRescued = 0;
      let totalErrorsCleared = 0;
      let totalRewritten = 0;
      const repairedContainers = new Set();
      const byPreview = [];
      const containerStatsMap = new Map();

      const addContainerRepair = (container, rescuedDelta, errDelta, rewriteDelta) => {
        if (!container) return;
        const deltaTotal = rescuedDelta + errDelta + rewriteDelta;
        if (deltaTotal > 0) repairedContainers.add(container);
        let rec = containerStatsMap.get(container);
        if (!rec) {
          rec = {
            cleanPreview: diagPreview(container, true),
            rawPreview: diagPreview(container, false),
            rescued: 0,
            errorsCleared: 0,
            rewritten: 0,
            total: 0
          };
          containerStatsMap.set(container, rec);
          byPreview.push(rec);
        }
        rec.rescued += rescuedDelta;
        rec.errorsCleared += errDelta;
        rec.rewritten += rewriteDelta;
        rec.total = rec.rescued + rec.errorsCleared + rec.rewritten;
      };

      document.querySelectorAll('.elm-math-full-doc').forEach((fullDoc) => {
        if (isExcludedDiagNode(fullDoc)) return;
        fullDocContainers += 1;
        const container = fullDoc.parentElement;
        const fullGen = container?.dataset?.fullGen || '';
        const childCount = container?.children?.length ?? -1;
        const origHolder = container?.querySelector?.(':scope > .elm-math-full-original') || null;
        const cached = !bypassCache && container && fullGen ? diagFullDocCache.get(container) : null;

        let rescued;
        let errorsCleared;
        let rewritten;
        if (
          cached &&
          cached.gen === fullGen &&
          cached.childCount === childCount &&
          cached.fullDoc === fullDoc &&
          cached.origHolder === origHolder
        ) {
          rescued = cached.rescued;
          errorsCleared = cached.errorsCleared;
          rewritten = cached.rewritten;
        } else {
          const after = countFormulaStats(fullDoc, false);
          const before = origHolder
            ? countFormulaStats(origHolder, false)
            : { katexCount: 0, katexErrorNodes: 0, redKatexNodes: 0, errorCount: 0, texList: [] };

          const beforeTotal = before.katexCount + before.katexErrorNodes;
          const afterTotal = after.katexCount + after.katexErrorNodes;
          rescued = Math.max(0, afterTotal - beforeTotal);
          errorsCleared = Math.max(0, before.errorCount - after.errorCount);
          const redCleared = Math.max(0, before.redKatexNodes - after.redKatexNodes);
          const unmatched = countUnmatchedTex(before.texList, after.texList);
          rewritten = Math.max(0, Math.min(after.katexCount, unmatched) - redCleared);
          if (container && fullGen) {
            diagFullDocCache.set(container, {
              gen: fullGen,
              childCount,
              fullDoc,
              origHolder,
              rescued,
              errorsCleared,
              rewritten
            });
          }
        }

        totalRescued += rescued;
        totalErrorsCleared += errorsCleared;
        totalRewritten += rewritten;
        addContainerRepair(container, rescued, errorsCleared, rewritten);
      });

      document.querySelectorAll(NON_FULLDOC_PATCH_SELECTOR).forEach((el) => {
        if (isExcludedDiagNode(el) || el.closest?.('.elm-math-full-doc')) return;
        if (el.parentElement?.closest?.(NON_FULLDOC_PATCH_SELECTOR)) return;
        gapOrFastPatches += 1;
        const isBraceRepair = el.classList.contains('elm-math-native-brace-repair');
        const rescued = isBraceRepair ? 0 : 1;
        const rewritten = isBraceRepair ? 1 : 0;
        totalRescued += rescued;
        totalRewritten += rewritten;
        const container = el.closest?.(CONTAINER_SELECTOR) || el.parentElement;
        addContainerRepair(container, rescued, 0, rewritten);
      });

      return {
        dom: {
          katexNodes: visibleStats.katexCount,
          fullDocContainers,
          gapOrFastPatches,
          remainingErrors: visibleStats.errorCount
        },
        repairs: {
          total: totalRescued + totalErrorsCleared + totalRewritten,
          rescued: totalRescued,
          errorsCleared: totalErrorsCleared,
          rewritten: totalRewritten,
          repairedReplies: repairedContainers.size,
          remainingErrors: visibleStats.errorCount
        },
        byPreview
      };
    } catch {
      return empty;
    }
  }

  const DEV_STATIC_NAV_LABELS = new Set([
    'math fixer',
    'prompts',
    'model guide',
    'folders',
    'chat history',
    'new chat',
    'recent chats',
    'tools',
    'close tools',
    'open tools'
  ]);
  const DEV_CHAT_MESSAGE_SELECTOR = `${CONTAINER_SELECTOR}, .markdown-user`;

  function cleanDiagTitle(raw, maxLen = 64) {
    const collapsed = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!collapsed) return '';
    return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1)}…` : collapsed;
  }

  function cleanVisibleContainerText(el) {
    return CORE.getTextExcluding(el, HIDDEN_COPY_BACKUP_SELECTOR, { fallbackOnError: '' });
  }

  function isCandidateChatTitle(text) {
    const clean = cleanDiagTitle(text, 120);
    if (!clean) return false;
    if (DEV_STATIC_NAV_LABELS.has(clean.toLowerCase())) return false;
    if (/\bAI BUDGET\b|£\s*\d/i.test(clean)) return false;
    return true;
  }

  function detectActiveChatContext(pairing) {
    let pathname = '/';
    try {
      pathname = location.pathname || '/';
    } catch {
      pathname = '/';
    }
    const rawChatId = pairing?.cache?.chatId;
    const chatId = rawChatId && !/^https?:\/\//i.test(String(rawChatId)) ? String(rawChatId) : null;

    let messageCount = 0;
    try {
      document.querySelectorAll(DEV_CHAT_MESSAGE_SELECTOR).forEach((el) => {
        if (isExcludedDiagNode(el)) return;
        if (el.parentElement?.closest?.(DEV_CHAT_MESSAGE_SELECTOR)) return;
        messageCount += 1;
      });
    } catch {
      messageCount = 0;
    }

    let title = '';
    try {
      const promptBtn = document.getElementById(PROMPT_BUTTON_ID);
      const sidebarRoot = findSidebarRoot(promptBtn) || document.querySelector('aside, nav, [role="navigation"]');
      if (sidebarRoot) {
        const activeSelectors = '[aria-current="page"], .active, .selected, .is-active, .mdc-list-item--activated';
        const activeItems = Array.from(sidebarRoot.querySelectorAll(activeSelectors));
        for (const item of activeItems) {
          if (item.id === PROMPT_BUTTON_ID || item.closest?.(`#${PROMPT_BUTTON_ID}, #${WORKSPACE_ID}, #${DEV_PANEL_ID}`)) continue;
          if (!isVisible(item)) continue;
          const text = cleanDiagTitle(item.textContent || '');
          if (isCandidateChatTitle(text)) {
            title = text;
            break;
          }
        }
        if (!title) {
          const rows = Array.from(sidebarRoot.querySelectorAll('a, button, [role="button"], [role="listitem"], li'));
          for (const item of rows) {
            if (item.id === PROMPT_BUTTON_ID || item.closest?.(`#${PROMPT_BUTTON_ID}, #${WORKSPACE_ID}, #${DEV_PANEL_ID}`)) continue;
            if (!isVisible(item)) continue;
            const bg = parseRgbColor(getComputedStyle(item).backgroundColor);
            if (!bg || bg.a <= 0.25 || (bg.r >= 245 && bg.g >= 245 && bg.b >= 245)) continue;
            const text = cleanDiagTitle(item.textContent || '');
            if (isCandidateChatTitle(text)) {
              title = text;
              break;
            }
          }
        }
      }
    } catch {
      title = '';
    }

    if (!title && messageCount > 0) {
      try {
        const docTitle = String(document.title || '')
          .replace(/\s*(?:[-–—|/]\s*)?ELM\s*$/i, '')
          .trim();
        if (docTitle && isCandidateChatTitle(docTitle) && !/^university of edinburgh$/i.test(docTitle)) {
          title = cleanDiagTitle(docTitle);
        }
      } catch {
        // Ignore document.title read errors.
      }
    }

    if (!title && messageCount > 0) {
      try {
        const users = Array.from(document.querySelectorAll('.markdown-user'));
        for (const u of users) {
          if (isExcludedDiagNode(u)) continue;
          const snippet = cleanDiagTitle(cleanVisibleContainerText(u), 36);
          if (snippet) {
            title = snippet;
            break;
          }
        }
      } catch {
        // Ignore DOM read errors.
      }
    }

    const isChatRoute = /\/(?:c|chat)\//i.test(pathname);
    return {
      hasChat: messageCount > 0,
      isChatRoute,
      title: cleanDiagTitle(title),
      pathname,
      chatId,
      refLabel: chatId || pathname,
      messageCount
    };
  }

  function collectDevReport(analysisOverride = null) {
    const UI = globalThis.ELMMathFixerUI;
    const version = tryOr(() => getExtensionVersion());
    const katexVersion = tryOr(() => (globalThis.katex && globalThis.katex.version) || null);
    const pairing = tryOr(() => globalThis.ELMMathFixerRaw?.getPairingReport?.() ?? null);
    const scan = tryOr(() => globalThis.ELMMathFixerRuntime?.getScanReport?.() ?? null);

    const s = getSettings();
    const macroDiag = globalThis.ELMMathFixerSettings?.getMacroDiagnostics?.() || {
      total: s.macros.length,
      enabled: s.macros.filter((m) => m.enabled !== false).length,
      valid: 0,
      invalid: 0
    };
    const runtime = globalThis.ELMMathFixerRuntime;
    const perf = tryOr(() => (typeof runtime?.getPerfStats === 'function' ? runtime.getPerfStats() : null));
    const mathCoreCaches = tryOr(() => (typeof CORE?.getCacheStats === 'function' ? CORE.getCacheStats() : null));
    const analysis = analysisOverride || analyzePageMathRepairs();
    const context = detectActiveChatContext(pairing);

    return {
      enabled: typeof UI?.isFixerEnabled === 'function' ? UI.isFixerEnabled() : true,
      mode: typeof UI?.getFixerMode === 'function' ? UI.getFixerMode() : 'auto',
      version,
      katexVersion,
      context,
      settings: {
        repairMode: s.repairMode,
        topBarControl: s.topBarControl,
        userCopyButton: s.userCopyButton,
        userCopyMode: s.userCopyMode,
        selectionCopyTex: s.selectionCopyTex,
        selectionCopyMode: s.selectionCopyMode,
        selectionCopyDelimiters: s.selectionCopyDelimiters
      },
      macros: {
        total: macroDiag.total,
        enabled: macroDiag.enabled,
        valid: macroDiag.valid,
        invalid: macroDiag.invalid
      },
      runtime: {
        quiet: typeof runtime?.isMathQuiet === 'function' ? runtime.isMathQuiet() : null,
        settled: typeof runtime?.isScanSettled === 'function' ? runtime.isScanSettled() : null,
        userCopyButtons: document.querySelectorAll(`.${USER_COPY_BUTTON_CLASS}`).length
      },
      repairs: analysis.repairs,
      perf,
      dom: analysis.dom,
      memory: {
        rawCacheBytes: pairing?.cache?.approxBytes || 0,
        rawCacheReplies: pairing?.cache?.replies || 0,
        mathCore: mathCoreCaches,
        jsHeap: readJsHeapSnapshot()
      },
      pairing,
      scan
    };
  }

  function devAge(at) {
    if (!at) return 'n/a';
    const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
    return seconds + 's ago';
  }

  function formatBytes(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'n/a';
    if (bytes === 0) return '0 B';
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatMs(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return 'n/a';
    const rounded = (Math.round(ms * 10) / 10).toFixed(1);
    if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s (${rounded} ms)`;
    return `${rounded} ms`;
  }

  function readJsHeapSnapshot() {
    try {
      const mem = globalThis.performance?.memory;
      if (!mem || typeof mem.usedJSHeapSize !== 'number') return null;
      return {
        usedBytes: mem.usedJSHeapSize,
        totalBytes: typeof mem.totalJSHeapSize === 'number' ? mem.totalJSHeapSize : null,
        limitBytes: typeof mem.jsHeapSizeLimit === 'number' ? mem.jsHeapSizeLimit : null
      };
    } catch {
      return null;
    }
  }

  function devReasonLabel(reason) {
    if (!reason) return 'miss: unknown';
    if (reason in DEV_REASONS) return DEV_REASONS[reason];
    return reason;
  }

  function buildDiagnosticsActions(onRefresh) {
    const actions = devEl('div', 'elm-mf-actions');

    const refreshButton = devEl('button', 'elm-mf-copy', 'Refresh snapshot');
    refreshButton.type = 'button';
    refreshButton.addEventListener('click', onRefresh);
    actions.appendChild(refreshButton);

    const rescanButton = devEl('button', 'elm-mf-copy', 'Force page rescan');
    rescanButton.type = 'button';
    let rescanTimer = null;
    rescanButton.addEventListener('click', () => {
      try {
        globalThis.ELMMathFixerRuntime?.scan?.([document], true, { rawForce: true, explicitRescan: true });
      } catch (error) {
        warn('dev rescan failed:', error);
      }
      clearTimeout(rescanTimer);
      rescanButton.textContent = 'Scanning...';
      rescanTimer = window.setTimeout(() => {
        rescanTimer = null;
        rescanButton.textContent = 'Force page rescan';
        if (rescanButton.isConnected) onRefresh();
      }, 600);
    });
    actions.appendChild(rescanButton);

    const clearCacheBtn = devEl('button', 'elm-mf-copy', 'Clear raw cache');
    clearCacheBtn.type = 'button';
    clearCacheBtn.addEventListener('click', () => {
      try {
        globalThis.ELMMathFixerRaw?.clearCache?.();
      } catch (error) {
        warn('clear cache failed:', error);
      }
      onRefresh();
    });
    actions.appendChild(clearCacheBtn);

    actions.appendChild(createCopyActionButton('Copy JSON', () => JSON.stringify(collectDevReport(), null, 2)));
    return actions;
  }

  function createDevPill(label, tone = 'muted') {
    return devEl('span', `elm-mf-dev-pill is-${tone}`, label);
  }

  function appendDevKvRow(list, label, valueNodeOrText) {
    const row = devEl('div', 'elm-mf-dev-kv-row');
    row.appendChild(devEl('span', 'elm-mf-dev-kv-label', label));
    const val = devEl('span', 'elm-mf-dev-kv-val');
    if (valueNodeOrText && typeof valueNodeOrText === 'object' && valueNodeOrText.nodeType) {
      val.appendChild(valueNodeOrText);
    } else {
      val.textContent = valueNodeOrText === null || valueNodeOrText === undefined ? 'n/a' : String(valueNodeOrText);
    }
    row.appendChild(val);
    list.appendChild(row);
  }

  function createDevKpiCard(title, value, subtitle, pillLabel, pillTone = 'muted') {
    const card = devEl('section', 'elm-mf-dev-kpi');
    const head = devEl('div', 'elm-mf-dev-kpi-head');
    head.appendChild(devEl('span', 'elm-mf-dev-kpi-label', title));
    if (pillLabel) head.appendChild(createDevPill(pillLabel, pillTone));
    card.appendChild(head);
    card.appendChild(devEl('div', 'elm-mf-dev-kpi-val', value));
    card.appendChild(devEl('div', 'elm-mf-dev-kpi-sub', subtitle));
    return card;
  }

  function formatEngineBadge(engine) {
    if (!engine) return createDevPill('-', 'muted');
    if (engine === 'doc') return createDevPill('Raw (doc)', 'ok');
    if (engine === 'gaps') return createDevPill('Raw (gaps)', 'ok');
    if (engine === 'gaps-no-op') return createDevPill('Raw (no math)', 'ok');
    if (engine === 'gaps-partial') return createDevPill('Raw + Lite', 'warn');
    if (engine === 'system-notice') return createDevPill('System notice', 'muted');
    if (engine.startsWith('fast')) {
      const text = engine === 'fast' ? 'Lite' : (DEV_ENGINES[engine] || engine);
      return createDevPill(text, 'warn');
    }
    if (engine.startsWith('raw-')) {
      return createDevPill(DEV_ENGINES[engine] || engine, 'warn');
    }
    return createDevPill(DEV_ENGINES[engine] || engine, 'muted');
  }

  function takeMatchingEntry(pool, preview) {
    if (!pool || pool.length === 0) return null;
    if (preview) {
      const exactIdx = pool.findIndex((item) => item.preview === preview || item.cleanPreview === preview || item.rawPreview === preview);
      if (exactIdx >= 0) return pool.splice(exactIdx, 1)[0];
      const prefixIdx = preview.length >= 10
        ? pool.findIndex((item) => {
            const p = item.cleanPreview || item.rawPreview || item.preview || '';
            return p.length >= 10 && (preview.startsWith(p.slice(0, 10)) || p.startsWith(preview.slice(0, 10)));
          })
        : -1;
      if (prefixIdx >= 0) return pool.splice(prefixIdx, 1)[0];
      return null;
    }
    return pool.shift();
  }

  function buildMessageBreakdownRows(report, byPreview) {
    if (!report.enabled || report.mode === 'off') return [];
    const scanRows = (report.scan && report.scan.decisions) || [];
    const pairingPool = report.mode === 'lite'
      ? []
      : ((report.pairing && report.pairing.decisions) || []).map((d) => ({ ...d }));
    const repairPool = (byPreview || []).map((r) => ({ ...r }));
    const merged = [];

    if (scanRows.length > 0) {
      scanRows.forEach((scanRow) => {
        const pairingRow = takeMatchingEntry(pairingPool, scanRow.preview);
        const repairRow = takeMatchingEntry(repairPool, scanRow.preview || pairingRow?.preview);
        merged.push({
          preview: scanRow.preview || pairingRow?.preview || '',
          engine: scanRow.engine || '',
          foreign: scanRow.foreign === true,
          paired: scanRow.paired,
          pairingRow,
          repairRow
        });
      });
    }
    while (pairingPool.length > 0) {
      const pairingRow = pairingPool.shift();
      const repairRow = takeMatchingEntry(repairPool, pairingRow.preview);
      merged.push({
        preview: pairingRow.preview || '',
        engine: '',
        foreign: false,
        paired: pairingRow.paired,
        pairingRow,
        repairRow
      });
    }
    while (repairPool.length > 0) {
      const repairRow = repairPool.shift();
      merged.push({
        preview: repairRow.cleanPreview || repairRow.rawPreview || '',
        engine: '',
        foreign: false,
        paired: null,
        pairingRow: null,
        repairRow
      });
    }
    return merged;
  }

  function formatFixSummaryCell(row, enabled) {
    if (!enabled) return createDevPill('off', 'muted');
    const rep = row.repairRow;
    if (!rep || rep.total === 0) return devEl('span', 'elm-mf-dev-cell-muted', '0');
    const parts = [];
    if (rep.rescued > 0) parts.push(`${rep.rescued} rescued`);
    if (rep.errorsCleared > 0) parts.push(`${rep.errorsCleared} err`);
    if (rep.rewritten > 0) parts.push(`${rep.rewritten} rewr`);
    const wrap = devEl('div', 'elm-mf-dev-fix-cell');
    wrap.appendChild(devEl('strong', null, String(rep.total)));
    if (parts.length > 0) wrap.appendChild(devEl('span', 'elm-mf-dev-cell-muted', ` (${parts.join(', ')})`));
    return wrap;
  }

  function formatPairingSummaryCell(row) {
    const p = row.pairingRow;
    if (!p) {
      if (row.paired === true) return 'paired';
      if (row.paired === false) return 'unpaired';
      return '-';
    }
    const reason = devReasonLabel(p.reason);
    const idPart = p.replyId === null || p.replyId === undefined ? '-' : `#${p.replyId}`;
    const scorePart = String(Math.round(p.score || 0));
    const orderPart = p.orderOk ? '' : ' (out of order)';
    return `${scorePart} · ${idPart} · ${reason}${orderPart}`;
  }

  function renderDiagnosticsDashboard(body, options = {}) {
    const compact = options.compact === true;
    const savedOpen = new Map();
    body.querySelectorAll('details[data-dev-section]').forEach((details) => {
      if (details.dataset.devSection) savedOpen.set(details.dataset.devSection, details.open);
    });
    const scroller = body.closest?.(`#${DEV_PANEL_ID}, #${WORKSPACE_ID}`) || null;
    const savedScrollTop = scroller ? scroller.scrollTop : 0;
    const savedBodyScrollTop = body.scrollTop;

    const analysis = options.snapshot?.analysis || analyzePageMathRepairs(options.bypassCache === true);
    const report = options.snapshot?.report || collectDevReport(analysis);
    const frag = document.createDocumentFragment();

    const rep = report.repairs || { total: 0, rescued: 0, errorsCleared: 0, rewritten: 0, repairedReplies: 0, remainingErrors: 0 };
    const perf = report.perf;
    const dom = report.dom;
    const mem = report.memory;
    const mc = mem?.mathCore;
    const heap = mem?.jsHeap;
    const fetchMeta = report.pairing?.fetch || null;
    const cacheInfo = report.pairing?.cache || null;
    const pairingDecisions = report.pairing?.decisions || [];
    const scan = report.scan || null;
    const ctx = report.context || detectActiveChatContext(report.pairing);

    // 0. Active Chat Context Banner
    const contextBar = devEl('div', 'elm-mf-dev-context');
    const contextMain = devEl('div', 'elm-mf-dev-context-main');
    contextMain.appendChild(createDevPill(ctx.hasChat ? 'Inspecting chat' : 'No active chat', ctx.hasChat ? 'ok' : 'muted'));
    const contextTitle = ctx.title
      ? ctx.title
      : ctx.hasChat
        ? 'Current chat'
        : `No chat messages on current page (${ctx.pathname})`;
    contextMain.appendChild(devEl('span', 'elm-mf-dev-context-title', contextTitle));
    contextBar.appendChild(contextMain);

    const metaParts = [];
    if (ctx.chatId) metaParts.push(`chat:${ctx.chatId}`);
    else if (ctx.pathname && ctx.pathname !== '/') metaParts.push(ctx.pathname);
    if (ctx.messageCount > 0) metaParts.push(`${ctx.messageCount} msgs`);
    if (metaParts.length > 0) {
      contextBar.appendChild(devEl('span', 'elm-mf-dev-context-meta', metaParts.join(' · ')));
    }
    frag.appendChild(contextBar);

    // 1. KPI Summary Strip
    const kpiGrid = devEl('div', 'elm-mf-dev-kpi-grid');

    const repairPill = !report.enabled
      ? ['Fixer Off', 'muted']
      : rep.remainingErrors > 0
        ? [`${rep.remainingErrors} err left`, 'warn']
        : [`${rep.repairedReplies} replies`, rep.total > 0 ? 'ok' : 'muted'];
    const repairVal = report.enabled ? `${rep.total} fixes` : 'Off';
    const repairSub = report.enabled
      ? `${rep.rescued} rescued · ${rep.errorsCleared} errors cleared · ${rep.rewritten} rewritten`
      : 'Turn Fixer On to repair formulas in this chat';
    kpiGrid.appendChild(createDevKpiCard('Repairs (this chat)', repairVal, repairSub, repairPill[0], repairPill[1]));

    const lastMs = perf && perf.lastRenderMs !== null ? perf.lastRenderMs : null;
    const lastJobs = perf && typeof perf.lastJobs === 'number' && perf.lastJobs > 0 ? perf.lastJobs : 0;
    const fastLimitMs = Math.min(250, Math.max(50, lastJobs * 8));
    const moderateLimitMs = Math.min(800, Math.max(200, lastJobs * 20));
    const speedPill = lastMs === null
      ? ['Idle', 'muted']
      : lastMs < fastLimitMs
        ? ['Fast', 'ok']
        : lastMs < moderateLimitMs
          ? ['Moderate', 'muted']
          : ['Slow', 'warn'];
    const speedVal = lastMs !== null ? formatMs(lastMs) : 'n/a';
    const wallPart = perf && typeof perf.lastWallMs === 'number' && Number.isFinite(perf.lastWallMs) && lastMs !== null
      ? ` · wall ${formatMs(perf.lastWallMs)}`
      : '';
    const speedSub = `${formatScanKindLabel(perf?.lastKind) || 'idle'}${wallPart} · fetch ${perf && perf.lastFetchMs !== null ? formatMs(perf.lastFetchMs) : 'n/a'} · ${perf?.scans || 0} scans`;
    kpiGrid.appendChild(createDevKpiCard('Render Speed', speedVal, speedSub, speedPill[0], speedPill[1]));

    const pairedCount = pairingDecisions.filter((d) => d.paired).length;
    const isOffMode = !report.enabled || report.mode === 'off';
    const isLiteMode = report.enabled && report.mode === 'lite';
    const pairingPill = isOffMode
      ? ['Fixer Off', 'muted']
      : isLiteMode
        ? ['Lite mode', 'muted']
        : scan?.degraded === true
          ? [report.mode === 'raw' ? 'Partial skip' : 'Fallback', 'warn']
          : pairingDecisions.length > 0 && pairedCount === pairingDecisions.length
            ? ['Aligned', 'ok']
            : pairingDecisions.length > 0
              ? ['Partial', 'warn']
              : ['No data', 'muted'];
    const pairingVal = isOffMode
      ? 'Off'
      : isLiteMode
        ? 'Not used'
        : pairingDecisions.length > 0
          ? `${pairedCount} / ${pairingDecisions.length}`
          : dom.fullDocContainers > 0
            ? `${dom.fullDocContainers} raw-doc`
            : 'n/a';
    const pairingSub = isOffMode
      ? 'Raw pairing is paused while Fixer is Off'
      : isLiteMode
        ? 'Lite mode runs on-page without raw chat pairing'
        : scan?.degraded === true
          ? (report.mode === 'raw' ? 'Raw skipped >=1 reply (strict mode)' : 'Lite fallback used on >=1 reply')
          : scan?.degraded === null && report.mode !== 'raw'
            ? 'Streaming Lite preview (waiting for settle)'
            : scan?.degraded === null
              ? 'Waiting for streaming to finish before Raw render'
              : pairingDecisions.length > 0
                ? `${pairedCount} replies matched to raw Markdown`
                : 'Open a chat and run a scan to inspect pairing';
    kpiGrid.appendChild(createDevKpiCard('Pairing Health', pairingVal, pairingSub, pairingPill[0], pairingPill[1]));

    const cachePill = mem && mem.rawCacheReplies > 0
      ? [`${mem.rawCacheReplies} replies`, 'ok']
      : ['Empty', 'muted'];
    const cacheVal = mem && mem.rawCacheReplies > 0 ? formatBytes(mem.rawCacheBytes) : '0 B';
    const cacheSub = `LRU ${mc ? `${mc.validationEntries}/${mc.limit}` : 'n/a'} · Heap ${heap ? formatBytes(heap.usedBytes) : 'n/a'}`;
    kpiGrid.appendChild(createDevKpiCard('Memory & Caches', cacheVal, cacheSub, cachePill[0], cachePill[1]));

    frag.appendChild(kpiGrid);

    // 2. Structured Detail Cards
    const cardsGrid = devEl('div', 'elm-mf-dev-cards-grid');

    const runtimeCard = createCardShell(
      'Runtime & Features',
      createDevPill(report.enabled ? `On (${report.mode})` : 'Off', report.enabled ? 'ok' : 'muted')
    );
    const runtimeKv = devEl('div', 'elm-mf-dev-kv');
    appendDevKvRow(runtimeKv, 'Fixer', createDevPill(report.enabled ? 'On' : 'Off', report.enabled ? 'ok' : 'muted'));
    appendDevKvRow(runtimeKv, 'Repair control', `${report.settings.repairMode || 'auto'} (${report.settings.topBarControl === 'bar' ? 'mode bar' : 'switch'})`);
    appendDevKvRow(runtimeKv, 'Version', `${report.version ? 'v' + report.version : 'n/a'} · KaTeX ${report.katexVersion || 'n/a'}`);
    appendDevKvRow(
      runtimeKv,
      'Custom macros',
      `${report.macros.valid} active (${report.macros.enabled} enabled, ${report.macros.invalid} invalid, ${report.macros.total} total)`
    );
    appendDevKvRow(
      runtimeKv,
      'User copy buttons',
      `${report.runtime.userCopyButtons} mounted (${report.settings.userCopyButton ? report.settings.userCopyMode : 'disabled'})`
    );
    appendDevKvRow(
      runtimeKv,
      'Selection copy-tex',
      report.settings.selectionCopyTex
        ? `${report.settings.selectionCopyMode} (${report.settings.selectionCopyDelimiters === 'paren' ? '\\(\\) / \\[\\]' : '$ / $$'})`
        : 'disabled'
    );
    appendDevKvRow(runtimeKv, 'Runtime state', `quiet=${String(report.runtime.quiet)}, settled=${String(report.runtime.settled)}`);
    runtimeCard.appendChild(runtimeKv);
    cardsGrid.appendChild(runtimeCard);

    const perfMemCard = createCardShell('Performance & Memory', createDevPill(`${dom.katexNodes} KaTeX`, 'muted'));
    const perfMemKv = devEl('div', 'elm-mf-dev-kv');
    appendDevKvRow(
      perfMemKv,
      'Last render',
      perf && perf.lastRenderMs !== null
        ? `${formatMs(perf.lastRenderMs)}${perf.lastKind ? ` (${formatScanKindLabel(perf.lastKind)})` : ''}${typeof perf.lastWallMs === 'number' && Number.isFinite(perf.lastWallMs) ? ` · wall ${formatMs(perf.lastWallMs)}` : ''}`
        : 'n/a'
    );
    appendDevKvRow(
      perfMemKv,
      'Last raw fetch',
      perf && perf.lastFetchMs !== null ? formatMs(perf.lastFetchMs) : 'n/a'
    );
    appendDevKvRow(
      perfMemKv,
      'Session scans',
      perf && perf.scans > 0
        ? `${perf.scans} scans · ${formatMs(perf.totalRenderMs)} total (max ${formatMs(perf.maxRenderMs)})`
        : '0 scans'
    );
    appendDevKvRow(
      perfMemKv,
      'Visible math DOM',
      `${dom.katexNodes} KaTeX (${dom.fullDocContainers} raw-doc, ${dom.remainingErrors || 0} errors)`
    );
    appendDevKvRow(
      perfMemKv,
      'Raw text cache',
      mem && mem.rawCacheReplies > 0
        ? `${formatBytes(mem.rawCacheBytes)} (${mem.rawCacheReplies} replies)`
        : '0 B (empty)'
    );
    appendDevKvRow(
      perfMemKv,
      'Validation LRU',
      mc
        ? `expr ${mc.validationEntries}/${mc.limit} · seg ${mc.segmentEntries}/${mc.limit} · cmds ${mc.knownCommands}`
        : 'n/a'
    );
    appendDevKvRow(
      perfMemKv,
      'Tab JS heap (ELM + ext)',
      heap
        ? `${formatBytes(heap.usedBytes)} / ${formatBytes(heap.totalBytes)}${heap.limitBytes ? ` (limit ${formatBytes(heap.limitBytes)})` : ''}`
        : 'n/a (browser unsupported)'
    );
    perfMemCard.appendChild(perfMemKv);
    cardsGrid.appendChild(perfMemCard);

    frag.appendChild(cardsGrid);

    // 3. Message Breakdown (unified scan + pairing + per-reply fixes)
    const mergedRows = buildMessageBreakdownRows(report, analysis.byPreview);
    const msgDetails = devEl('details', 'elm-mf-card elm-mf-dev-details');
    msgDetails.dataset.devSection = 'messages';
    msgDetails.open = savedOpen.has('messages')
      ? savedOpen.get('messages')
      : (compact ? scan?.degraded === true : mergedRows.length > 0);
    const msgSummary = devEl('summary', 'elm-mf-dev-summary');
    const msgSummaryLeft = devEl('span', 'elm-mf-dev-summary-title', 'Message breakdown');
    const msgBadges = devEl('span', 'elm-mf-dev-summary-badges');
    msgBadges.appendChild(createDevPill(`${mergedRows.length} messages`, 'muted'));
    if (scan?.degraded === true) msgBadges.appendChild(createDevPill(report.mode === 'raw' ? 'Partial skip' : 'Lite fallback', 'warn'));
    msgSummary.append(msgSummaryLeft, msgBadges);
    msgDetails.appendChild(msgSummary);

    if (mergedRows.length === 0) {
      msgDetails.appendChild(devEl('div', 'elm-mf-empty-state',
        'No per-message decisions recorded yet. Click "Force page rescan" on a chat to inspect each reply.'));
    } else {
      const wrap = devEl('div', 'elm-mf-dev-table-wrap');
      const table = devEl('table', 'elm-mf-dev-msgtable');
      const thead = devEl('thead');
      const headRow = devEl('tr');
      ['#', 'Preview', 'Engine', 'Fixes', 'Pairing'].forEach((label) => {
        headRow.appendChild(devEl('th', null, label));
      });
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = devEl('tbody');
      mergedRows.slice(0, 30).forEach((row, idx) => {
        const tr = devEl('tr');
        tr.appendChild(devEl('td', 'elm-mf-dev-col-num', String(idx + 1)));

        const prevTd = devEl('td', 'elm-mf-dev-col-prev');
        prevTd.appendChild(devEl('code', 'elm-mf-dev-preview', row.preview || '(empty)'));
        tr.appendChild(prevTd);

        const engTd = devEl('td', 'elm-mf-dev-col-engine');
        engTd.appendChild(formatEngineBadge(row.engine));
        if (row.foreign) {
          engTd.appendChild(document.createTextNode(' '));
          engTd.appendChild(createDevPill('foreign', 'muted'));
        }
        tr.appendChild(engTd);

        const fixTd = devEl('td', 'elm-mf-dev-col-fix');
        fixTd.appendChild(formatFixSummaryCell(row, report.enabled));
        tr.appendChild(fixTd);

        tr.appendChild(devEl('td', 'elm-mf-dev-col-pair', formatPairingSummaryCell(row)));
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      msgDetails.appendChild(wrap);
      if (mergedRows.length > 30) {
        msgDetails.appendChild(devEl('div', 'elm-mf-card-desc', `${mergedRows.length - 30} additional rows omitted.`));
      }
    }
    frag.appendChild(msgDetails);

    // 4. Collapsible Raw Fetch & Scan Internals (no private content; open by default in full view)
    const rawDetails = devEl('details', 'elm-mf-card elm-mf-dev-details');
    rawDetails.dataset.devSection = 'internals';
    const hasFetchProblem = Boolean(fetchMeta?.error) || scan?.degraded === true;
    rawDetails.open = savedOpen.has('internals')
      ? savedOpen.get('internals')
      : (compact ? hasFetchProblem : true);
    const rawSummary = devEl('summary', 'elm-mf-dev-summary');
    rawSummary.appendChild(devEl('span', 'elm-mf-dev-summary-title', 'Raw fetch & scan internals'));
    const rawBadge = fetchMeta?.error
      ? ['Fetch error', 'warn']
      : fetchMeta
        ? [`HTTP ${fetchMeta.status ?? 'n/a'}`, 'ok']
        : ['Not fetched', 'muted'];
    rawSummary.appendChild(createDevPill(rawBadge[0], rawBadge[1]));
    rawDetails.appendChild(rawSummary);

    const internalsGrid = devEl('div', 'elm-mf-dev-cards-grid');

    const fetchKv = devEl('div', 'elm-mf-dev-kv');
    if (!fetchMeta) {
      appendDevKvRow(fetchKv, 'Raw fetch', 'never attempted yet');
    } else {
      appendDevKvRow(fetchKv, 'HTTP status', fetchMeta.status === null || fetchMeta.status === undefined ? 'n/a' : fetchMeta.status);
      appendDevKvRow(fetchKv, 'Payload shape', fetchMeta.shape || 'n/a');
      appendDevKvRow(fetchKv, 'Source', fetchMeta.source || 'n/a');
      appendDevKvRow(fetchKv, 'Error', fetchMeta.error || 'none');
      appendDevKvRow(fetchKv, 'Fetched', devAge(fetchMeta.at));
    }
    appendDevKvRow(fetchKv, 'Cache replies', cacheInfo ? cacheInfo.replies : '0 (empty)');
    appendDevKvRow(fetchKv, 'Cache key', cacheInfo?.key || 'n/a');
    appendDevKvRow(fetchKv, 'Cache age', cacheInfo ? devAge(Date.now() - (cacheInfo.ageMs || 0)) : 'n/a');
    internalsGrid.appendChild(fetchKv);

    const scanKv = devEl('div', 'elm-mf-dev-kv');
    if (!scan) {
      appendDevKvRow(scanKv, 'Last scan', 'none recorded yet');
    } else {
      appendDevKvRow(scanKv, 'Scan kind', formatScanKindLabel(scan.kind) || 'n/a');
      appendDevKvRow(scanKv, 'Container jobs', scan.jobs);
      const timingParts = [];
      if (scan.renderMs !== null && scan.renderMs !== undefined) timingParts.push(`render ${formatMs(scan.renderMs)}`);
      if (scan.wallMs !== null && scan.wallMs !== undefined && typeof scan.wallMs === 'number' && Number.isFinite(scan.wallMs)) timingParts.push(`wall ${formatMs(scan.wallMs)}`);
      if (scan.fetchMs !== null && scan.fetchMs !== undefined) timingParts.push(`fetch ${formatMs(scan.fetchMs)}`);
      appendDevKvRow(scanKv, 'Timing', timingParts.length > 0 ? timingParts.join(', ') : 'n/a');
      const degradedLabel = report.mode === 'raw' ? 'Replies skipped' : 'Fallback used';
      const degradedValue = isOffMode
        ? 'n/a (off)'
        : isLiteMode
          ? 'n/a (lite)'
          : scan.degraded === null || scan.degraded === undefined
            ? 'n/a (streaming)'
            : String(scan.degraded);
      appendDevKvRow(scanKv, degradedLabel, degradedValue);
      appendDevKvRow(scanKv, 'Recorded', devAge(scan.at));
    }
    internalsGrid.appendChild(scanKv);

    rawDetails.appendChild(internalsGrid);
    frag.appendChild(rawDetails);
    body.replaceChildren(frag);
    if (scroller) scroller.scrollTop = savedScrollTop;
    body.scrollTop = savedBodyScrollTop;
  }

  function renderWorkspaceDeveloperTab(panel, isTabStillActive) {
    panel.replaceChildren();
    const topbar = devEl('div', 'elm-mf-dev-topbar');
    topbar.appendChild(devEl('div', 'elm-mf-help',
      'In-memory diagnostics (same live data as Alt+click on the top-bar Fixer control). JSON includes chat identifiers and short previews; review before sharing.'));
    const body = devEl('div', 'elm-mf-devbody elm-mf-dev-dashboard');
    const actions = buildDiagnosticsActions(() => {
      const workspace = document.getElementById(WORKSPACE_ID);
      if (body.isConnected && workspace && !workspace.hidden && (!isTabStillActive || isTabStillActive())) {
        renderDiagnosticsDashboard(body, { compact: false, bypassCache: true });
      }
    });
    topbar.appendChild(actions);
    panel.appendChild(topbar);
    panel.appendChild(body);
    renderDiagnosticsDashboard(body, { compact: false });
  }

  // ---- Floating Dev Popup ----

  let devAutoOpened = false;
  let devPanelListenersAttached = false;
  let devPanelPointerDownInside = false;

  function onDevPanelPointerDown(event) {
    const panel = document.getElementById(DEV_PANEL_ID);
    devPanelPointerDownInside = Boolean(panel && !panel.hidden && event.target && panel.contains(event.target));
  }

  function onDevPanelDocumentClick(event) {
    const panel = document.getElementById(DEV_PANEL_ID);
    if (!panel || panel.hidden) {
      setDevPanelGlobalListeners(false);
      return;
    }
    if (devPanelPointerDownInside) {
      devPanelPointerDownInside = false;
      return;
    }
    const target = event.target;
    if (!target || panel.contains(target)) return;
    const toggle = document.getElementById(FIXER_TOGGLE_ID);
    if (toggle && toggle.contains(target)) return;
    toggleDevPanel(false);
  }

  function onDevPanelKeyDown(event) {
    if (event.isComposing || event.keyCode === 229 || event.key !== 'Escape') return;
    const panel = document.getElementById(DEV_PANEL_ID);
    if (!panel || panel.hidden) return;
    event.preventDefault();
    toggleDevPanel(false);
  }

  function setDevPanelGlobalListeners(active) {
    if (active && !devPanelListenersAttached) {
      document.addEventListener('pointerdown', onDevPanelPointerDown, true);
      document.addEventListener('click', onDevPanelDocumentClick, true);
      document.addEventListener('keydown', onDevPanelKeyDown);
      devPanelListenersAttached = true;
    } else if (!active && devPanelListenersAttached) {
      document.removeEventListener('pointerdown', onDevPanelPointerDown, true);
      document.removeEventListener('click', onDevPanelDocumentClick, true);
      document.removeEventListener('keydown', onDevPanelKeyDown);
      devPanelListenersAttached = false;
      devPanelPointerDownInside = false;
    }
  }

  function isDevEnabled() {
    try {
      return localStorage.getItem(DEV_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  function buildDevPanel() {
    const oldPanel = document.getElementById(DEV_PANEL_ID);
    if (oldPanel) oldPanel.remove();

    const panel = document.createElement('div');
    panel.id = DEV_PANEL_ID;
    panel.hidden = true;

    const title = devEl('div', 'elm-mf-panel-title');
    title.appendChild(devEl('span', null, 'Fixer Diagnostics (dev)'));

    const titleActions = devEl('div', 'elm-mf-panel-title-actions');
    const openFullButton = devEl('button', 'elm-mf-dev-openfull', 'Open full view');
    openFullButton.type = 'button';
    openFullButton.addEventListener('click', () => {
      toggleDevPanel(false);
      INTERNAL.workspace.openTab?.('developer');
    });
    titleActions.appendChild(openFullButton);

    const closeButton = document.createElement('button');
    closeButton.className = 'elm-mf-close';
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Close diagnostics panel');
    closeButton.textContent = '\u00d7';
    closeButton.addEventListener('click', () => {
      toggleDevPanel(false);
    });
    titleActions.appendChild(closeButton);
    title.appendChild(titleActions);
    panel.appendChild(title);

    const help = devEl('div', 'elm-mf-help',
      'In-memory diagnostics. Alt+click toggles this popup. Force rescan may fetch raw text and repair the page. JSON includes chat identifiers and text previews; review before sharing.');
    panel.appendChild(help);

    const body = document.createElement('div');
    body.className = 'elm-mf-devbody elm-mf-dev-dashboard elm-mf-dev-compact';
    const actions = buildDiagnosticsActions(() => {
      if (panel.isConnected && !panel.hidden) renderDevPanel(panel, { bypassCache: true });
    });
    // Actions first: the diagnostic body can grow taller than the viewport
    // (the panel scrolls), so the buttons stay reachable without scrolling.
    panel.appendChild(actions);
    panel.appendChild(body);

    document.body.appendChild(panel);
    return panel;
  }

  function renderDevPanel(panel, options = {}) {
    const body = panel.querySelector('.elm-mf-devbody');
    if (body) renderDiagnosticsDashboard(body, { compact: true, ...options });
  }

  function toggleDevPanel(force) {
    let panel = document.getElementById(DEV_PANEL_ID);
    const show = force !== undefined ? force === true : !(panel && !panel.hidden);
    if (!show) {
      if (panel) panel.hidden = true;
      setDevPanelGlobalListeners(false);
      return;
    }
    if (!panel || !panel.isConnected) panel = buildDevPanel();
    renderDevPanel(panel);
    panel.hidden = false;
    const toggle = document.getElementById(FIXER_TOGGLE_ID);
    if (toggle) positionDevPanel(panel, toggle);
    setDevPanelGlobalListeners(true);
  }

  Object.assign(INTERNAL.diagnostics, {
    renderDiagnosticsDashboard,
    renderWorkspaceDeveloperTab,
    isPopupOpen() {
      const devPanel = document.getElementById(DEV_PANEL_ID);
      return Boolean(devPanel && !devPanel.hidden);
    },
    createSharedSnapshot(bypassCache = false) {
      const analysis = analyzePageMathRepairs(bypassCache);
      const report = collectDevReport(analysis);
      return { analysis, report };
    },
    refreshPopupIfOpen(snapshot = null) {
      const devPanel = document.getElementById(DEV_PANEL_ID);
      if (devPanel && !devPanel.hidden) renderDevPanel(devPanel, { snapshot });
    },
    repositionIfOpen() {
      const devPanel = document.getElementById(DEV_PANEL_ID);
      const toggle = document.getElementById(FIXER_TOGGLE_ID);
      if (toggle && devPanel && !devPanel.hidden) positionDevPanel(devPanel, toggle);
    },
    autoOpenIfDev() {
      if (!devAutoOpened && isDevEnabled()) {
        devAutoOpened = true;
        try {
          toggleDevPanel(true);
        } catch (error) {
          warn('dev panel auto-open failed:', error);
        }
      }
    }
  });

  if (globalThis.ELMMathFixerUI) {
    Object.assign(globalThis.ELMMathFixerUI, {
      toggleDevPanel,
      isDevEnabled
    });
  }
})();
