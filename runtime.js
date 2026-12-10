(function () {
  'use strict';

  const CORE = globalThis.ELMMathFixerCore;
  const CONTAINER_SELECTOR = CORE.CONTAINER_SELECTOR;
  const HIDDEN_BACKUP_SELECTOR = CORE.HIDDEN_BACKUP_SELECTOR;
  const DEBUG = false;
  const SCAN_DELAY_MS = 180;
  const SETTLE_SCAN_DELAY_MS = 700;
  // Silent streaming gate (no UI change): content mutations within this window
  // mean the page is still growing; scroll-correcting restores wait for quiet.
  const QUIET_MS = 1500;
  const QUIET_POLL_MS = 200;
  const QUIET_MAX_WAIT_MS = 8000;
  const SELF_MUTATION_SELECTOR = '.elm-math-rescued-block, .elm-math-rescued-wrapper, .elm-math-rescued-code, .elm-math-rescued-text, .elm-math-hidden-original, .elm-math-split-original, .elm-math-code-unescaped, .elm-math-local-chain, .elm-math-native-brace-repair, .elm-math-boundary-space, .elm-math-local-original, .elm-math-full-original, .elm-math-full-rendered, .elm-math-full-block, .elm-math-full-hidden, .elm-math-full-doc, .elm-mf-user-copy, .elm-mf-user-copy-slot, #elm-math-fixer-workspace, .elm-mf-nav-curtain';
  const OBSERVER_OPTIONS = {
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'hidden', 'style', 'aria-hidden'],
    subtree: true
  };
  const MATH_REPAIR = globalThis.ELMMathFixerRepair;
  const UI = globalThis.ELMMathFixerUI;
  const SETTINGS = globalThis.ELMMathFixerSettings || null;
  const RAW = globalThis.ELMMathFixerRaw || null;
  const FULL = globalThis.ELMMathFixerFull || null;
  const FULLDOC = globalThis.ELMMathFixerFullDoc || null;

  if (!MATH_REPAIR) throw new Error('ELM Math Fixer repair engine failed to load.');
  if (!UI) throw new Error('ELM Math Fixer UI module failed to load.');

  const CONTROL_SELECTOR = `#${UI.fixerToggleId || 'elm-math-fixer-toggle'}, #${UI.promptButtonId || 'elm-math-fixer-prompt-button'}`;
  const IGNORED_UI_SELECTOR = `#${UI.devPanelId || 'elm-math-fixer-dev-panel'}, #${UI.workspaceId || 'elm-math-fixer-workspace'}, .elm-mf-user-copy, .elm-mf-user-copy-slot, .elm-mf-nav-curtain`;
  const IGNORED_TARGET_SELECTOR = `${IGNORED_UI_SELECTOR}, ${CONTROL_SELECTOR}`;
  const COMPOSER_SELECTOR = 'textarea, input, [contenteditable="true"]';
  const UI_REFRESH_THROTTLE_MS = 250;

  const { processContainer, restoreAllRescuedMath } = MATH_REPAIR;
  const log = (...args) => {
    if (DEBUG) console.log('[ELM Math Fixer]', ...args);
  };
  const warn = (...args) => {
    if (DEBUG) console.warn('[ELM Math Fixer]', ...args);
  };

  function getRootElement(root) {
    if (!root || root === document) return root;
    return root.nodeType === Node.ELEMENT_NODE ? root : root.parentElement;
  }

  function collectScanJobs(roots) {
    const containers = new Set();
    const fullScan = roots.includes(document);

    roots.forEach((root) => {
      if (!root) return;
      if (root === document) {
        document.querySelectorAll(CONTAINER_SELECTOR).forEach((container) => containers.add(container));
        return;
      }

      const element = getRootElement(root);
      if (!element?.isConnected) return;
      const closest = element.closest?.(CONTAINER_SELECTOR);
      if (closest) {
        const nested = closest.querySelectorAll?.(CONTAINER_SELECTOR);
        if (nested && nested.length > 0) {
          nested.forEach((container) => containers.add(container));
        } else {
          containers.add(closest);
        }
      }
      if (element.matches?.(CONTAINER_SELECTOR)) containers.add(element);
      element.querySelectorAll?.(CONTAINER_SELECTOR).forEach((container) => containers.add(container));
    });

    const allContainers = Array.from(containers);
    const parentContainers = new Set();
    if (allContainers.length > 1) {
      for (let i = 0; i < allContainers.length; i++) {
        let ancestor = allContainers[i]?.parentElement;
        while (ancestor) {
          if (containers.has(ancestor)) parentContainers.add(ancestor);
          ancestor = ancestor.parentElement;
        }
      }
    }
    const containerList = allContainers.filter((container) => !parentContainers.has(container));

    return containerList.map((container) => ({
      container,
      roots: fullScan
        ? null
        : roots.filter((root) => {
          const element = getRootElement(root);
          return Boolean(
            element &&
            (element === container || container.contains(element) || element.contains?.(container))
          );
        })
    }));
  }

  function restoreEverything(options = {}) {
    clearColdFastTimer();
    clearQuietUpgradeTimer();
    clearPendingSettleState();
    activeScanEpoch++;
    degradedContainers.clear();
    dirtyContainers = new WeakSet();
    settledContainerKey = new WeakMap();
    lastFullDegraded = null;
    try {
      UI.setFullDegraded?.(false);
    } catch {
      // Best-effort UI degraded reset.
    }
    try {
      FULL?.restoreAllFull?.();
    } catch {
      // Full teardown is best-effort; the fast restore below still runs.
    }
    const result = restoreAllRescuedMath(options);
    if (options?.savedScroll) {
      MATH_REPAIR.restoreScrollAnchor?.(options.savedScroll);
    }
    return result;
  }

  function teardownForModeSwitch(options = {}) {
    return runUnobserved(() => restoreEverything(options));
  }

  function clearPendingSettleState() {
    clearSettleTimer();
    pendingSettleRoots.clear();
    pendingSettleFullDoc = false;
    queuedSettleRawForce = false;
  }

  function normalizeRuntimeMode(rawMode) {
    const m = String(rawMode || '').toLowerCase();
    if (m === 'lite' || m === 'fast') return 'lite';
    if (m === 'raw') return 'raw';
    if (m === 'auto' || m === 'full') return 'auto';
    if (m === 'off') return 'off';
    return 'auto';
  }

  function getCurrentRuntimeMode() {
    return typeof UI.getFixerMode === 'function'
      ? normalizeRuntimeMode(UI.getFixerMode())
      : (UI.isFixerEnabled() ? 'lite' : 'off');
  }

  function isRawMode(mode) {
    return mode === 'auto' || mode === 'raw';
  }

  function scan(roots = [document], refreshUi = true, options = {}) {
    return runUnobserved(() => {
      const urlChanged = handleUrlChangeIfNeeded();
      const spaSwitched = !urlChanged && detectSpaChatSwitch();
      const effectiveRoots = (urlChanged || spaSwitched) ? [document] : roots;
      if (refreshUi || urlChanged || spaSwitched) UI.ensurePromptLauncher();
      const mode = getCurrentRuntimeMode();
      if (mode === 'off') {
        clearQuietUpgradeTimer();
        clearColdFastTimer();
        clearPendingSettleState();
        // During active streaming, per-tick restores would thrash on every token;
        // skip here and let the toggle's quiet-gated restore do a single
        // scroll-correcting pass once the page settles.
        if (!isMathQuiet()) return;
        const restoreStart = nowMs();
        restoreEverything();
        noteOffRestore(nowMs() - restoreStart);
        if (effectiveRoots.length > 0) UI.refreshOpenDevViews?.();
        return;
      }

      if (typeof renderMathInElement !== 'function') {
        warn('KaTeX auto-render is not available. Check manifest paths.');
        return;
      }

      const jobs = (!urlChanged && !spaSwitched && Array.isArray(options.precomputedJobs))
        ? options.precomputedJobs
        : collectScanJobs(effectiveRoots);
      log('matched scan jobs:', jobs.length);
      if (isRawMode(mode) && FULL && RAW) {
        return scanFullJobs(jobs, options, mode);
      }
      if (mode === 'lite') {
        clearQuietUpgradeTimer();
        clearColdFastTimer();
        for (const c of trackedContainers) {
          if (!CORE.isConnectedSafe(c)) trackedContainers.delete(c);
        }
        for (let i = 0; i < jobs.length; i++) {
          const c = jobs[i].container;
          if (c?.isConnected) trackedContainers.add(c);
        }
        if (jobs.length === 0 && lastScanReport?.mode === 'lite') {
          if (degradedContainers.size > 0) syncPageDegradedState(false);
          return;
        }
        runFastBatch(jobs, {
          mode: 'lite',
          kind: 'lite',
          degraded: false,
          restoreFull: true,
          markDegraded: false,
          decisionEngine: 'fast',
          recordEmptyPerf: jobs.length > 0,
          syncAndRefresh: true
        });
        return;
      }
      runFastBatch(jobs, {
        mode,
        kind: 'fast',
        degraded: true,
        restoreFull: true,
        skipRepair: mode === 'raw',
        decisionEngine: mode === 'raw' ? 'raw-unpaired' : 'fast',
        recordEmptyPerf: false
      });
      jobs.forEach(({ container }) => markContainerDegraded(container, true));
      syncPageDegradedState(true);
    });
  }

  // Last scan summary & per-chat timing counters for diagnostics (memory-only, never throws).
  let lastScanReport = null;

  function nowMs() {
    try {
      if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now();
      }
    } catch {
      // Fall back to Date.now().
    }
    return Date.now();
  }

  function roundMs(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return Math.round(Math.max(0, value) * 10) / 10;
  }

  function createPerfStats(url) {
    return {
      url: url || '',
      scans: 0,
      totalRenderMs: 0,
      maxRenderMs: 0,
      lastRenderMs: null,
      lastWallMs: null,
      lastJobs: 0,
      lastFetchMs: null,
      lastKind: null
    };
  }

  let perfStats = createPerfStats(location.href);

  function resetPerfStats(url = location.href) {
    perfStats = createPerfStats(url);
  }

  function recordPerfTiming(kind, renderMs, fetchMs = null, extra = null) {
    try {
      if (perfStats.url !== location.href) resetPerfStats(location.href);
      if (typeof renderMs === 'number' && Number.isFinite(renderMs)) {
        perfStats.scans += 1;
        perfStats.totalRenderMs = roundMs(perfStats.totalRenderMs + renderMs) ?? perfStats.totalRenderMs;
        perfStats.maxRenderMs = Math.max(perfStats.maxRenderMs, renderMs);
        perfStats.lastRenderMs = renderMs;
        const wallMs = extra && typeof extra.wallMs === 'number' && Number.isFinite(extra.wallMs)
          ? extra.wallMs
          : renderMs;
        perfStats.lastWallMs = wallMs;
        if (extra && typeof extra.jobs === 'number' && Number.isFinite(extra.jobs) && extra.jobs >= 0) {
          perfStats.lastJobs = extra.jobs;
        }
      }
      if (typeof fetchMs === 'number' && Number.isFinite(fetchMs)) {
        perfStats.lastFetchMs = fetchMs;
      }
      if (kind) perfStats.lastKind = kind;
    } catch {
      // Diagnostics never break scanning.
    }
  }

  function getPerfStats() {
    try {
      if (perfStats.url !== location.href) resetPerfStats(location.href);
      return { ...perfStats };
    } catch {
      return null;
    }
  }

  function previewText(container) {
    return CORE.getPreviewText(container, HIDDEN_BACKUP_SELECTOR, 16);
  }

  function recordScanReport(report) {
    try {
      lastScanReport = { at: Date.now(), url: location.href, ...report };
    } catch {
      // Diagnostics never break scanning.
    }
  }

  function noteOffRestore(renderMs = null) {
    clearQuietUpgradeTimer();
    degradedContainers.clear();
    lastFullDegraded = false;
    try {
      UI.setFullDegraded?.(false);
    } catch {
      // Best-effort UI degraded reset.
    }
    recordScanReport({
      kind: 'off-restore',
      mode: 'off',
      jobs: 0,
      degraded: false,
      renderMs: roundMs(renderMs),
      wallMs: roundMs(renderMs),
      fetchMs: null,
      decisions: []
    });
  }

  function getScanReport() {
    try {
      if (lastScanReport?.url !== location.href) lastScanReport = null;
      if (!lastScanReport) return null;
      return JSON.parse(JSON.stringify(lastScanReport));
    } catch {
      return null;
    }
  }

  // Full-mode upgrades are async (they wait on the raw fetch). Chain them so
  // two overlapping scans can never interleave: the later run always builds
  // its DOM model after the earlier one finished (and sees its stamp).
  let fullChain = Promise.resolve();
  let pendingFullWork = 0;
  let quietUpgradeTimer = null;
  let coldFastTimer = null;
  let coldFastToken = 0;
  let sawMathMutationWhileOff = false;
  const degradedContainers = new Set();
  const trackedContainers = new Set();
  let sawRemovedMathContainer = false;
  let pendingChatSwitchForceRaw = false;
  let activeScanEpoch = 0;
  let dirtyContainers = new WeakSet();
  let settledContainerKey = new WeakMap();
  let lastFullDegraded = null;
  const COLD_FAST_DELAY_MS = 200;
  const COLD_FAST_MAX_JOBS = 6;
  const COLD_FAST_BUDGET_MS = 16;
  const FULL_CHUNK_ONSCREEN_BUDGET_MS = 12;
  const FULL_CHUNK_OFFSCREEN_BUDGET_MS = 16;
  const FULL_CHUNK_HIDDEN_BUDGET_MS = 50;
  const FULL_CHUNK_ONSCREEN_MAX_MUTATIONS = 4;
  const FULL_CHUNK_OFFSCREEN_MAX_MUTATIONS = 6;
  const FULL_CHUNK_MAX_NOOPS = 40;
  const TIME_SLICE_MIN_JOBS = 5;

  function yieldToEventLoop() {
    if (typeof document !== 'undefined' && document.hidden === true && typeof MessageChannel === 'function') {
      return new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.close();
          channel.port2.close();
          resolve();
        };
        channel.port2.postMessage(null);
      });
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  function clearColdFastTimer() {
    coldFastToken++;
    if (coldFastTimer !== null) {
      clearTimeout(coldFastTimer);
      coldFastTimer = null;
    }
  }

  function markContainerDegraded(container, isDegraded) {
    if (!container) return;
    if (isDegraded && container.isConnected) degradedContainers.add(container);
    else degradedContainers.delete(container);
  }

  function syncPageDegradedState(scanDegraded = false) {
    degradedContainers.forEach((container) => {
      if (!container?.isConnected || container.querySelector?.(CONTAINER_SELECTOR)) {
        degradedContainers.delete(container);
      }
    });
    const anyDegraded = Boolean(scanDegraded) || degradedContainers.size > 0;
    UI.setFullDegraded?.(anyDegraded);
    return anyDegraded;
  }

  function clearQuietUpgradeTimer() {
    if (quietUpgradeTimer !== null) {
      clearTimeout(quietUpgradeTimer);
      quietUpgradeTimer = null;
    }
  }

  function scheduleQuietFullUpgrade() {
    if (quietUpgradeTimer !== null) return;
    const wait = Math.max(60, msUntilMathQuiet() + 60);
    quietUpgradeTimer = setTimeout(() => {
      quietUpgradeTimer = null;
      clearPendingSettleState();
      if (!isRawMode(getCurrentRuntimeMode())) return;
      if (!isMathQuiet()) {
        scheduleQuietFullUpgrade();
        return;
      }
      scan([document], false, { rawForce: true });
    }, wait);
  }

  function restoreFullBeforeFast(container) {
    if (
      container?.dataset?.fullGen ||
      container?.querySelector?.('.elm-math-full-doc, .elm-math-full-original, [data-full-code-original]')
    ) {
      try {
        FULL?.restoreContainerFull?.(container);
      } catch {
        // Best-effort teardown before fast fallback.
      }
    }
  }

  function restoreCleanOnly(container) {
    restoreFullBeforeFast(container);
    try {
      MATH_REPAIR.restoreContainerRescuedMath?.(container);
    } catch {
      // Best-effort restore.
    }
  }

  function fallbackContainer(container, affectedRoots = null, degradedFlag = undefined) {
    restoreFullBeforeFast(container);
    processContainer(container, affectedRoots);
    if (degradedFlag !== undefined) markContainerDegraded(container, degradedFlag);
  }

  function runFastBatch(jobs, opts = {}) {
    const {
      kind = 'fast',
      mode = 'auto',
      degraded = null,
      fetchMs = null,
      requireConnected = false,
      restoreFull = false,
      markDegraded = undefined,
      passAffectedRoots = true,
      recordEmptyPerf = true,
      syncAndRefresh = false,
      skipRepair = false,
      decisionEngine = null
    } = opts;
    const decisions = [];
    const start = nowMs();
    jobs.forEach(({ container, roots: affectedRoots }) => {
      if (requireConnected && !container.isConnected) return;
      if (restoreFull) restoreFullBeforeFast(container);
      if (skipRepair) {
        try {
          MATH_REPAIR.restoreContainerRescuedMath?.(container);
        } catch {
          // Best-effort restore.
        }
      } else {
        processContainer(container, passAffectedRoots ? affectedRoots : null);
      }
      if (markDegraded !== undefined) markContainerDegraded(container, markDegraded);
      if (decisionEngine) {
        decisions.push({
          preview: previewText(container),
          engine: decisionEngine,
          foreign: false,
          paired: null
        });
      }
    });
    const renderMs = roundMs(nowMs() - start);
    if (recordEmptyPerf || jobs.length > 0) {
      recordPerfTiming(kind, renderMs, fetchMs, { wallMs: renderMs, jobs: jobs.length });
    }
    recordScanReport({ kind, mode, jobs: jobs.length, degraded, renderMs, wallMs: renderMs, fetchMs, decisions });
    if (syncAndRefresh) {
      syncPageDegradedState(Boolean(degraded));
      UI.refreshOpenDevViews?.();
    }
  }

  function isContainerSettled(container, expectedRenderKey, scanMode = 'auto') {
    if (!container?.isConnected || dirtyContainers.has(container)) return false;
    return (
      (container.dataset?.fullGen === expectedRenderKey && Boolean(container.dataset?.fullEngine)) ||
      settledContainerKey.get(container) === `${expectedRenderKey}|${scanMode}`
    );
  }

  function orderJobsByViewport(jobs) {
    const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 900;
    const entries = new Array(jobs.length);
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      let dist = Number.POSITIVE_INFINITY;
      try {
        if (job.container?.isConnected) {
          const r = job.container.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) {
            dist = Number.POSITIVE_INFINITY;
          } else {
            dist = (r.bottom >= 0 && r.top <= vh)
              ? 0
              : Math.min(Math.abs(r.top - vh), Math.abs(r.bottom));
          }
        }
      } catch {
        dist = Number.POSITIVE_INFINITY;
      }
      entries[i] = { job, origIdx: i, dist };
    }
    entries.sort((a, b) => a.dist - b.dist || a.origIdx - b.origIdx);
    return entries;
  }

  function runViewportFastFallback(jobs) {
    const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 900;
    const ordered = orderJobsByViewport(jobs);
    const start = nowMs();
    let processed = 0;
    for (let i = 0; i < ordered.length; i++) {
      const { job, dist } = ordered[i];
      if (dist > vh) break;
      const { container, roots: affectedRoots } = job;
      if (!container?.isConnected) continue;
      if (container.dataset?.fullGen || container.querySelector?.('.elm-math-full-doc, .elm-math-full-original')) {
        continue;
      }
      processContainer(container, affectedRoots);
      processed++;
      if (processed >= COLD_FAST_MAX_JOBS || (processed >= 1 && nowMs() - start >= COLD_FAST_BUDGET_MS)) {
        break;
      }
    }
  }

  // Full/Raw mode: raw-anchored replacement wins wherever raw pairs;
  // in `auto` mode, containers without raw or during streaming/cold-fetch fall
  // back to Lite heuristics. In strict `raw` mode, Lite never runs.
  function scanFullJobs(jobs, options = {}, scanMode = 'auto') {
    const allowLiteFallback = scanMode === 'auto';
    for (const c of trackedContainers) {
      if (!CORE.isConnectedSafe(c)) trackedContainers.delete(c);
    }
    for (let i = 0; i < jobs.length; i++) {
      const c = jobs[i].container;
      if (c?.isConnected) trackedContainers.add(c);
    }
    if (jobs.length === 0) {
      // Prune disconnected containers without clearing active live ones:
      // unrelated UI ticks with 0 math jobs must not flicker the degraded dot.
      if (degradedContainers.size > 0) syncPageDegradedState(false);
      return;
    }
    if (!isMathQuiet()) {
      if (allowLiteFallback) {
        runFastBatch(jobs, { kind: 'streaming-fast', mode: scanMode, degraded: null, decisionEngine: 'fast' });
      }
      scheduleQuietFullUpgrade();
      return;
    }
    clearQuietUpgradeTimer();
    let warmKey = null;
    try {
      warmKey = RAW.getCacheKey() || null;
    } catch {
      warmKey = null;
    }
    const forceRaw = options.rawForce === true ||
      pendingChatSwitchForceRaw ||
      (options.rawForce === 'auto' && sawMathMutationWhileOff);
    const warmMacroRev = SETTINGS?.getMacroRevision?.() || 0;
    const expectedRenderKey = warmMacroRev > 0
      ? (warmKey ? `${warmKey}:m${warmMacroRev}` : `m${warmMacroRev}`)
      : warmKey;
    if (
      !forceRaw &&
      options.explicitRescan !== true &&
      pendingFullWork === 0 &&
      Boolean(warmKey) &&
      perfStats.scans > 0 &&
      lastScanReport?.kind === 'full' &&
      lastScanReport?.mode === scanMode &&
      jobs.every(({ container }) => isContainerSettled(container, expectedRenderKey, scanMode))
    ) {
      syncPageDegradedState(false);
      return;
    }
    const hasWarmCache = Boolean(warmKey);
    const onElmPage = typeof RAW.isElmPage === 'function' ? RAW.isElmPage() : false;
    if (allowLiteFallback && !hasWarmCache && !onElmPage) {
      jobs.forEach(({ container, roots: affectedRoots }) => {
        if (!container.isConnected) return;
        if (container.dataset?.fullGen || container.querySelector?.('.elm-math-full-doc, .elm-math-full-original')) {
          return;
        }
        processContainer(container, affectedRoots);
      });
    }
    if (forceRaw) {
      sawMathMutationWhileOff = false;
      pendingChatSwitchForceRaw = false;
    }
    const scanUrl = location.href;
    const scanEpoch = activeScanEpoch;
    const fetchStart = nowMs();
    let ensure;
    try {
      ensure = RAW.ensureRaw({ force: forceRaw });
    } catch {
      ensure = null;
    }
    if (!ensure || typeof ensure.then !== 'function') {
      runFastBatch(jobs, {
        kind: allowLiteFallback ? 'full-ensure-failed' : 'raw-ensure-failed',
        mode: scanMode,
        degraded: true,
        restoreFull: !allowLiteFallback,
        skipRepair: !allowLiteFallback,
        markDegraded: true,
        decisionEngine: allowLiteFallback ? 'fast' : 'raw-no-cache',
        syncAndRefresh: true
      });
      return;
    }
    clearColdFastTimer();
    if (allowLiteFallback && !hasWarmCache && onElmPage) {
      const token = ++coldFastToken;
      coldFastTimer = setTimeout(() => {
        coldFastTimer = null;
        if (token !== coldFastToken || activeScanEpoch !== scanEpoch || location.href !== scanUrl) return;
        if (getCurrentRuntimeMode() !== scanMode) return;
        runUnobserved(() => {
          runViewportFastFallback(jobs);
        });
      }, COLD_FAST_DELAY_MS);
    }
    pendingFullWork++;
    const finishFullWork = () => {
      pendingFullWork = Math.max(0, pendingFullWork - 1);
    };
    return ensure.then((cache) => {
      if (location.href !== scanUrl || activeScanEpoch !== scanEpoch) return;
      if (getCurrentRuntimeMode() !== scanMode) return;
      clearColdFastTimer();
      const fetchMs = roundMs(nowMs() - fetchStart);
      const work = fullChain.then(async () => {
        if (location.href !== scanUrl || activeScanEpoch !== scanEpoch) return;
        if (getCurrentRuntimeMode() !== scanMode) return;
        let state = null;
        let setupAborted = false;
        let renderMsAccum = 0;
        const wallStart = nowMs();

        runUnobserved(() => {
          const setupStart = nowMs();
          let activeKey = null;
          let inflightActive = false;
          try {
            activeKey = RAW.getCacheKey?.() || null;
            inflightActive = Boolean(RAW.hasInflight?.());
          } catch {
            activeKey = null;
            inflightActive = false;
          }
          if (!cache || !activeKey) {
            setupAborted = true;
            if (activeKey || inflightActive) {
              const liveContainers = jobs.map((job) => job.container).filter(CORE.isConnectedSafe);
              if (liveContainers.length > 0) {
                Promise.resolve().then(() => {
                  if (location.href !== scanUrl || activeScanEpoch !== scanEpoch) return;
                  if (getCurrentRuntimeMode() !== scanMode) return;
                  scan(liveContainers, false, { rawForce: false });
                });
              }
              return;
            }
            runFastBatch(jobs, {
              kind: allowLiteFallback ? 'full-no-cache' : 'raw-no-cache',
              mode: scanMode,
              degraded: true,
              fetchMs,
              requireConnected: true,
              restoreFull: true,
              skipRepair: !allowLiteFallback,
              markDegraded: true,
              decisionEngine: allowLiteFallback ? 'fast' : 'raw-no-cache',
              syncAndRefresh: true
            });
            return;
          }
          const key = activeKey;
          const macroRev = SETTINGS?.getMacroRevision?.() || 0;
          const renderKey = macroRev > 0 ? (key ? `${key}:m${macroRev}` : `m${macroRev}`) : key;
          let paired = null;
          try {
            const ordered = Array.from(new Set(jobs.map((job) => job.container)))
              .filter(CORE.isConnectedSafe);
            try {
              ordered.sort((a, b) => {
                if (a === b) return 0;
                const position = a.compareDocumentPosition(b);
                const FOLLOWING = (typeof Node !== 'undefined' && Node.DOCUMENT_POSITION_FOLLOWING) || 4;
                return (position & FOLLOWING) !== 0 ? -1 : 1;
              });
            } catch {
              // Keep collection order when position comparison is unavailable.
            }
            paired = typeof RAW.getRawForContainerBatch === 'function'
              ? RAW.getRawForContainerBatch(ordered, { skipSticky: dirtyContainers })
              : null;
          } catch {
            paired = null;
          }
          const rawFor = (container) => {
            if (paired && typeof paired.get === 'function') {
              try {
                const hit = paired.get(container);
                return hit && hit.raw ? hit.raw : null;
              } catch {
                return null;
              }
            }
            try {
              return RAW.getRawForContainer(container);
            } catch {
              return null;
            }
          };
          const orderEntries = jobs.length >= TIME_SLICE_MIN_JOBS
            ? orderJobsByViewport(jobs)
            : jobs.map((job, origIdx) => ({ job, origIdx, dist: 0 }));
          state = {
            renderKey,
            rawFor,
            orderEntries,
            decisions: new Array(jobs.length),
            degraded: false,
            anyWorkDone: false
          };
          renderMsAccum += nowMs() - setupStart;
        });

        if (setupAborted || !state) return;

        const settledTag = `${state.renderKey}|${scanMode}`;
        const isExplicitRescan = options.explicitRescan === true;
        const processJobEntry = ({ job, origIdx }) => {
          const { container } = job;
          if (!container.isConnected) {
            degradedContainers.delete(container);
            return false;
          }
          const entry = { preview: previewText(container), paired: false, foreign: false, engine: allowLiteFallback ? 'fast' : 'raw-skipped' };
          let entryDegraded = false;
          let mutatedDom = false;
          const raw = state.rawFor(container);
          const renderKey = state.renderKey;
          if (raw) {
            entry.paired = true;
            const isClean = !dirtyContainers.has(container);
            const fastDocStamped =
              isClean &&
              container.dataset?.fullGen === renderKey &&
              container.dataset?.fullEngine === 'doc' &&
              Boolean(container.querySelector?.(':scope > .elm-math-full-doc'));
            if (fastDocStamped) {
              settledContainerKey.delete(container);
              entry.engine = 'doc';
              markContainerDegraded(container, false);
              state.decisions[origIdx] = entry;
              return false;
            }
            const fastNoOpStamped =
              isClean &&
              container.dataset?.fullGen === renderKey &&
              container.dataset?.fullEngine === 'gaps-no-op';
            if (fastNoOpStamped) {
              settledContainerKey.delete(container);
              entry.engine = 'gaps-no-op';
              entry.gapResult = 'no-math';
              markContainerDegraded(container, false);
              state.decisions[origIdx] = entry;
              return false;
            }
            const foreignPolicy = typeof FULLDOC?.getDocForeignPolicy === 'function'
              ? FULLDOC.getDocForeignPolicy(container, raw)
              : (FULLDOC?.hasForeignContent?.(container) ? { mode: 'block', reason: 'foreign' } : { mode: 'none' });
            if (foreignPolicy.mode === 'block') {
              const alreadySettled =
                !isExplicitRescan &&
                isClean &&
                settledContainerKey.get(container) === settledTag &&
                !container.dataset?.fullGen;
              dirtyContainers.delete(container);
              if (settledContainerKey.get(container) !== settledTag) state.anyWorkDone = true;
              settledContainerKey.set(container, settledTag);
              entry.foreign = true;
              if (foreignPolicy.reason) entry.foreignReason = foreignPolicy.reason;
              if (allowLiteFallback) {
                entry.engine = 'fast-foreign';
                if (!alreadySettled) {
                  fallbackContainer(container, null, false);
                  mutatedDom = true;
                } else {
                  markContainerDegraded(container, false);
                }
              } else {
                entry.engine = 'raw-skipped-foreign';
                if (!alreadySettled) {
                  restoreCleanOnly(container);
                  mutatedDom = true;
                }
                markContainerDegraded(container, false);
              }
              state.decisions[origIdx] = entry;
              return mutatedDom;
            }
            const splitCache = { value: null };
            let done = false;
            if (FULLDOC) {
              try {
                const status = FULLDOC.renderContainerDoc(container, raw, renderKey, foreignPolicy, splitCache);
                done = status === 'rendered' || status === 'stamped';
                if (status === 'rendered') {
                  state.anyWorkDone = true;
                  mutatedDom = true;
                }
                if (done) {
                  dirtyContainers.delete(container);
                  settledContainerKey.delete(container);
                  entry.engine = 'doc';
                }
              } catch (error) {
                warn('full-doc rebuild failed, falling back to gaps:', error);
              }
            }
            if (!done && foreignPolicy.mode === 'trailing') {
              const alreadySettled =
                !isExplicitRescan &&
                isClean &&
                settledContainerKey.get(container) === settledTag &&
                !container.dataset?.fullGen;
              dirtyContainers.delete(container);
              if (settledContainerKey.get(container) !== settledTag) state.anyWorkDone = true;
              settledContainerKey.set(container, settledTag);
              entry.foreign = true;
              entry.foreignReason = 'search-results-trailing-fallback';
              if (allowLiteFallback) {
                entry.engine = 'fast-foreign';
                if (!alreadySettled) {
                  fallbackContainer(container, null, false);
                  mutatedDom = true;
                } else {
                  markContainerDegraded(container, false);
                }
              } else {
                entry.engine = 'raw-skipped-foreign';
                if (!alreadySettled) {
                  restoreCleanOnly(container);
                  mutatedDom = true;
                }
                markContainerDegraded(container, false);
              }
              done = true;
            }
            if (!done) {
              try {
                const status = FULL.processContainerFull(container, raw, renderKey, splitCache.value);
                entry.gapResult = status ?? null;
                if (status === 'rendered' || status === 'stamped') {
                  dirtyContainers.delete(container);
                  settledContainerKey.delete(container);
                  if (status === 'rendered') {
                    state.anyWorkDone = true;
                    mutatedDom = true;
                  }
                  entry.engine = status === 'stamped' && container.dataset.fullEngine
                    ? container.dataset.fullEngine
                    : 'gaps';
                } else if (status === 'rendered-partial') {
                  dirtyContainers.delete(container);
                  settledContainerKey.delete(container);
                  state.anyWorkDone = true;
                  mutatedDom = true;
                  if (allowLiteFallback) processContainer(container, null);
                  entry.engine = 'gaps-partial';
                } else if (status === 'no-math') {
                  dirtyContainers.delete(container);
                  settledContainerKey.delete(container);
                  entry.engine = 'gaps-no-op';
                } else {
                  dirtyContainers.delete(container);
                  settledContainerKey.delete(container);
                  state.anyWorkDone = true;
                  mutatedDom = true;
                  if (allowLiteFallback) {
                    fallbackContainer(container);
                    entry.engine = status === 'no-anchors' ? 'fast-no-anchors' : 'fast-gaps-noop';
                  } else {
                    restoreCleanOnly(container);
                    entry.engine = status === 'no-anchors' ? 'raw-no-anchors' : 'raw-gaps-noop';
                  }
                  entryDegraded = true;
                  state.degraded = true;
                }
              } catch (error) {
                warn('full-mode repair failed, falling back:', error);
                dirtyContainers.delete(container);
                settledContainerKey.delete(container);
                state.anyWorkDone = true;
                mutatedDom = true;
                if (allowLiteFallback) {
                  fallbackContainer(container);
                  entry.engine = 'fast-fallback';
                } else {
                  restoreCleanOnly(container);
                  entry.engine = 'raw-fallback-skipped';
                }
                entryDegraded = true;
                state.degraded = true;
              }
            }
          } else if (UI.isSystemNoticeContainer?.(container)) {
            const alreadySettled =
              !isExplicitRescan &&
              !dirtyContainers.has(container) &&
              settledContainerKey.get(container) === settledTag &&
              !container.dataset?.fullGen;
            dirtyContainers.delete(container);
            if (settledContainerKey.get(container) !== settledTag) state.anyWorkDone = true;
            settledContainerKey.set(container, settledTag);
            if (!alreadySettled) {
              if (allowLiteFallback) fallbackContainer(container, null, false);
              else {
                restoreCleanOnly(container);
                markContainerDegraded(container, false);
              }
              mutatedDom = true;
            } else {
              markContainerDegraded(container, false);
            }
            entry.engine = 'system-notice';
            entryDegraded = false;
          } else {
            dirtyContainers.delete(container);
            settledContainerKey.delete(container);
            state.anyWorkDone = true;
            mutatedDom = true;
            if (allowLiteFallback) {
              fallbackContainer(container);
            } else {
              restoreCleanOnly(container);
              entry.engine = 'raw-unpaired';
            }
            entryDegraded = true;
            state.degraded = true;
          }
          markContainerDegraded(container, entryDegraded);
          state.decisions[origIdx] = entry;
          return mutatedDom;
        };

        const sliceMode = jobs.length >= TIME_SLICE_MIN_JOBS;
        if (sliceMode && renderMsAccum >= 6) {
          await yieldToEventLoop();
          if (location.href !== scanUrl || activeScanEpoch !== scanEpoch) return;
          if (getCurrentRuntimeMode() !== scanMode) return;
        }
        let cursor = 0;
        while (cursor < state.orderEntries.length) {
          if (cursor > 0) {
            await yieldToEventLoop();
            if (location.href !== scanUrl || activeScanEpoch !== scanEpoch) return;
            if (getCurrentRuntimeMode() !== scanMode) return;
          }
          runUnobserved(() => {
            const chunkStart = nowMs();
            const isHidden = typeof document !== 'undefined' && document.hidden === true;
            let mutatedCount = 0;
            let totalCount = 0;
            let mutatedOnScreen = false;
            while (cursor < state.orderEntries.length) {
              const currentEntry = state.orderEntries[cursor];
              const mutated = processJobEntry(currentEntry);
              cursor++;
              totalCount++;
              if (mutated) {
                mutatedCount++;
                if (currentEntry.dist === 0) mutatedOnScreen = true;
              }
              if (!sliceMode) continue;
              const nextEntry = cursor < state.orderEntries.length ? state.orderEntries[cursor] : null;
              if (!isHidden && mutatedOnScreen && nextEntry && nextEntry.dist > 0) {
                break;
              }
              const onScreen = currentEntry.dist === 0;
              const budgetMs = isHidden
                ? FULL_CHUNK_HIDDEN_BUDGET_MS
                : (onScreen ? FULL_CHUNK_ONSCREEN_BUDGET_MS : FULL_CHUNK_OFFSCREEN_BUDGET_MS);
              const maxMutations = isHidden
                ? FULL_CHUNK_OFFSCREEN_MAX_MUTATIONS * 2
                : (onScreen ? FULL_CHUNK_ONSCREEN_MAX_MUTATIONS : FULL_CHUNK_OFFSCREEN_MAX_MUTATIONS);
              if (
                mutatedCount >= maxMutations ||
                totalCount >= FULL_CHUNK_MAX_NOOPS ||
                nowMs() - chunkStart >= budgetMs
              ) {
                break;
              }
            }
            renderMsAccum += nowMs() - chunkStart;
          });
        }

        if (location.href !== scanUrl || activeScanEpoch !== scanEpoch) return;
        if (getCurrentRuntimeMode() !== scanMode) return;
        runUnobserved(() => {
          const renderMs = roundMs(renderMsAccum);
          const wallMs = roundMs(Math.max(renderMsAccum, nowMs() - wallStart));
          const pageDegraded = syncPageDegradedState(state.degraded);
          const compactedDecisions = state.decisions.filter(Boolean);
          const shouldRecordAndRefresh =
            state.anyWorkDone ||
            options.explicitRescan === true ||
            perfStats.scans === 0 ||
            !lastScanReport ||
            lastScanReport.kind !== 'full' ||
            lastScanReport.mode !== scanMode ||
            lastFullDegraded !== pageDegraded ||
            lastScanReport.degraded !== pageDegraded;
          if (shouldRecordAndRefresh) {
            lastFullDegraded = pageDegraded;
            recordPerfTiming('full', renderMs, fetchMs, { wallMs, jobs: jobs.length });
            recordScanReport({
              kind: 'full',
              mode: scanMode,
              jobs: jobs.length,
              degraded: pageDegraded,
              renderMs,
              wallMs,
              fetchMs,
              decisions: compactedDecisions
            });
            UI.refreshOpenDevViews?.();
          }
        });
      });
      fullChain = work.catch(() => {});
      return work;
    }).catch((error) => {
      if (location.href !== scanUrl || activeScanEpoch !== scanEpoch) return;
      if (getCurrentRuntimeMode() !== scanMode) return;
      clearColdFastTimer();
      const fetchMs = roundMs(nowMs() - fetchStart);
      warn('raw fetch failed, falling back:', error);
      runUnobserved(() => {
        runFastBatch(jobs, {
          kind: allowLiteFallback ? 'full-fetch-failed' : 'raw-fetch-failed',
          mode: scanMode,
          degraded: true,
          fetchMs,
          requireConnected: true,
          restoreFull: true,
          skipRepair: !allowLiteFallback,
          markDegraded: true,
          passAffectedRoots: false,
          decisionEngine: allowLiteFallback ? 'fast' : 'raw-fetch-failed',
          syncAndRefresh: true
        });
      });
    }).finally(finishFullWork);
  }

  let debounceTimer = null;
  let settleTimer = null;
  const pendingScanRoots = new Set();
  const pendingSettleRoots = new Set();
  let pendingSettleFullDoc = false;
  let pendingUiRefresh = false;
  let pendingSettleScan = false;
  let pendingFullScan = false;
  let pendingSettleRawForce = false;
  let queuedSettleRawForce = false;
  let lastObservedUrl = location.href;
  // Sustained-growth signal (not single bursts): timestamps of math-content
  // text/child mutations in the recent window. A lone history restore or test
  // setup append must stay "quiet" (immediate toggle); only continuous token
  // growth counts as active streaming, latched until QUIET_MS after the last token.
  const MATH_ACTIVITY_WINDOW_MS = 2000;
  const MATH_ACTIVITY_THRESHOLD = 4;
  let mathMutationTimesByContainer = new WeakMap();
  let detachedMathMutationTimes = [];
  let streamingActive = false;
  let lastMathMutationAt = 0;

  function pruneMutationTimestampList(list, now) {
    while (list.length > 0 && now - list[0] > MATH_ACTIVITY_WINDOW_MS) {
      list.shift();
    }
  }

  function noteMathContentMutation(targetNode = null, knownContainer = undefined) {
    const now = Date.now();
    lastMathMutationAt = now;
    const container = knownContainer !== undefined
      ? knownContainer
      : (targetNode ? getRootElement(targetNode)?.closest?.(CONTAINER_SELECTOR) : null);
    let list;
    if (container) {
      list = mathMutationTimesByContainer.get(container);
      if (!list) {
        list = [];
        mathMutationTimesByContainer.set(container, list);
      }
    } else {
      list = detachedMathMutationTimes;
    }
    list.push(now);
    pruneMutationTimestampList(list, now);
    if (list.length >= MATH_ACTIVITY_THRESHOLD) {
      streamingActive = true;
    }
  }

  function isSelfMutationNode(node) {
    const element = getRootElement(node);
    return Boolean(element?.closest?.(SELF_MUTATION_SELECTOR));
  }

  function msUntilMathQuiet(now = Date.now()) {
    // Single bursts stay quiet: require sustained frequency to latch streaming,
    // then wait QUIET_MS after the latest math mutation before reporting quiet.
    if (!streamingActive) return 0;
    const remaining = QUIET_MS - (now - lastMathMutationAt);
    if (remaining <= 0) {
      streamingActive = false;
      return 0;
    }
    return remaining;
  }

  function isMathQuiet(now = Date.now()) {
    return msUntilMathQuiet(now) === 0;
  }

  function runWhenReady(isReady, pollMs, maxWaitMs, callback, isCancelled = null) {
    if (typeof isCancelled === 'function' && isCancelled()) return () => {};
    if (isReady()) {
      callback();
      return () => {};
    }
    let cancelled = false;
    let timer = null;
    const start = Date.now();
    const cancel = () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const poll = () => {
      timer = null;
      if (cancelled || (typeof isCancelled === 'function' && isCancelled())) return;
      if (isReady() || Date.now() - start >= maxWaitMs) {
        callback();
        return;
      }
      timer = setTimeout(poll, pollMs);
    };
    timer = setTimeout(poll, pollMs);
    return cancel;
  }

  // Runs callback once math content has been quiet for QUIET_MS (or after a
  // bounded wait so long streams cannot park work forever). Executes
  // synchronously when already quiet, preserving existing toggle timing.
  function runWhenMathQuiet(callback, isCancelled = null) {
    return runWhenReady(isMathQuiet, QUIET_POLL_MS, QUIET_MAX_WAIT_MS, callback, isCancelled);
  }

  // Settle-quiet: no pending debounce/settle scan work. Used by the toggle's
  // second-pass scroll verification so re-correction lands after our own
  // follow-up scans (180ms debounce + 700ms settle) instead of between them.
  const SETTLED_POLL_MS = 100;
  const SETTLED_MAX_WAIT_MS = 3000;

  function isScanSettled() {
    return debounceTimer === null && settleTimer === null && quietUpgradeTimer === null &&
      pendingScanRoots.size === 0 && !pendingSettleScan && !pendingFullScan &&
      pendingFullWork === 0;
  }

  function runWhenScanSettled(callback, isCancelled = null) {
    return runWhenReady(isScanSettled, SETTLED_POLL_MS, SETTLED_MAX_WAIT_MS, callback, isCancelled);
  }

  function affectsMathContainerBoundary(node) {
    const element = getRootElement(node);
    return Boolean(
      element?.matches?.(CONTAINER_SELECTOR) ||
      element?.querySelector?.(CONTAINER_SELECTOR)
    );
  }

  let unobservedDepth = 0;

  function observePage() {
    if (unobservedDepth === 0) observer.observe(document.body, OBSERVER_OPTIONS);
  }

  // Runs fn with the page observer disconnected so our own synchronous DOM
  // work — repairs AND restores (restores move original plain nodes, which no
  // node filter can distinguish from genuine edits) — is never observed: it
  // must neither schedule redundant re-scans nor feed the streaming quiet
  // gate. Genuine records queued before the call are still processed first.
  // Re-entrant via unobservedDepth.
  function runUnobserved(fn) {
    if (unobservedDepth === 0) drainObserverRecords(true);
    const outer = unobservedDepth === 0;
    if (outer) observer.disconnect();
    unobservedDepth++;
    try {
      return fn();
    } finally {
      unobservedDepth--;
      if (outer) observePage();
    }
  }

  const isIgnoredUiNode = (node) => Boolean(getRootElement(node)?.closest?.(IGNORED_UI_SELECTOR));
  const isIgnoredTargetNode = (node) => Boolean(getRootElement(node)?.closest?.(IGNORED_TARGET_SELECTOR));

  let uiRefreshTimer = null;

  function scheduleThrottledUiRefresh() {
    if (uiRefreshTimer !== null) return;
    uiRefreshTimer = setTimeout(() => {
      uiRefreshTimer = null;
      if (debounceTimer !== null) {
        pendingUiRefresh = true;
        return;
      }
      runUnobserved(() => {
        UI.ensurePromptLauncher();
      });
    }, UI_REFRESH_THROTTLE_MS);
  }

  function markDirtyContainer(node, knownContainer = undefined) {
    const container = knownContainer !== undefined
      ? knownContainer
      : getRootElement(node)?.closest?.(CONTAINER_SELECTOR);
    if (container) {
      dirtyContainers.add(container);
      settledContainerKey.delete(container);
    }
  }

  function handleMutation(mutation) {
    const targetEl = getRootElement(mutation.target);
    if (isIgnoredTargetNode(targetEl)) return false;

    const recordWhileNonRaw = !isRawMode(getCurrentRuntimeMode());
    const targetContainer = targetEl?.closest?.(CONTAINER_SELECTOR) || null;
    // Streaming growth signal: text/child growth inside math content, excluding
    // our own repair DOM so scans do not self-trigger the quiet gate.
    // Attribute mutations (top-bar re-renders, hidden toggles) are excluded.
    // Both added AND removed nodes are checked: toggle-off dismantles our own
    // rescued spans (removals with empty addedNodes), which must not count as
    // page growth either, or one toggle would defer the next toggle's work.
    if (mutation.type === 'childList') {
      const addedNodes = mutation.addedNodes;
      const removedNodes = mutation.removedNodes;
      if (targetContainer) {
        let anyNonIgnoredAdded = false;
        let hasNonSelfMath = false;
        pendingScanRoots.add(mutation.target);
        for (let i = 0; i < addedNodes.length; i++) {
          const node = addedNodes[i];
          if (!isIgnoredUiNode(node)) {
            anyNonIgnoredAdded = true;
            pendingScanRoots.add(node);
            if (!isSelfMutationNode(node)) hasNonSelfMath = true;
          }
        }
        let anyNonIgnoredRemoved = false;
        for (let i = 0; i < removedNodes.length; i++) {
          const node = removedNodes[i];
          if (!isIgnoredUiNode(node)) {
            anyNonIgnoredRemoved = true;
            if (!hasNonSelfMath && !isSelfMutationNode(node)) {
              hasNonSelfMath = true;
              break;
            }
          }
        }
        if ((addedNodes.length > 0 || removedNodes.length > 0) && !anyNonIgnoredAdded && !anyNonIgnoredRemoved) {
          return false;
        }
        if (hasNonSelfMath && !isSelfMutationNode(targetEl)) {
          dirtyContainers.add(targetContainer);
          settledContainerKey.delete(targetContainer);
          noteMathContentMutation(targetEl, targetContainer);
          pendingSettleRawForce = true;
          if (recordWhileNonRaw) sawMathMutationWhileOff = true;
        }
        return true;
      }

      let anyNonIgnored = false;
      for (let i = 0; i < addedNodes.length; i++) {
        const node = addedNodes[i];
        if (isIgnoredUiNode(node)) continue;
        anyNonIgnored = true;
        const nodeEl = getRootElement(node);
        if (!isSelfMutationNode(nodeEl) && (nodeEl?.closest?.(CONTAINER_SELECTOR) || affectsMathContainerBoundary(nodeEl))) {
          pendingScanRoots.add(node);
          pendingSettleRawForce = true;
          if (recordWhileNonRaw) sawMathMutationWhileOff = true;
        }
      }
      let anyNonIgnoredRemoved = false;
      for (let i = 0; i < removedNodes.length; i++) {
        const node = removedNodes[i];
        if (isIgnoredUiNode(node)) continue;
        anyNonIgnoredRemoved = true;
        const nodeEl = getRootElement(node);
        if (!isSelfMutationNode(nodeEl) && (nodeEl?.closest?.(CONTAINER_SELECTOR) || affectsMathContainerBoundary(nodeEl))) {
          sawRemovedMathContainer = true;
          if (recordWhileNonRaw) sawMathMutationWhileOff = true;
          break;
        }
      }
      if ((addedNodes.length > 0 || removedNodes.length > 0) && !anyNonIgnored && !anyNonIgnoredRemoved) {
        return false;
      }
      pendingUiRefresh = true;
      return true;
    }

    if (mutation.type === 'characterData') {
      if (targetContainer) {
        pendingScanRoots.add(mutation.target);
        if (!isSelfMutationNode(targetEl)) {
          dirtyContainers.add(targetContainer);
          settledContainerKey.delete(targetContainer);
          noteMathContentMutation(targetEl, targetContainer);
          pendingSettleRawForce = true;
          if (recordWhileNonRaw) sawMathMutationWhileOff = true;
        }
        return true;
      }
      if (targetEl?.closest?.(COMPOSER_SELECTOR)) {
        return false;
      }
      scheduleThrottledUiRefresh();
      return false;
    }

    if (mutation.type === 'attributes') {
      if (mutation.attributeName === 'hidden' || mutation.attributeName === 'aria-hidden') {
        if (targetEl?.hidden === true || targetEl?.getAttribute?.('aria-hidden') === 'true') {
          return false;
        }
        if (targetContainer || affectsMathContainerBoundary(targetEl)) {
          if (targetContainer) {
            dirtyContainers.add(targetContainer);
            settledContainerKey.delete(targetContainer);
          }
          if (targetEl?.matches?.(CONTAINER_SELECTOR)) {
            dirtyContainers.add(targetEl);
            settledContainerKey.delete(targetEl);
          }
          targetEl?.querySelectorAll?.(CONTAINER_SELECTOR)?.forEach((c) => {
            dirtyContainers.add(c);
            settledContainerKey.delete(c);
          });
          pendingScanRoots.add(mutation.target);
          pendingFullScan = true;
          pendingSettleScan = true;
          pendingSettleRawForce = true;
          if (recordWhileNonRaw) sawMathMutationWhileOff = true;
          return true;
        }
      } else if (targetContainer) {
        pendingScanRoots.add(mutation.target);
        pendingSettleScan = true;
        return true;
      }
      scheduleThrottledUiRefresh();
      return false;
    }

    return true;
  }

  function resetChatSessionState(options = {}) {
    const { clearRaw = true, clearReport = false, refreshUi = false } = options;
    activeScanEpoch++;
    clearColdFastTimer();
    clearQuietUpgradeTimer();
    if (uiRefreshTimer !== null) {
      clearTimeout(uiRefreshTimer);
      uiRefreshTimer = null;
    }
    sawMathMutationWhileOff = false;
    sawRemovedMathContainer = false;
    pendingChatSwitchForceRaw = false;
    mathMutationTimesByContainer = new WeakMap();
    detachedMathMutationTimes = [];
    streamingActive = false;
    lastMathMutationAt = 0;
    degradedContainers.clear();
    trackedContainers.clear();
    dirtyContainers = new WeakSet();
    settledContainerKey = new WeakMap();
    lastFullDegraded = null;
    if (clearReport) lastScanReport = null;
    if (clearRaw) {
      try {
        RAW?.clearCache?.();
      } catch {
        // Cache clear is best-effort.
      }
    }
    if (refreshUi || clearReport) {
      try {
        UI.setFullDegraded?.(false);
        UI.refreshOpenDevViews?.();
      } catch {
        // UI refresh is best-effort.
      }
    }
  }

  function detectSpaChatSwitch() {
    if (!sawRemovedMathContainer) return false;
    sawRemovedMathContainer = false;
    if (trackedContainers.size === 0) return false;
    let remainingTracked = 0;
    for (const container of trackedContainers) {
      if (CORE.isConnectedSafe(container)) remainingTracked++;
      else trackedContainers.delete(container);
    }
    if (remainingTracked > 0) return false;
    const liveContainersCount = document.querySelectorAll(CONTAINER_SELECTOR).length;
    resetPerfStats(location.href);
    resetChatSessionState({ clearRaw: true, clearReport: liveContainersCount === 0, refreshUi: true });
    if (liveContainersCount > 0) {
      pendingChatSwitchForceRaw = true;
      pendingFullScan = true;
      pendingSettleScan = true;
      pendingSettleRawForce = true;
    } else {
      pendingScanRoots.clear();
      clearPendingSettleState();
      pendingFullScan = false;
      pendingSettleScan = false;
      pendingSettleRawForce = false;
    }
    return true;
  }

  function handleUrlChangeIfNeeded() {
    if (location.href === lastObservedUrl) return false;
    lastObservedUrl = location.href;
    resetPerfStats(lastObservedUrl);
    resetChatSessionState({ clearRaw: true, clearReport: false, refreshUi: true });
    pendingSettleRoots.clear();
    pendingSettleFullDoc = false;
    pendingFullScan = true;
    pendingSettleScan = true;
    pendingSettleRawForce = true;
    queuedSettleRawForce = false;
    pendingUiRefresh = true;
    return true;
  }

  function clearSettleTimer() {
    clearTimeout(settleTimer);
    settleTimer = null;
  }

  function processMutationRecords(records) {
    const urlChanged = handleUrlChangeIfNeeded();
    let anyAccepted = false;
    records.forEach((record) => {
      if (handleMutation(record)) anyAccepted = true;
    });
    return urlChanged || anyAccepted;
  }

  function drainObserverRecords(scheduleIfAny) {
    const records = observer.takeRecords();
    if (records.length === 0) return false;
    const changed = processMutationRecords(records);
    if (scheduleIfAny && changed) {
      clearSettleTimer();
      scheduleDebouncedScan();
    }
    return changed;
  }

  function canSkipForceSettleFetch(settleTargets) {
    const mode = getCurrentRuntimeMode();
    if (!isRawMode(mode) || !RAW || !isMathQuiet() || pendingChatSwitchForceRaw || degradedContainers.size > 0) return false;
    let warmKey = null;
    try {
      warmKey = RAW.getCacheKey?.() || null;
    } catch {
      warmKey = null;
    }
    if (!warmKey) return false;
    const lastFetchAt = RAW.getLastFetchAt?.() || 0;
    if (!lastFetchAt || lastFetchAt < lastMathMutationAt) return false;
    const macroRev = SETTINGS?.getMacroRevision?.() || 0;
    const expectedRenderKey = macroRev > 0 ? `${warmKey}:m${macroRev}` : warmKey;
    const targetJobs = collectScanJobs(settleTargets);
    if (targetJobs.length === 0) return false;
    return targetJobs.every(({ container }) => isContainerSettled(container, expectedRenderKey, mode));
  }

  function scheduleDebouncedScan() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      drainObserverRecords(false);
      if (detectSpaChatSwitch()) {
        // Ensure SPA container swaps rescan the whole document cleanly.
        pendingFullScan = true;
      }
      const modeBeforeScan = getCurrentRuntimeMode();
      const roots = pendingFullScan ? [document] : Array.from(pendingScanRoots);
      let precomputedJobs = null;
      if (modeBeforeScan !== 'off') {
        const shouldSettle = pendingSettleScan || !pendingFullScan;
        if (shouldSettle || (!isRawMode(modeBeforeScan) || isMathQuiet())) {
          precomputedJobs = collectScanJobs(roots);
        }
        if (shouldSettle) {
          if (roots.includes(document)) {
            pendingSettleFullDoc = true;
          } else {
            (precomputedJobs || []).forEach(({ container }) => {
              if (container?.isConnected) pendingSettleRoots.add(container);
            });
          }
        }
      } else {
        clearPendingSettleState();
      }
      pendingScanRoots.clear();
      const refreshUi =
        pendingUiRefresh ||
        !document.getElementById(UI.promptButtonId) ||
        !document.getElementById(UI.fixerToggleId);
      const settleRawForce = pendingSettleRawForce;
      pendingUiRefresh = false;
      pendingFullScan = false;
      pendingSettleScan = false;
      pendingSettleRawForce = false;
      if (settleRawForce && (pendingSettleFullDoc || pendingSettleRoots.size > 0)) {
        queuedSettleRawForce = true;
      }
      scan(roots, refreshUi, precomputedJobs ? { precomputedJobs } : {});

      const modeAfterScan = getCurrentRuntimeMode();
      if ((isRawMode(modeAfterScan) && !isMathQuiet() && quietUpgradeTimer !== null) || modeAfterScan === 'off') {
        clearPendingSettleState();
      } else if (pendingSettleFullDoc || pendingSettleRoots.size > 0) {
        clearSettleTimer();
        settleTimer = setTimeout(() => {
          settleTimer = null;
          if (drainObserverRecords(true)) return;
          const settleTargets = pendingSettleFullDoc
            ? [document]
            : Array.from(pendingSettleRoots).filter((container) => container?.isConnected);
          const forceRaw = queuedSettleRawForce && !canSkipForceSettleFetch(settleTargets);
          pendingSettleRoots.clear();
          pendingSettleFullDoc = false;
          queuedSettleRawForce = false;
          if (settleTargets.length === 0) return;
          // Settle pass refreshes the raw cache only when math content or
          // container visibility changed so just-settled replies upgrade.
          scan(settleTargets, false, { rawForce: forceRaw });
        }, SETTLE_SCAN_DELAY_MS);
      }
    }, SCAN_DELAY_MS);
  }

  const observer = new MutationObserver((mutations) => {
    if (!processMutationRecords(mutations)) return;

    clearSettleTimer();
    scheduleDebouncedScan();
  });

  function reapplyForSettingsChange(options = {}) {
    runUnobserved(() => {
      UI.ensurePromptLauncher();
      if (options.rerenderMath && (typeof UI.isFixerEnabled !== 'function' || UI.isFixerEnabled())) {
        restoreEverything();
      }
    });
    if (options.rerenderMath && (typeof UI.isFixerEnabled !== 'function' || UI.isFixerEnabled())) {
      return scan([document], false, { explicitRescan: true, rawForce: 'auto' });
    }
  }

  globalThis.ELMMathFixerRuntime = { scan, isMathQuiet, runWhenMathQuiet, isScanSettled, runWhenScanSettled, runUnobserved, getScanReport, getPerfStats, reapplyForSettingsChange, noteOffRestore, teardownForModeSwitch };
  log('runtime module loaded');
  scan();
  observePage();
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('popstate', () => {
      if (handleUrlChangeIfNeeded()) {
        clearSettleTimer();
        scheduleDebouncedScan();
      }
    });
  }

  // The Fixer UI is normally created by the first mutation-driven scan, but a
  // quiet SPA bootstrap (network wait, framework init) can delay that by
  // seconds. Poll briefly until both toolbar controls exist so the switch
  // appears as soon as ELM renders its composer/container. Each poll is the
  // same idempotent scan(); it stops early once the controls exist.
  let startupPollCount = 0;
  const startupPollTimer = setInterval(() => {
    const ready =
      document.getElementById(UI.promptButtonId) &&
      document.getElementById(UI.fixerToggleId);
    if (ready || startupPollCount >= 40) {
      clearInterval(startupPollTimer);
      return;
    }
    startupPollCount++;
    runUnobserved(() => {
      UI.ensurePromptLauncher();
    });
  }, 300);
})();
