(function () {
  'use strict';

  const CONTAINER_SELECTOR = 'markdown, .markdown, .markdown-container, .response-ai, .message-content';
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
    const containerList = allContainers.filter(
      (container) =>
        !allContainers.some(
          (other) => other !== container && container.contains(other)
        ) &&
        !container.querySelector?.(CONTAINER_SELECTOR)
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
    try {
      FULL?.restoreAllFull?.();
    } catch {
      // Full teardown is best-effort; the fast restore below still runs.
    }
    restoreAllRescuedMath();
  }

  function scan(roots = [document], refreshUi = true, options = {}) {
    return runUnobserved(() => {
      const urlChanged = handleUrlChangeIfNeeded();
      const effectiveRoots = urlChanged ? [document] : roots;
      if (refreshUi || urlChanged) UI.ensurePromptLauncher();
      const mode = typeof UI.getFixerMode === 'function' ? UI.getFixerMode() : (UI.isFixerEnabled() ? 'fast' : 'off');
      if (mode === 'off') {
        clearQuietUpgradeTimer();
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
      const fastStart = nowMs();
      jobs.forEach(({ container, roots: affectedRoots }) => {
        processContainer(container, affectedRoots);
      });
      const renderMs = roundMs(nowMs() - fastStart);
      if (jobs.length > 0) recordPerfTiming('fast', renderMs, null);
      recordScanReport({ kind: 'fast', mode, jobs: jobs.length, degraded: mode === 'full', renderMs, fetchMs: null, decisions: [] });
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

  const HIDDEN_BACKUP_SELECTOR = '.elm-math-full-original, .elm-math-hidden-original, .elm-math-split-original, .elm-math-local-original, .elm-math-code-original, .elm-math-native-brace-original';

  function previewText(container) {
    try {
      let text = '';
      if (
        typeof container?.cloneNode === 'function' &&
        typeof container?.querySelector === 'function' &&
        container.querySelector(HIDDEN_BACKUP_SELECTOR)
      ) {
        const clone = container.cloneNode(true);
        clone.querySelectorAll?.(HIDDEN_BACKUP_SELECTOR).forEach((node) => node.remove());
        text = clone.textContent || '';
      } else {
        text = container.textContent || '';
      }
      return String(text).replace(/\s+/g, ' ').trim().slice(0, 16);
    } catch {
      return '';
    }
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

  function markContainerDegraded(container, isDegraded) {
    if (!container) return;
    if (isDegraded && container.isConnected) degradedContainers.add(container);
    else degradedContainers.delete(container);
  }

  function syncPageDegradedState(scanDegraded = false) {
    degradedContainers.forEach((container) => {
      if (!container?.isConnected) degradedContainers.delete(container);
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
      const fastStart = nowMs();
      jobs.forEach(({ container, roots: affectedRoots }) => {
        processContainer(container, affectedRoots);
      });
      const renderMs = roundMs(nowMs() - fastStart);
      recordPerfTiming('streaming-fast', renderMs, null);
      scheduleQuietFullUpgrade();
      recordScanReport({ kind: 'streaming-fast', mode: 'full', jobs: jobs.length, degraded: null, renderMs, fetchMs: null, decisions: [] });
      return;
    }
    clearQuietUpgradeTimer();
    let hasWarmCache = false;
    try {
      hasWarmCache = Boolean(RAW.getCacheKey());
    } catch {
      hasWarmCache = false;
    }
    if (!hasWarmCache) {
      jobs.forEach(({ container, roots: affectedRoots }) => {
        if (!container.isConnected) return;
        if (container.dataset?.fullGen || container.querySelector?.('.elm-math-full-doc, .elm-math-full-original')) {
          return;
        }
        processContainer(container, affectedRoots);
      });
    }
    const forceRaw = options.rawForce === true || (options.rawForce === 'auto' && sawMathMutationWhileOff);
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
      const fallbackStart = nowMs();
      jobs.forEach(({ container, roots: affectedRoots }) => {
        processContainer(container, affectedRoots);
        markContainerDegraded(container, true);
      });
      const renderMs = roundMs(nowMs() - fallbackStart);
      recordPerfTiming('full-ensure-failed', renderMs, null);
      recordScanReport({ kind: 'full-ensure-failed', mode: 'full', jobs: jobs.length, degraded: true, renderMs, fetchMs: null, decisions: [] });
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
            const liveContainers = jobs.map((job) => job.container).filter((el) => {
              try {
                return Boolean(el && el.isConnected);
              } catch {
                return false;
              }
            });
            if (liveContainers.length > 0) {
              Promise.resolve().then(() => {
                if (location.href !== scanUrl) return;
                if (typeof UI.getFixerMode === 'function' && UI.getFixerMode() !== 'full') return;
                scan(liveContainers, false, { rawForce: false });
              });
            }
            return;
          }
          jobs.forEach(({ container, roots: affectedRoots }) => {
            if (!container.isConnected) return;
            restoreFullBeforeFast(container);
            processContainer(container, affectedRoots);
            markContainerDegraded(container, true);
          });
          const renderMs = roundMs(nowMs() - renderStart);
          recordPerfTiming('full-no-cache', renderMs, fetchMs);
          recordScanReport({ kind: 'full-no-cache', mode: 'full', jobs: jobs.length, degraded: true, renderMs, fetchMs, decisions: [] });
          syncPageDegradedState(true);
          UI.refreshOpenDevViews?.();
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
            .filter((el) => {
              try {
                return Boolean(el && el.isConnected);
              } catch {
                return false;
              }
            });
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
            // Containers carrying ELM-injected chrome skip full surgery
            // entirely: only fast (which never hides foreign nodes) runs.
            if (FULLDOC?.hasForeignContent?.(container)) {
              entry.foreign = true;
              entry.engine = 'fast-foreign';
              anyWorkDone = true;
              restoreFullBeforeFast(container);
              processContainer(container, null);
              markContainerDegraded(container, false);
              decisions.push(entry);
              return;
            }
            let done = false;
            if (FULLDOC) {
              try {
                const status = FULLDOC.renderContainerDoc(container, raw, renderKey);
                done = status === 'rendered' || status === 'stamped';
                if (status === 'rendered') anyWorkDone = true;
                if (done) entry.engine = 'doc';
              } catch (error) {
                warn('full-doc rebuild failed, falling back to gaps:', error);
              }
            }
            if (!done) {
              try {
                const status = FULL.processContainerFull(container, raw, renderKey);
                entry.gapResult = status ?? null;
                if (status === 'rendered' || status === 'stamped') {
                  if (status === 'rendered') anyWorkDone = true;
                  entry.engine = status === 'stamped' && container.dataset.fullEngine
                    ? container.dataset.fullEngine
                    : 'gaps';
                } else if (status === 'rendered-partial') {
                  anyWorkDone = true;
                  processContainer(container, null);
                  entry.engine = 'gaps-partial';
                } else if (status === 'no-math') {
                  entry.engine = 'gaps-no-op';
                } else {
                  anyWorkDone = true;
                  restoreFullBeforeFast(container);
                  processContainer(container, null);
                  entry.engine = status === 'no-anchors' ? 'fast-no-anchors' : 'fast-gaps-noop';
                  entryDegraded = true;
                  degraded = true;
                }
              } catch (error) {
                warn('full-mode repair failed, falling back to fast:', error);
                anyWorkDone = true;
                restoreFullBeforeFast(container);
                processContainer(container, null);
                entry.engine = 'fast-fallback';
                entryDegraded = true;
                degraded = true;
              }
            }
          } else {
            anyWorkDone = true;
            restoreFullBeforeFast(container);
            processContainer(container, null);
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
          lastScanReport.degraded !== pageDegraded;
        if (shouldRecordAndRefresh) {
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
      let renderMs = null;
      runUnobserved(() => {
        const renderStart = nowMs();
        jobs.forEach(({ container }) => {
          if (!container.isConnected) return;
          restoreFullBeforeFast(container);
          processContainer(container, null);
          markContainerDegraded(container, true);
        });
        renderMs = roundMs(nowMs() - renderStart);
      });
      recordPerfTiming('full-fetch-failed', renderMs, fetchMs);
      recordScanReport({ kind: 'full-fetch-failed', mode: 'full', jobs: jobs.length, degraded: true, renderMs, fetchMs, decisions: [] });
      syncPageDegradedState(true);
      UI.refreshOpenDevViews?.();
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

  function isMathQuiet(now = Date.now()) {
    pruneMathMutationTimes(now);
    // Single bursts stay quiet: require sustained frequency to latch streaming,
    // then wait QUIET_MS after the latest math mutation before reporting quiet.
    if (!streamingActive) return true;
    if (now - lastMathMutationAt >= QUIET_MS) {
      streamingActive = false;
      return true;
    }
    return false;
  }

  function msUntilMathQuiet(now = Date.now()) {
    pruneMathMutationTimes(now);
    if (!streamingActive) return 0;
    const remaining = QUIET_MS - (now - lastMathMutationAt);
    if (remaining <= 0) {
      streamingActive = false;
      return 0;
    }
    return remaining;
  }

  // Runs callback once math content has been quiet for QUIET_MS (or after a
  // bounded wait so long streams cannot park work forever). Executes
  // synchronously when already quiet, preserving existing toggle timing.
  function runWhenMathQuiet(callback) {
    if (isMathQuiet()) {
      callback();
      return;
    }
    const start = Date.now();
    const poll = () => {
      if (isMathQuiet() || Date.now() - start >= QUIET_MAX_WAIT_MS) {
        callback();
        return;
      }
      setTimeout(poll, QUIET_POLL_MS);
    };
    setTimeout(poll, QUIET_POLL_MS);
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
    if (isScanSettled()) {
      callback();
      return;
    }
    const start = Date.now();
    const poll = () => {
      if (isScanSettled() || Date.now() - start >= SETTLED_MAX_WAIT_MS) {
        callback();
        return;
      }
      setTimeout(poll, SETTLED_POLL_MS);
    };
    setTimeout(poll, SETTLED_POLL_MS);
  }

  function isInsideMathContent(node) {
    const element = getRootElement(node);
    return Boolean(element?.closest?.(CONTAINER_SELECTOR));
  }

  function affectsMathVisibility(node) {
    const element = getRootElement(node);
    return Boolean(
      element?.matches?.(CONTAINER_SELECTOR) ||
      element?.closest?.(CONTAINER_SELECTOR)
    );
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

  function handleMutation(mutation) {
    const devPanelSelector = `#${UI.devPanelId || 'elm-math-fixer-dev-panel'}`;
    const workspaceSelector = `#${UI.workspaceId || 'elm-math-fixer-workspace'}`;
    const controlSelector = `#${UI.fixerToggleId || 'elm-math-fixer-toggle'}, #${UI.promptButtonId || 'elm-math-fixer-prompt-button'}`;
    const ignoredUiSelector = `${devPanelSelector}, ${workspaceSelector}, .elm-mf-user-copy, .elm-mf-user-copy-slot, .elm-mf-nav-curtain`;
    const isIgnoredUiNode = (node) => Boolean(getRootElement(node)?.closest?.(ignoredUiSelector));
    const isInsideExtensionControl = (node) => Boolean(getRootElement(node)?.closest?.(controlSelector));
    if (isIgnoredUiNode(mutation.target) || isInsideExtensionControl(mutation.target)) return false;
    const changedNodes = [...mutation.addedNodes, ...mutation.removedNodes];
    if (mutation.type === 'childList' && changedNodes.length > 0 && changedNodes.every(isIgnoredUiNode)) return false;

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
        mutation.addedNodes.forEach((node) => {
          if (!isIgnoredUiNode(node)) pendingScanRoots.add(node);
        });
        if (!isSelfMutationNode(mutation.target) &&
          changedNodes.some((node) => !isSelfMutationNode(node) && !isIgnoredUiNode(node))) {
          noteMathContentMutation();
          pendingSettleRawForce = true;
          if (fixerOff) sawMathMutationWhileOff = true;
        }
      } else {
        mutation.addedNodes.forEach((node) => {
          if (!isIgnoredUiNode(node) && !isSelfMutationNode(node) &&
            (isInsideMathContent(node) || affectsMathContainerBoundary(node))) {
            pendingScanRoots.add(node);
            pendingSettleRawForce = true;
            if (fixerOff) sawMathMutationWhileOff = true;
          }
        });
        if (fixerOff && mutation.removedNodes.length > 0 &&
          Array.from(mutation.removedNodes).some((node) =>
            !isSelfMutationNode(node) && !isIgnoredUiNode(node) &&
            (isInsideMathContent(node) || affectsMathContainerBoundary(node)))) {
          sawMathMutationWhileOff = true;
        }
        pendingUiRefresh = true;
      }
      return true;
    }

    if (mutation.type === 'characterData') {
      if (isInsideMathContent(mutation.target)) {
        pendingScanRoots.add(mutation.target);
        if (!isSelfMutationNode(mutation.target)) {
          noteMathContentMutation();
          pendingSettleRawForce = true;
          if (fixerOff) sawMathMutationWhileOff = true;
        }
      } else {
        pendingUiRefresh = true;
      }
      return true;
    }

    if (mutation.type === 'attributes') {
      if (
        (mutation.attributeName === 'hidden' || mutation.attributeName === 'aria-hidden') &&
        (affectsMathVisibility(mutation.target) || affectsMathContainerBoundary(mutation.target))
      ) {
        pendingScanRoots.add(mutation.target);
        pendingFullScan = true;
        pendingSettleScan = true;
        pendingSettleRawForce = true;
      } else if (affectsMathVisibility(mutation.target)) {
        pendingScanRoots.add(mutation.target);
        pendingSettleScan = true;
      } else {
        pendingUiRefresh = true;
      }
      return true;
    }

    return true;
  }

  function handleUrlChangeIfNeeded() {
    if (location.href === lastObservedUrl) return false;
    lastObservedUrl = location.href;
    resetPerfStats(lastObservedUrl);
    clearQuietUpgradeTimer();
    sawMathMutationWhileOff = false;
    mathMutationTimes = [];
    streamingActive = false;
    lastMathMutationAt = 0;
    degradedContainers.clear();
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

  function drainObserverRecords(scheduleIfAny) {
    const records = observer.takeRecords();
    if (records.length === 0) return false;
    const urlChanged = handleUrlChangeIfNeeded();
    let anyAccepted = false;
    records.forEach((record) => {
      if (handleMutation(record)) anyAccepted = true;
    });
    if (scheduleIfAny && (urlChanged || anyAccepted)) {
      clearTimeout(settleTimer);
      settleTimer = null;
      scheduleDebouncedScan();
    }
    return urlChanged || anyAccepted;
  }

  function scheduleDebouncedScan() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      drainObserverRecords(false);
      const roots = pendingFullScan ? [document] : Array.from(pendingScanRoots);
      const shouldSettle = pendingSettleScan || !pendingFullScan;
      const settleRoots = roots.includes(document)
        ? roots
        : collectScanJobs(roots).map((job) => job.container);
      if (shouldSettle) {
        if (settleRoots.includes(document)) {
          pendingSettleFullDoc = true;
        } else {
          settleRoots.forEach((container) => {
            if (container?.isConnected) pendingSettleRoots.add(container);
          });
        }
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
      runUnobserved(() => {
        scan(roots, refreshUi);
      });

      if (pendingSettleFullDoc || pendingSettleRoots.size > 0) {
        clearTimeout(settleTimer);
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
          runUnobserved(() => {
            // Settle pass refreshes the raw cache only when math content or
            // container visibility changed so just-settled replies upgrade.
            scan(settleTargets, false, { rawForce: forceRaw });
          });
        }, SETTLE_SCAN_DELAY_MS);
      }
    }, SCAN_DELAY_MS);
  }

  const observer = new MutationObserver((mutations) => {
    const urlChanged = handleUrlChangeIfNeeded();
    let anyAccepted = false;
    mutations.forEach((mutation) => {
      if (handleMutation(mutation)) anyAccepted = true;
    });
    if (!urlChanged && !anyAccepted) return;

    clearTimeout(settleTimer);
    settleTimer = null;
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
        clearTimeout(settleTimer);
        settleTimer = null;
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
    scan();
  }, 300);
})();
