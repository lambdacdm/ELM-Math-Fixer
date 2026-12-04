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
    const containerList = allContainers.filter(
      (container) => !parentContainers.has(container) && !container.querySelector?.(CONTAINER_SELECTOR)
    );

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

  function restoreEverything() {
    degradedContainers.clear();
    dirtyContainers = new WeakSet();
    lastFullDegraded = null;
    try {
      FULL?.restoreAllFull?.();
    } catch {
      // Full teardown is best-effort; the fast restore below still runs.
    }
    restoreAllRescuedMath();
  }

  function clearPendingSettleState() {
    clearSettleTimer();
    pendingSettleRoots.clear();
    pendingSettleFullDoc = false;
    queuedSettleRawForce = false;
  }

  function scan(roots = [document], refreshUi = true, options = {}) {
    return runUnobserved(() => {
      const urlChanged = handleUrlChangeIfNeeded();
      const effectiveRoots = urlChanged ? [document] : roots;
      if (refreshUi || urlChanged) UI.ensurePromptLauncher();
      const mode = typeof UI.getFixerMode === 'function' ? UI.getFixerMode() : (UI.isFixerEnabled() ? 'fast' : 'off');
      if (mode === 'off') {
        clearQuietUpgradeTimer();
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

      const jobs = collectScanJobs(effectiveRoots);
      log('matched scan jobs:', jobs.length);
      if (mode === 'full' && FULL && RAW) {
        return scanFullJobs(jobs, options);
      }
      runFastBatch(jobs, { mode, kind: 'fast', degraded: mode === 'full', recordEmptyPerf: false });
      if (mode === 'full') {
        jobs.forEach(({ container }) => markContainerDegraded(container, true));
        syncPageDegradedState(true);
      }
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
      lastFetchMs: null,
      lastKind: null
    };
  }

  let perfStats = createPerfStats(location.href);

  function resetPerfStats(url = location.href) {
    perfStats = createPerfStats(url);
  }

  function recordPerfTiming(kind, renderMs, fetchMs = null) {
    try {
      if (perfStats.url !== location.href) resetPerfStats(location.href);
      if (typeof renderMs === 'number' && Number.isFinite(renderMs)) {
        perfStats.scans += 1;
        perfStats.totalRenderMs = roundMs(perfStats.totalRenderMs + renderMs) ?? perfStats.totalRenderMs;
        perfStats.maxRenderMs = Math.max(perfStats.maxRenderMs, renderMs);
        perfStats.lastRenderMs = renderMs;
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
    recordScanReport({
      kind: 'off-restore',
      mode: 'off',
      jobs: 0,
      degraded: false,
      renderMs: roundMs(renderMs),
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
  let sawMathMutationWhileOff = false;
  const degradedContainers = new Set();
  let dirtyContainers = new WeakSet();
  let lastFullDegraded = null;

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
      const enabled = typeof UI.isFixerEnabled === 'function' ? UI.isFixerEnabled() : true;
      if (!enabled) return;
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

  function fallbackContainer(container, affectedRoots = null, degradedFlag = undefined) {
    restoreFullBeforeFast(container);
    processContainer(container, affectedRoots);
    if (degradedFlag !== undefined) markContainerDegraded(container, degradedFlag);
  }

  function runFastBatch(jobs, opts = {}) {
    const {
      kind = 'fast',
      mode = 'full',
      degraded = null,
      fetchMs = null,
      requireConnected = false,
      restoreFull = false,
      markDegraded = undefined,
      passAffectedRoots = true,
      recordEmptyPerf = true,
      syncAndRefresh = false
    } = opts;
    const start = nowMs();
    jobs.forEach(({ container, roots: affectedRoots }) => {
      if (requireConnected && !container.isConnected) return;
      if (restoreFull) restoreFullBeforeFast(container);
      processContainer(container, passAffectedRoots ? affectedRoots : null);
      if (markDegraded !== undefined) markContainerDegraded(container, markDegraded);
    });
    const renderMs = roundMs(nowMs() - start);
    if (recordEmptyPerf || jobs.length > 0) recordPerfTiming(kind, renderMs, fetchMs);
    recordScanReport({ kind, mode, jobs: jobs.length, degraded, renderMs, fetchMs, decisions: [] });
    if (syncAndRefresh) {
      syncPageDegradedState(Boolean(degraded));
      UI.refreshOpenDevViews?.();
    }
  }

  // Full mode: raw-anchored replacement wins wherever the raw reply pairs;
  // containers without raw fall back to the fast heuristic pipeline. While
  // streaming or cold-caching, run Fast immediately for zero wait and upgrade
  // to Full once raw text arrives and the page is quiet.
  function scanFullJobs(jobs, options = {}) {
    if (jobs.length === 0) {
      // Prune disconnected containers without clearing active live ones:
      // unrelated UI ticks with 0 math jobs must not flicker the degraded dot.
      if (degradedContainers.size > 0) syncPageDegradedState(false);
      return;
    }
    if (!isMathQuiet()) {
      runFastBatch(jobs, { kind: 'streaming-fast', mode: 'full', degraded: null });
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
    const forceRaw = options.rawForce === true || (options.rawForce === 'auto' && sawMathMutationWhileOff);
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
      jobs.every(({ container }) =>
        container?.isConnected &&
        container.dataset?.fullGen === expectedRenderKey &&
        Boolean(container.dataset?.fullEngine) &&
        !dirtyContainers.has(container)
      )
    ) {
      syncPageDegradedState(false);
      return;
    }
    const hasWarmCache = Boolean(warmKey);
    if (!hasWarmCache) {
      jobs.forEach(({ container, roots: affectedRoots }) => {
        if (!container.isConnected) return;
        if (container.dataset?.fullGen || container.querySelector?.('.elm-math-full-doc, .elm-math-full-original')) {
          return;
        }
        processContainer(container, affectedRoots);
      });
    }
    if (forceRaw) sawMathMutationWhileOff = false;
    const scanUrl = location.href;
    const fetchStart = nowMs();
    let ensure;
    try {
      ensure = RAW.ensureRaw({ force: forceRaw });
    } catch {
      ensure = null;
    }
    if (!ensure || typeof ensure.then !== 'function') {
      runFastBatch(jobs, { kind: 'full-ensure-failed', mode: 'full', degraded: true, markDegraded: true });
      syncPageDegradedState(true);
      return;
    }
    pendingFullWork++;
    const finishFullWork = () => {
      pendingFullWork = Math.max(0, pendingFullWork - 1);
    };
    return ensure.then((cache) => {
      const fetchMs = roundMs(nowMs() - fetchStart);
      const work = fullChain.then(() => {
        runUnobserved(() => {
          if (location.href !== scanUrl) return;
          if (typeof UI.getFixerMode === 'function' && UI.getFixerMode() !== 'full') return;
          const renderStart = nowMs();
        if (!cache) {
          let activeKey = null;
          let inflightActive = false;
          try {
            activeKey = RAW.getCacheKey?.() || null;
            inflightActive = Boolean(RAW.hasInflight?.());
          } catch {
            activeKey = null;
            inflightActive = false;
          }
          if (activeKey || inflightActive) {
            const liveContainers = jobs.map((job) => job.container).filter(CORE.isConnectedSafe);
            if (liveContainers.length > 0) {
              Promise.resolve().then(() => {
                if (location.href !== scanUrl) return;
                if (typeof UI.getFixerMode === 'function' && UI.getFixerMode() !== 'full') return;
                scan(liveContainers, false, { rawForce: false });
              });
            }
            return;
          }
          runFastBatch(jobs, {
            kind: 'full-no-cache',
            mode: 'full',
            degraded: true,
            fetchMs,
            requireConnected: true,
            restoreFull: true,
            markDegraded: true,
            syncAndRefresh: true
          });
          return;
        }
        let key = null;
        try {
          key = RAW.getCacheKey();
        } catch {
          key = null;
        }
        const macroRev = SETTINGS?.getMacroRevision?.() || 0;
        const renderKey = macroRev > 0 ? (key ? `${key}:m${macroRev}` : `m${macroRev}`) : key;
        let degraded = false;
        const decisions = [];
        // Order-backed batch pairing first (DOM order strengthens weak
        // matches); per-container legacy lookup only where batch is silent.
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
            ? RAW.getRawForContainerBatch(ordered)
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
        let anyWorkDone = false;
        jobs.forEach(({ container }) => {
          if (!container.isConnected) {
            degradedContainers.delete(container);
            return;
          }
          const entry = { preview: previewText(container), paired: false, foreign: false, engine: 'fast' };
          let entryDegraded = false;
          const raw = rawFor(container);
          if (raw) {
            entry.paired = true;
            // Doc rebuild first (one big vanilla-tag block reusing ELM's own
            // stylesheet); gap patching stays as the fallback for ambiguous
            // containers, then fast heuristics as the last resort.
            // Containers carrying blocking ELM-injected chrome skip full surgery
            // entirely: only fast (which never hides foreign nodes) runs.
            const foreignPolicy = typeof FULLDOC?.getDocForeignPolicy === 'function'
              ? FULLDOC.getDocForeignPolicy(container, raw)
              : (FULLDOC?.hasForeignContent?.(container) ? { mode: 'block', reason: 'foreign' } : { mode: 'none' });
            if (foreignPolicy.mode === 'block') {
              entry.foreign = true;
              if (foreignPolicy.reason) entry.foreignReason = foreignPolicy.reason;
              entry.engine = 'fast-foreign';
              anyWorkDone = true;
              fallbackContainer(container, null, false);
              decisions.push(entry);
              return;
            }
            let done = false;
            if (FULLDOC) {
              try {
                const status = FULLDOC.renderContainerDoc(container, raw, renderKey);
                done = status === 'rendered' || status === 'stamped';
                if (status === 'rendered') anyWorkDone = true;
                if (done) {
                  dirtyContainers.delete(container);
                  entry.engine = 'doc';
                }
              } catch (error) {
                warn('full-doc rebuild failed, falling back to gaps:', error);
              }
            }
            if (!done) {
              try {
                const status = FULL.processContainerFull(container, raw, renderKey);
                entry.gapResult = status ?? null;
                if (status === 'rendered' || status === 'stamped') {
                  dirtyContainers.delete(container);
                  if (status === 'rendered') anyWorkDone = true;
                  entry.engine = status === 'stamped' && container.dataset.fullEngine
                    ? container.dataset.fullEngine
                    : 'gaps';
                } else if (status === 'rendered-partial') {
                  dirtyContainers.delete(container);
                  anyWorkDone = true;
                  processContainer(container, null);
                  entry.engine = 'gaps-partial';
                } else if (status === 'no-math') {
                  dirtyContainers.delete(container);
                  entry.engine = 'gaps-no-op';
                } else {
                  dirtyContainers.delete(container);
                  anyWorkDone = true;
                  fallbackContainer(container);
                  entry.engine = status === 'no-anchors' ? 'fast-no-anchors' : 'fast-gaps-noop';
                  entryDegraded = true;
                  degraded = true;
                }
              } catch (error) {
                warn('full-mode repair failed, falling back to fast:', error);
                dirtyContainers.delete(container);
                anyWorkDone = true;
                fallbackContainer(container);
                entry.engine = 'fast-fallback';
                entryDegraded = true;
                degraded = true;
              }
            }
          } else {
            dirtyContainers.delete(container);
            anyWorkDone = true;
            fallbackContainer(container);
            entryDegraded = true;
            degraded = true;
          }
          markContainerDegraded(container, entryDegraded);
          decisions.push(entry);
        });
        const renderMs = roundMs(nowMs() - renderStart);
        const pageDegraded = syncPageDegradedState(degraded);
        const shouldRecordAndRefresh =
          anyWorkDone ||
          options.explicitRescan === true ||
          perfStats.scans === 0 ||
          !lastScanReport ||
          lastScanReport.kind !== 'full' ||
          lastFullDegraded !== pageDegraded ||
          lastScanReport.degraded !== pageDegraded;
        if (shouldRecordAndRefresh) {
          lastFullDegraded = pageDegraded;
          recordPerfTiming('full', renderMs, fetchMs);
          recordScanReport({ kind: 'full', mode: 'full', jobs: jobs.length, degraded: pageDegraded, renderMs, fetchMs, decisions });
          UI.refreshOpenDevViews?.();
        }
        });
      });
      fullChain = work.catch(() => {});
      return work;
    }).catch((error) => {
      if (location.href !== scanUrl) return;
      if (typeof UI.getFixerMode === 'function' && UI.getFixerMode() !== 'full') return;
      const fetchMs = roundMs(nowMs() - fetchStart);
      warn('raw fetch failed, falling back to fast:', error);
      runUnobserved(() => {
        runFastBatch(jobs, {
          kind: 'full-fetch-failed',
          mode: 'full',
          degraded: true,
          fetchMs,
          requireConnected: true,
          restoreFull: true,
          markDegraded: true,
          passAffectedRoots: false,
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
  let mathMutationTimes = [];
  let streamingActive = false;
  let lastMathMutationAt = 0;

  function pruneMathMutationTimes(now) {
    while (mathMutationTimes.length > 0 && now - mathMutationTimes[0] > MATH_ACTIVITY_WINDOW_MS) {
      mathMutationTimes.shift();
    }
  }

  function noteMathContentMutation() {
    const now = Date.now();
    lastMathMutationAt = now;
    mathMutationTimes.push(now);
    pruneMathMutationTimes(now);
    if (mathMutationTimes.length >= MATH_ACTIVITY_THRESHOLD) {
      streamingActive = true;
    }
  }

  function isSelfMutationNode(node) {
    const element = getRootElement(node);
    return Boolean(element?.closest?.(SELF_MUTATION_SELECTOR));
  }

  function msUntilMathQuiet(now = Date.now()) {
    pruneMathMutationTimes(now);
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

  function runWhenReady(isReady, pollMs, maxWaitMs, callback) {
    if (isReady()) {
      callback();
      return;
    }
    const start = Date.now();
    const poll = () => {
      if (isReady() || Date.now() - start >= maxWaitMs) {
        callback();
        return;
      }
      setTimeout(poll, pollMs);
    };
    setTimeout(poll, pollMs);
  }

  // Runs callback once math content has been quiet for QUIET_MS (or after a
  // bounded wait so long streams cannot park work forever). Executes
  // synchronously when already quiet, preserving existing toggle timing.
  function runWhenMathQuiet(callback) {
    return runWhenReady(isMathQuiet, QUIET_POLL_MS, QUIET_MAX_WAIT_MS, callback);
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

  function runWhenScanSettled(callback) {
    return runWhenReady(isScanSettled, SETTLED_POLL_MS, SETTLED_MAX_WAIT_MS, callback);
  }

  function isInsideMathContent(node) {
    const element = getRootElement(node);
    return Boolean(element?.closest?.(CONTAINER_SELECTOR));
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

  function markDirtyContainer(node) {
    const container = getRootElement(node)?.closest?.(CONTAINER_SELECTOR);
    if (container) dirtyContainers.add(container);
  }

  function allNodeListIgnored(list) {
    for (let i = 0; i < list.length; i++) {
      if (!isIgnoredUiNode(list[i])) return false;
    }
    return true;
  }

  function someNodeListNonSelfMath(list) {
    for (let i = 0; i < list.length; i++) {
      const node = list[i];
      if (!isSelfMutationNode(node) && !isIgnoredUiNode(node)) return true;
    }
    return false;
  }

  function handleMutation(mutation) {
    if (isIgnoredTargetNode(mutation.target)) return false;
    if (
      mutation.type === 'childList' &&
      (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0) &&
      allNodeListIgnored(mutation.addedNodes) &&
      allNodeListIgnored(mutation.removedNodes)
    ) {
      return false;
    }

    const fixerOff = typeof UI.isFixerEnabled === 'function' && !UI.isFixerEnabled();
    // Streaming growth signal: text/child growth inside math content, excluding
    // our own repair DOM so scans do not self-trigger the quiet gate.
    // Attribute mutations (top-bar re-renders, hidden toggles) are excluded.
    // Both added AND removed nodes are checked: toggle-off dismantles our own
    // rescued spans (removals with empty addedNodes), which must not count as
    // page growth either, or one toggle would defer the next toggle's work.
    if (mutation.type === 'childList') {
      if (isInsideMathContent(mutation.target)) {
        pendingScanRoots.add(mutation.target);
        for (let i = 0; i < mutation.addedNodes.length; i++) {
          const node = mutation.addedNodes[i];
          if (!isIgnoredUiNode(node)) pendingScanRoots.add(node);
        }
        if (
          !isSelfMutationNode(mutation.target) &&
          (someNodeListNonSelfMath(mutation.addedNodes) || someNodeListNonSelfMath(mutation.removedNodes))
        ) {
          markDirtyContainer(mutation.target);
          noteMathContentMutation();
          pendingSettleRawForce = true;
          if (fixerOff) sawMathMutationWhileOff = true;
        }
      } else {
        for (let i = 0; i < mutation.addedNodes.length; i++) {
          const node = mutation.addedNodes[i];
          if (!isIgnoredUiNode(node) && !isSelfMutationNode(node) &&
            (isInsideMathContent(node) || affectsMathContainerBoundary(node))) {
            pendingScanRoots.add(node);
            pendingSettleRawForce = true;
            if (fixerOff) sawMathMutationWhileOff = true;
          }
        }
        if (fixerOff && mutation.removedNodes.length > 0) {
          for (let i = 0; i < mutation.removedNodes.length; i++) {
            const node = mutation.removedNodes[i];
            if (!isSelfMutationNode(node) && !isIgnoredUiNode(node) &&
              (isInsideMathContent(node) || affectsMathContainerBoundary(node))) {
              sawMathMutationWhileOff = true;
              break;
            }
          }
        }
        pendingUiRefresh = true;
      }
      return true;
    }

    if (mutation.type === 'characterData') {
      if (isInsideMathContent(mutation.target)) {
        pendingScanRoots.add(mutation.target);
        if (!isSelfMutationNode(mutation.target)) {
          markDirtyContainer(mutation.target);
          noteMathContentMutation();
          pendingSettleRawForce = true;
          if (fixerOff) sawMathMutationWhileOff = true;
        }
        return true;
      }
      if (getRootElement(mutation.target)?.closest?.(COMPOSER_SELECTOR)) {
        return false;
      }
      scheduleThrottledUiRefresh();
      return false;
    }

    if (mutation.type === 'attributes') {
      if (mutation.attributeName === 'hidden' || mutation.attributeName === 'aria-hidden') {
        const targetEl = getRootElement(mutation.target);
        if (targetEl?.hidden === true || targetEl?.getAttribute?.('aria-hidden') === 'true') {
          return false;
        }
        if (isInsideMathContent(mutation.target) || affectsMathContainerBoundary(mutation.target)) {
          markDirtyContainer(mutation.target);
          if (targetEl?.matches?.(CONTAINER_SELECTOR)) dirtyContainers.add(targetEl);
          targetEl?.querySelectorAll?.(CONTAINER_SELECTOR)?.forEach((c) => dirtyContainers.add(c));
          pendingScanRoots.add(mutation.target);
          pendingFullScan = true;
          pendingSettleScan = true;
          pendingSettleRawForce = true;
          return true;
        }
      } else if (isInsideMathContent(mutation.target)) {
        pendingScanRoots.add(mutation.target);
        pendingSettleScan = true;
        return true;
      }
      scheduleThrottledUiRefresh();
      return false;
    }

    return true;
  }

  function handleUrlChangeIfNeeded() {
    if (location.href === lastObservedUrl) return false;
    lastObservedUrl = location.href;
    resetPerfStats(lastObservedUrl);
    clearQuietUpgradeTimer();
    if (uiRefreshTimer !== null) {
      clearTimeout(uiRefreshTimer);
      uiRefreshTimer = null;
    }
    sawMathMutationWhileOff = false;
    mathMutationTimes = [];
    streamingActive = false;
    lastMathMutationAt = 0;
    degradedContainers.clear();
    dirtyContainers = new WeakSet();
    lastFullDegraded = null;
    pendingSettleRoots.clear();
    pendingSettleFullDoc = false;
    pendingFullScan = true;
    pendingSettleScan = true;
    pendingSettleRawForce = true;
    queuedSettleRawForce = false;
    pendingUiRefresh = true;
    try {
      RAW?.clearCache?.();
    } catch {
      // Cache clear is best-effort.
    }
    // A new chat starts with a clean degraded state; the next scan with
    // math jobs recomputes it.
    try {
      UI.setFullDegraded?.(false);
      UI.refreshOpenDevViews?.();
    } catch {
      // UI refresh is best-effort.
    }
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

  function scheduleDebouncedScan() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      drainObserverRecords(false);
      const modeBeforeScan = typeof UI.getFixerMode === 'function'
        ? UI.getFixerMode()
        : (UI.isFixerEnabled() ? 'fast' : 'off');
      const roots = pendingFullScan ? [document] : Array.from(pendingScanRoots);
      if (modeBeforeScan !== 'off') {
        const shouldSettle = pendingSettleScan || !pendingFullScan;
        if (shouldSettle) {
          const settleRoots = roots.includes(document)
            ? roots
            : collectScanJobs(roots).map((job) => job.container);
          if (settleRoots.includes(document)) {
            pendingSettleFullDoc = true;
          } else {
            settleRoots.forEach((container) => {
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
      scan(roots, refreshUi);

      const modeAfterScan = typeof UI.getFixerMode === 'function' ? UI.getFixerMode() : (UI.isFixerEnabled() ? 'fast' : 'off');
      if ((modeAfterScan === 'full' && !isMathQuiet() && quietUpgradeTimer !== null) || modeAfterScan === 'off') {
        clearPendingSettleState();
      } else if (pendingSettleFullDoc || pendingSettleRoots.size > 0) {
        clearSettleTimer();
        settleTimer = setTimeout(() => {
          settleTimer = null;
          if (drainObserverRecords(true)) return;
          const settleTargets = pendingSettleFullDoc
            ? [document]
            : Array.from(pendingSettleRoots).filter((container) => container?.isConnected);
          const forceRaw = queuedSettleRawForce;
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
      return scan([document], false);
    }
  }

  globalThis.ELMMathFixerRuntime = { scan, isMathQuiet, runWhenMathQuiet, isScanSettled, runWhenScanSettled, runUnobserved, getScanReport, getPerfStats, reapplyForSettingsChange, noteOffRestore };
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
