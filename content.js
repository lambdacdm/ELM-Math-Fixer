(function () {
  'use strict';

  const CONTAINER_SELECTOR = 'markdown, .markdown, .markdown-container, .response-ai, .message-content';
  const DEBUG = false;
  const PROMPT_BUTTON_ID = 'elm-math-fixer-prompt-button';
  const FIXER_TOGGLE_ID = 'elm-math-fixer-toggle';
  const PROMPT_PANEL_ID = 'elm-math-fixer-prompt-panel';
  const DEV_PANEL_ID = 'elm-math-fixer-dev-panel';
  const USER_COPY_BUTTON_CLASS = 'elm-mf-user-copy';
  const USER_COPY_SLOT_CLASS = 'elm-mf-user-copy-slot';
  const HIDDEN_COPY_BACKUP_SELECTOR = '.elm-math-full-original, .elm-math-hidden-original, .elm-math-split-original, .elm-math-local-original, .elm-math-code-original, .elm-math-native-brace-original, .elm-math-full-hidden';
  const DEV_STORAGE_KEY = 'elmMathFixerDev';
  const FIXER_ENABLED_STORAGE_KEY = 'elmMathFixerEnabled';
  const FIXER_MODE_STORAGE_KEY = 'elmMathFixerMode';
  let fixerEnabledFallback = true;
  let fullDegraded = false;
  // Guards toggle-initiated scroll chains against rapid re-clicks: each click
  // bumps the token and stale rAF callbacks no-op.
  let toggleScrollToken = 0;
  // Tolerance (px) for the settled second-pass check and the user-scroll
  // abandon gate below.
  const SCROLL_VERIFY_TOLERANCE_PX = 2;
  const FONTS_READY_TIMEOUT_MS = 800;
  // Drift beyond this between click-time snapshot and deferred fire counts as
  // the user having scrolled away (only evaluated while math is quiet, when no
  // growth explains movement).
  const CLICK_SNAPSHOT_ABANDON_PX = 8;
  const TOGGLE_MEMORY_TOLERANCE_PX = 4;
  const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
  let activeScrollCleanup = null;
  let toggleScrollMemory = null;

  function isMemoryContextValid(mem) {
    return Boolean(
      mem &&
      mem.url === location.href &&
      mem.width === window.innerWidth &&
      mem.height === window.innerHeight
    );
  }

  function snapshotScrollersFromSaved(saved) {
    if (!saved?.scrollers || saved.scrollers.length === 0) return [];
    const list = [];
    for (const entry of saved.scrollers) {
      const el = entry?.el;
      if (!el?.isConnected) continue;
      try {
        list.push({ el, scrollTop: el.scrollTop, scrollHeight: el.scrollHeight });
      } catch {
        // Ignore inaccessible scroller entries.
      }
    }
    return list;
  }

  function matchesScrollerSnapshot(snapshot) {
    if (!Array.isArray(snapshot) || snapshot.length === 0) return false;
    for (const entry of snapshot) {
      const el = entry?.el;
      if (!el?.isConnected) return false;
      try {
        if (Math.abs(el.scrollTop - entry.scrollTop) > TOGGLE_MEMORY_TOLERANCE_PX) return false;
        if (Math.abs(el.scrollHeight - entry.scrollHeight) > TOGGLE_MEMORY_TOLERANCE_PX) return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  function applyScrollerSnapshot(snapshot) {
    if (!Array.isArray(snapshot) || snapshot.length === 0) return;
    for (const entry of snapshot) {
      const el = entry?.el;
      if (!el?.isConnected) continue;
      try {
        const max = Math.max(0, el.scrollHeight - el.clientHeight);
        const target = Math.max(0, Math.min(entry.scrollTop, max));
        if (Math.abs(el.scrollTop - target) >= 1) el.scrollTop = target;
      } catch {
        // Ignore scroller write failure.
      }
    }
  }

  function recordToggleMemory(stateKey, saved) {
    const snap = snapshotScrollersFromSaved(saved);
    if (snap.length === 0) return;
    if (!isMemoryContextValid(toggleScrollMemory)) {
      toggleScrollMemory = {
        url: location.href,
        width: window.innerWidth,
        height: window.innerHeight,
        on: null,
        off: null
      };
    }
    toggleScrollMemory[stateKey] = snap;
  }

  function clearUserScrollWatcher() {
    if (activeScrollCleanup) {
      activeScrollCleanup();
      activeScrollCleanup = null;
    }
  }

  function startUserScrollWatcher(clickToken) {
    clearUserScrollWatcher();
    let interacted = false;
    const markInteracted = () => {
      interacted = true;
      cleanup();
    };
    const onKeyDown = (event) => {
      if (SCROLL_KEYS.has(event.key)) markInteracted();
    };
    const cleanup = () => {
      window.removeEventListener('wheel', markInteracted, true);
      window.removeEventListener('touchstart', markInteracted, true);
      window.removeEventListener('pointerdown', markInteracted, true);
      window.removeEventListener('keydown', onKeyDown, true);
      if (activeScrollCleanup === cleanup) activeScrollCleanup = null;
    };
    window.addEventListener('wheel', markInteracted, { passive: true, capture: true });
    window.addEventListener('touchstart', markInteracted, { passive: true, capture: true });
    window.addEventListener('pointerdown', markInteracted, { passive: true, capture: true });
    window.addEventListener('keydown', onKeyDown, { passive: true, capture: true });
    activeScrollCleanup = cleanup;
    return {
      wasInteracted: () => interacted || clickToken !== toggleScrollToken,
      stop: cleanup
    };
  }

  function readScrollerTops(saved) {
    return (saved?.scrollers || []).map((entry) => {
      try {
        return entry.el.scrollTop;
      } catch {
        return 0;
      }
    });
  }

  // Click-time scroller snapshot (elements + tops). If deferred content work
  // fires after the user has meanwhile scrolled — and math is quiet, so no
  // growth explains the drift — do the content switch without scroll
  // correction rather than yanking them back to a stale position.
  function snapshotClickScrollers() {
    try {
      const saved = MATH_REPAIR.captureScrollAnchor?.();
      return (saved?.scrollers || []).map((entry) => {
        let top = 0;
        try {
          top = entry.el.scrollTop;
        } catch {
          top = 0;
        }
        return { el: entry.el, top };
      });
    } catch {
      return [];
    }
  }

  function userScrolledSinceClick(clickSnap) {
    if (!clickSnap || clickSnap.length === 0) return false;
    // While streaming, drift is ambiguous (growth itself moves tops), so only
    // evaluate while quiet; otherwise keep the normal fresh-capture path.
    if (globalThis.ELMMathFixerRuntime?.isMathQuiet?.() === false) return false;
    for (let i = 0; i < clickSnap.length; i++) {
      const entry = clickSnap[i];
      if (!entry.el?.isConnected) continue;
      let current = 0;
      try {
        current = entry.el.scrollTop;
      } catch {
        continue;
      }
      if (Math.abs(current - entry.top) > CLICK_SNAPSHOT_ABANDON_PX) return true;
    }
    return false;
  }

  // Second-pass verification after the first restore: waits for our own
  // follow-up scans to settle and fonts to load, then re-applies the same
  // saved anchor once — unless the user has scrolled meanwhile (abandon
  // rather than fight them) or a newer click superseded this chain.
  // Baseline tops are read synchronously at schedule time, i.e. right after
  // the first restore painted, per the audit requirement.
  function scheduleSettledScrollVerify(saved, clickToken, scrollWatch, options = {}) {
    if (!saved) {
      scrollWatch?.stop?.();
      return;
    }
    const baseline = readScrollerTops(saved);
    const runtime = globalThis.ELMMathFixerRuntime;
    const runSettled = runtime?.runWhenScanSettled;
    const restoreFn = typeof options.restoreFn === 'function'
      ? options.restoreFn
      : () => MATH_REPAIR.restoreScrollAnchor?.(saved);
    const verify = () => {
      if (clickToken !== toggleScrollToken) {
        scrollWatch?.stop?.();
        return;
      }
      if (scrollWatch) {
        if (scrollWatch.wasInteracted()) {
          toggleScrollMemory = null;
          scrollWatch.stop();
          return;
        }
        scrollWatch.stop();
      } else {
        const current = readScrollerTops(saved);
        for (let i = 0; i < current.length; i++) {
          if (Math.abs(current[i] - (baseline[i] || 0)) > SCROLL_VERIFY_TOLERANCE_PX) return;
        }
      }
      restoreFn();
      options.onSettled?.();
    };
    const withFonts = () => {
      const fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
      const timeout = new Promise((resolve) => setTimeout(resolve, FONTS_READY_TIMEOUT_MS));
      Promise.race([fontsReady, timeout]).then(() => {
        if (clickToken !== toggleScrollToken) {
          scrollWatch?.stop?.();
          return;
        }
        requestAnimationFrame(() => requestAnimationFrame(verify));
      });
    };
    if (typeof runSettled === 'function') runSettled.call(runtime, withFonts);
    else setTimeout(withFonts, 750);
  }

  const PROMPT_GROUPS = globalThis.ELMMathFixerPrompts || [];

  const log = (...args) => {
    if (DEBUG) console.log('[ELM Math Fixer]', ...args);
  };

  const warn = (...args) => {
    if (DEBUG) console.warn('[ELM Math Fixer]', ...args);
  };

  function isFixerEnabled() {
    try {
      // Check legacy 3-mode storage BEFORE the boolean key: v1.4.3/v1.4.4 wrote
      // elmMathFixerMode without deleting an older v1.4.2 elmMathFixerEnabled,
      // so if both exist, elmMathFixerMode holds the user's newer choice.
      const legacyMode = localStorage.getItem(FIXER_MODE_STORAGE_KEY);
      if (legacyMode === 'off' || legacyMode === 'fast' || legacyMode === 'full') {
        const migrated = legacyMode !== 'off';
        fixerEnabledFallback = migrated;
        try {
          localStorage.setItem(FIXER_ENABLED_STORAGE_KEY, String(migrated));
          localStorage.removeItem(FIXER_MODE_STORAGE_KEY);
        } catch {
          // Best-effort in-place migration; reading still returns the migrated value.
        }
        return migrated;
      }
      const stored = localStorage.getItem(FIXER_ENABLED_STORAGE_KEY);
      if (stored === 'true') {
        fixerEnabledFallback = true;
        return true;
      }
      if (stored === 'false') {
        fixerEnabledFallback = false;
        return false;
      }
    } catch {
      // The current page may block storage; fall through to the fallback.
    }
    return fixerEnabledFallback;
  }

  function setFixerEnabled(enabled) {
    const value = Boolean(enabled);
    fixerEnabledFallback = value;
    try {
      localStorage.setItem(FIXER_ENABLED_STORAGE_KEY, String(value));
      localStorage.removeItem(FIXER_MODE_STORAGE_KEY);
    } catch {
      // The current page may block storage; the default state remains usable.
    }
  }

  function getFixerMode() {
    return isFixerEnabled() ? 'full' : 'off';
  }

  function setFixerMode(mode) {
    if (mode === 'off') setFixerEnabled(false);
    else if (mode === 'fast' || mode === 'full') setFixerEnabled(true);
  }

  function setFullDegraded(degraded) {
    fullDegraded = degraded === true;
    const toggle = document.getElementById(FIXER_TOGGLE_ID);
    if (toggle) updateFixerToggle(toggle);
  }

  const MATH_REPAIR = globalThis.ELMMathFixerRepair;
  const FULL_REPAIR = globalThis.ELMMathFixerFull || null;
  if (!MATH_REPAIR) throw new Error('ELM Math Fixer repair engine failed to load.');
  const { restoreAllRescuedMath } = MATH_REPAIR;

  // Per-tick memoization: ensurePromptLauncher clears this at entry and every
  // helper below reuses its results for the rest of the synchronous tick (the
  // DOM cannot change mid-tick, so the memo is exact). Cleared afterwards so
  // any future out-of-tick caller recomputes against fresh layout.
  let uiTickCache = null;
  // The accent color is purely cosmetic and rarely changes; recompute at most
  // once every 2s to keep getComputedStyle sweeps off the hot path.
  const ACCENT_COLOR_THROTTLE_MS = 2000;
  let accentColorCache = { color: null, at: 0 };

  function isVisible(el) {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isExtensionToolbarControl(control) {
    if (control.id === PROMPT_BUTTON_ID || control.id === FIXER_TOGGLE_ID || control.id === PROMPT_PANEL_ID || control.id === DEV_PANEL_ID) return true;
    return Boolean(control.closest?.(`#${PROMPT_BUTTON_ID}, #${FIXER_TOGGLE_ID}, #${PROMPT_PANEL_ID}, #${DEV_PANEL_ID}`));
  }

  function parseRgbColor(color) {
    if (!color || color === 'transparent') return null;
    const values = color.match(/[\d.]+/g)?.map(Number);
    if (!values || values.length < 3) return null;
    const [r, g, b, a = 1] = values;
    return { r, g, b, a };
  }

  function isLikelyElmGreen(color) {
    return color.a > 0.15 && color.g >= 55 && color.g - color.r >= 18 && color.g - color.b >= 4;
  }

  function readElmAccentColor() {
    const now = Date.now();
    if (now - accentColorCache.at < ACCENT_COLOR_THROTTLE_MS) return accentColorCache.color;
    const color = readElmAccentColorUncached();
    accentColorCache = { color, at: now };
    return color;
  }

  function readElmAccentColorUncached() {
    const roots = getVisibleTopBarControls();
    let best = null;

    roots.forEach((root) => {
      [root, ...root.querySelectorAll('*')].forEach((node) => {
        if (node.closest?.(`#${PROMPT_BUTTON_ID}, #${FIXER_TOGGLE_ID}`)) return;
        const rect = node.getBoundingClientRect();
        [null, '::before', '::after'].forEach((pseudo) => {
          let backgroundColor;
          try {
            backgroundColor = getComputedStyle(node, pseudo).backgroundColor;
          } catch {
            return;
          }

          const rgb = parseRgbColor(backgroundColor);
          if (!rgb || !isLikelyElmGreen(rgb)) return;

          const trackSized = rect.width >= 32 && rect.width <= 90 && rect.height >= 18 && rect.height <= 50;
          const score = (rgb.g - rgb.r) + (rgb.g - rgb.b) + rgb.a * 30 + (trackSized ? 60 : 0);
          if (!best || score > best.score) best = { color: backgroundColor, score };
        });
      });
    });

    return best?.color || null;
  }

  function syncElmAccentColor(promptButton, toggle) {
    const accent = readElmAccentColor();
    if (accent) {
      [promptButton, toggle].forEach((control) => {
        if (control.style.getPropertyValue('--elm-mf-accent') !== accent) {
          control.style.setProperty('--elm-mf-accent', accent);
        }
      });
    }
  }

  function syncFixerToggleFont(toggle) {
    // Labels are only visible when docked (which implies a native anchor exists);
    // in compact/fallback the labels shrink, so early-return is exact.
    const anchor = getLeftmostTopBarControl();
    if (!anchor) return;
    const font = getComputedStyle(anchor);
    const labels = toggle.querySelectorAll('.elm-mf-switch-label');
    if (labels.length === 0) return;
    labels.forEach((label) => {
      label.style.fontFamily = font.fontFamily;
      label.style.fontSize = font.fontSize;
      label.style.fontWeight = font.fontWeight;
      label.style.lineHeight = font.lineHeight;
      label.style.letterSpacing = font.letterSpacing;
    });
  }

  // The top bar (even when a banner pushes it down) always stays within the
  // top half of the viewport, while the chat composer - bottom docked in a
  // conversation or vertically centered on the welcome page - never does.
  function isInTopBarRegion(rect) {
    return rect.top >= 0 && rect.top < window.innerHeight * 0.5;
  }

  // The chat composer input ("Ask anything...") is the only text field that
  // sits in the bottom half of the viewport. Controls at or below its top
  // edge belong to the composer row and must never anchor top bar placement,
  // even when the welcome page centers the composer unusually high.
  function getChatInputRect() {
    if (uiTickCache && 'chatInputRect' in uiTickCache) return uiTickCache.chatInputRect;
    const rect = getChatInputRectUncached();
    if (uiTickCache) uiTickCache.chatInputRect = rect;
    return rect;
  }

  function getChatInputRectUncached() {
    const inputs = document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""]');
    for (const input of inputs) {
      const rect = input.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && rect.top > window.innerHeight * 0.5) return rect;
    }
    return null;
  }

  // Known ELM top bar labels, in preference order. The row containing one of
  // them is always the real top bar, even when another row (a chat composer
  // or an open menu) holds more controls.
  const TOP_BAR_ANCHOR_PATTERNS = [
    /request\s+an\s+.*api\s+key/i,
    /responsible\s+ai/i,
    /support/i
  ];

  // Body content must never supply top bar anchors. Search results, answer
  // lists and other markdown content sit in the top half of the viewport on
  // first paint and easily satisfy the geometric top bar filters, so exclude
  // them structurally instead of relying on geometry alone. A banner can push
  // the real top bar down, so no vertical threshold is applied here.
  const CONTENT_EXCLUDE_SELECTOR = `${CONTAINER_SELECTOR}, main, article, ul, ol, li, p, td, th`;

  function getTopBarAnchorText(control) {
    return `${control.textContent || ''} ${control.getAttribute?.('aria-label') || ''}`.trim();
  }

  function matchesTopBarAnchor(control) {
    const text = getTopBarAnchorText(control);
    return TOP_BAR_ANCHOR_PATTERNS.some((pattern) => pattern.test(text));
  }

  function isContentControl(control) {
    return Boolean(control.closest?.(CONTENT_EXCLUDE_SELECTOR));
  }

  // A banner above the top bar pushes the top bar down and adds its own
  // controls (e.g. a dismiss button). Cluster candidate controls into rows by
  // vertical position, then prefer the row containing a known top bar label;
  // without one, fall back to the row with the most controls (banner rows
  // usually hold one or two controls, the top bar holds more).
  function getVisibleTopBarControls() {
    if (uiTickCache?.topBarControls) return uiTickCache.topBarControls;
    const controls = getVisibleTopBarControlsUncached();
    if (uiTickCache) uiTickCache.topBarControls = controls;
    return controls;
  }

  function getVisibleTopBarControlsUncached() {
    const composerRect = getChatInputRect();
    const candidates = Array.from(
      document.querySelectorAll('button, a, [role="button"], [role="switch"], input[type="checkbox"], mat-slide-toggle, .mat-slide-toggle')
    ).filter((control) => {
      if (isExtensionToolbarControl(control) || !isVisible(control)) return false;
      // Body content links (e.g. search result lists) must never anchor the
      // top bar placement, even when they satisfy the geometric filters.
      if (isContentControl(control)) return false;
      // A bare link is only a top bar control when it carries a known top bar
      // label (e.g. Support); prose links never qualify.
      if (control.tagName === 'A' && !matchesTopBarAnchor(control)) return false;
      const rect = control.getBoundingClientRect();
      if (!(isInTopBarRegion(rect) && rect.height >= 20 && rect.height <= 64 && rect.left > window.innerWidth * 0.38)) {
        return false;
      }
      // Controls at or below the composer input belong to the composer row.
      return !composerRect || rect.top < composerRect.top - 8;
    });
    if (candidates.length === 0) return [];

    const bands = [];
    candidates.forEach((control) => {
      const rect = control.getBoundingClientRect();
      const band = bands.find((item) => Math.abs(item.top - rect.top) <= 30);
      if (band) band.controls.push(control);
      else bands.push({ top: rect.top, controls: [control] });
    });

    // A lone banner control (e.g. its dismiss button) must never be treated as
    // a top bar anchor; without at least two controls, fall back to compact
    // positioning instead.
    const viableBands = bands.filter((band) => band.controls.length >= 2);
    if (viableBands.length === 0) return [];

    let topBarBand = null;
    for (const pattern of TOP_BAR_ANCHOR_PATTERNS) {
      const matches = viableBands.filter((band) =>
        band.controls.some((control) => pattern.test(getTopBarAnchorText(control)))
      );
      if (matches.length > 0) {
        topBarBand = matches.sort((a, b) => b.controls.length - a.controls.length || a.top - b.top)[0];
        break;
      }
    }
    // No band carries a known top bar label: there is no explicit top bar to
    // dock against. Fall back to compact positioning instead of electing the
    // largest unrelated row (e.g. a search result list), which previously
    // dragged the Fixer switch into body content and pinned it there.
    if (!topBarBand) {
      return [];
    }

    // Menus and dialogs (e.g. the model picker) can cover part of the top bar
    // row. Anchoring to a covered control would drag the Fixer switch into
    // the overlay or bounce it into compact mode, so anchor only to controls
    // the overlay leaves visible; the overlay then hides the switch naturally,
    // like ELM's own controls. If every control is covered, keep the band so
    // an already docked switch can simply stay where it is.
    const exposed = topBarBand.controls.filter(
      (control) => !isAnchorCoveredByOverlay(control.getBoundingClientRect())
    );
    return exposed.length > 0 ? exposed : topBarBand.controls;
  }

  function getLeftmostTopBarControl() {
    return getVisibleTopBarControls()
      .slice()
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0] || null;
  }

  // Remember the last known top bar anchor (control + position). While a
  // full-page overlay (e.g. the model picker menu) is open, the scan may
  // re-anchor compact controls to overlay items; instead keep them in place so
  // the overlay hides them naturally, like ELM's own controls. The anchor is
  // only kept while its control stays in place; when the top bar moves (e.g. a
  // banner pushes it down mid-layout-transition) the anchor is refreshed so
  // compact controls re-position correctly instead of getting stuck.
  let lastCompactAnchorControl = null;
  let lastCompactAnchorRect = null;

  // Returns the anchor rect to position against, or null to keep the current
  // compact position untouched.
  function updateCompactAnchor(leftmost) {
    if (!leftmost) return null;
    const rect = leftmost.getBoundingClientRect();

    if (lastCompactAnchorControl && lastCompactAnchorRect && isVisible(lastCompactAnchorControl)) {
      const currentRect = lastCompactAnchorControl.getBoundingClientRect();
      const moved =
        Math.abs(currentRect.top - lastCompactAnchorRect.top) > 2 ||
        Math.abs(currentRect.left - lastCompactAnchorRect.left) > 2;
      if (!moved && isAnchorCoveredByOverlay(lastCompactAnchorRect)) return null;
    }

    lastCompactAnchorControl = leftmost;
    lastCompactAnchorRect = rect;
    return rect;
  }

  function isAnchorCoveredByOverlay(rect) {
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const topElement = document.elementsFromPoint(x, y)[0];
    if (!topElement) return true;
    if (topElement.closest(`#${FIXER_TOGGLE_ID}, #${PROMPT_BUTTON_ID}`)) return false;

    let node = topElement;
    for (let depth = 0; node && depth < 10; depth++) {
      if (node === document.body || node === document.documentElement) break;
      const nodeRect = node.getBoundingClientRect();
      const zIndex = Number.parseInt(getComputedStyle(node).zIndex, 10) || 0;
      if (zIndex >= 100 && nodeRect.height > 150 && nodeRect.height > rect.height * 1.8) {
        return true;
      }
      node = node.parentElement;
    }
    return false;
  }

  function findCompactTopBarMount() {
    const controls = getVisibleTopBarControls();
    const candidates = [];

    controls.forEach((control) => {
      let node = control.parentElement;
      for (let depth = 0; node && node !== document.body && depth < 6; depth++) {
        if (!candidates.includes(node)) candidates.push(node);
        node = node.parentElement;
      }
    });

    const scored = candidates
      .map((node) => {
        const rect = node.getBoundingClientRect();
        const childControls = controls.filter((control) => node.contains(control));
        return { node, rect, childControls, area: rect.width * rect.height };
      })
      .filter(({ rect, childControls }) => (
        childControls.length >= 2 &&
        rect.top >= 0 &&
        rect.top < 100 &&
        rect.height <= 90 &&
        rect.width <= 560 &&
        rect.right > window.innerWidth * 0.58
      ))
      .sort((a, b) => a.area - b.area);

    const best = scored[0];
    if (best) {
      return {
        mount: best.node,
        before: best.childControls
          .slice()
          .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0]
      };
    }

    const rightmost = controls
      .slice()
      .sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left)[0];

    return rightmost?.parentElement ? { mount: rightmost.parentElement, before: rightmost } : null;
  }

  function positionCompactPromptButton(button) {
    if (button.parentElement !== document.body) {
      document.body.appendChild(button);
    }

    button.classList.add('elm-mf-fallback');
    button.classList.add('elm-mf-compact');

    const leftmost = getLeftmostTopBarControl();

    if (!leftmost) {
      button.style.left = `${Math.max(8, window.innerWidth - 132)}px`;
      button.style.top = '22px';
      button.style.right = '';
      button.style.bottom = '';
      return;
    }

    const anchorRect = updateCompactAnchor(leftmost);
    if (!anchorRect) return;
    const rect = anchorRect;
    const buttonSize = 42;
    const existingToggle = document.getElementById(FIXER_TOGGLE_ID);
    const switchWidth = existingToggle?.getBoundingClientRect().width ||
      (window.matchMedia('(max-width: 1120px)').matches ? 42 : 100);
    const controlGap = 12;
    const nativeGap = 14;
    button.style.left = `${Math.max(8, rect.left - buttonSize - controlGap - switchWidth - nativeGap)}px`;
    button.style.top = `${Math.max(8, rect.top + (rect.height - buttonSize) / 2)}px`;
    button.style.right = '';
    button.style.bottom = '';
  }

  function findSidebarLabel(text) {
    if (uiTickCache?.sidebarLabels?.has(text)) return uiTickCache.sidebarLabels.get(text);
    const label = findSidebarLabelUncached(text);
    if (uiTickCache) {
      if (!uiTickCache.sidebarLabels) uiTickCache.sidebarLabels = new Map();
      uiTickCache.sidebarLabels.set(text, label);
    }
    return label;
  }

  function findSidebarLabelUncached(text) {
    const maxLeft = Math.min(620, window.innerWidth * 0.4);
    return Array.from(document.querySelectorAll('a, button, span, div, p'))
      .filter((node) => {
        if (node.id === PROMPT_BUTTON_ID || !isVisible(node)) return false;
        if ((node.textContent || '').trim() !== text) return false;
        const rect = node.getBoundingClientRect();
        return rect.left >= 0 && rect.left < maxLeft && rect.top >= 70 && rect.top < 620 && rect.height <= 72;
      })
      .sort((a, b) => a.children.length - b.children.length)[0] || null;
  }

  function childUnderAncestor(node, ancestor) {
    let branch = node;
    while (branch?.parentElement && branch.parentElement !== ancestor) {
      branch = branch.parentElement;
    }
    return branch?.parentElement === ancestor ? branch : null;
  }

  function findSidebarPromptMount() {
    const promptsLabel = findSidebarLabel('Prompts');
    const modelGuideLabel = findSidebarLabel('Model Guide');
    if (!promptsLabel || !modelGuideLabel) return null;

    const promptsRect = promptsLabel.getBoundingClientRect();
    const modelGuideRect = modelGuideLabel.getBoundingClientRect();
    if (promptsRect.top >= modelGuideRect.top || modelGuideRect.top - promptsRect.bottom > 120) return null;

    let commonParent = promptsLabel.parentElement;
    while (commonParent && commonParent !== document.body && !commonParent.contains(modelGuideLabel)) {
      commonParent = commonParent.parentElement;
    }
    if (!commonParent || commonParent === document.body || commonParent === document.documentElement) return null;

    const promptsItem = childUnderAncestor(promptsLabel, commonParent);
    const modelGuideItem = childUnderAncestor(modelGuideLabel, commonParent);
    if (!promptsItem || !modelGuideItem || promptsItem === modelGuideItem) return null;

    const commonRect = commonParent.getBoundingClientRect();
    const maxRight = Math.min(700, window.innerWidth * 0.46);
    if (commonRect.left > 80 || commonRect.right > maxRight) return null;

    return { commonParent, promptsItem, modelGuideItem, promptsLabel };
  }

  function findSidebarItemIcon(item, label) {
    const labelRect = label.getBoundingClientRect();
    return Array.from(item.querySelectorAll('*'))
      .filter((node) => {
        if (node === label || !isVisible(node)) return false;
        const rect = node.getBoundingClientRect();
        return rect.right <= labelRect.left && rect.width >= 8 && rect.width <= 40 && rect.height >= 8 && rect.height <= 40;
      })
      .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0] || null;
  }

  function applySidebarPromptStyle(button, mount) {
    const itemRect = mount.promptsItem.getBoundingClientRect();
    const itemStyle = getComputedStyle(mount.promptsItem);
    const labelStyle = getComputedStyle(mount.promptsLabel);
    const nativeIcon = findSidebarItemIcon(mount.promptsItem, mount.promptsLabel);
    const launcherIcon = button.querySelector('.elm-mf-launcher-icon');

    button.style.height = `${itemRect.height}px`;
    button.style.minHeight = `${itemRect.height}px`;
    button.style.paddingTop = itemStyle.paddingTop;
    button.style.paddingRight = itemStyle.paddingRight;
    button.style.paddingBottom = itemStyle.paddingBottom;
    button.style.paddingLeft = itemStyle.paddingLeft;
    button.style.borderRadius = itemStyle.borderRadius;
    button.style.fontFamily = labelStyle.fontFamily;
    button.style.fontSize = labelStyle.fontSize;
    button.style.fontWeight = labelStyle.fontWeight;
    button.style.lineHeight = labelStyle.lineHeight;
    button.style.letterSpacing = labelStyle.letterSpacing;
    button.style.color = labelStyle.color;

    if (nativeIcon && launcherIcon) {
      const iconRect = nativeIcon.getBoundingClientRect();
      const labelRect = mount.promptsLabel.getBoundingClientRect();
      button.style.paddingLeft = `${Math.max(0, iconRect.left - itemRect.left)}px`;
      button.style.gap = `${Math.max(6, labelRect.left - iconRect.right)}px`;
      launcherIcon.style.width = `${iconRect.width}px`;
      launcherIcon.style.height = `${iconRect.height}px`;
    }
  }

  function clearSidebarPromptStyle(button) {
    button.classList.remove('elm-mf-sidebar', 'elm-mf-hidden');
    [
      'height', 'min-height', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
      'border-radius', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing',
      'color', 'gap', 'width', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left'
    ].forEach((property) => button.style.removeProperty(property));

    const launcherIcon = button.querySelector('.elm-mf-launcher-icon');
    launcherIcon?.style.removeProperty('width');
    launcherIcon?.style.removeProperty('height');
  }

  function placePromptButton(button) {
    const sidebarMount = findSidebarPromptMount();
    clearSidebarPromptStyle(button);

    if (sidebarMount) {
      button.classList.remove('elm-mf-fallback', 'elm-mf-compact');
      button.classList.add('elm-mf-sidebar');
      button.style.left = '';
      button.style.top = '';
      button.style.right = '';
      button.style.bottom = '';
      if (button.parentElement !== sidebarMount.commonParent || button.nextSibling !== sidebarMount.modelGuideItem) {
        sidebarMount.commonParent.insertBefore(button, sidebarMount.modelGuideItem);
      }
      applySidebarPromptStyle(button, sidebarMount);
      return;
    }

    button.classList.remove('elm-mf-fallback', 'elm-mf-compact');
    button.classList.add('elm-mf-hidden');
    button.style.left = '';
    button.style.top = '';
    button.style.right = '';
    button.style.bottom = '';
    if (button.parentElement !== document.body) document.body.appendChild(button);
  }

  function updateFixerToggle(toggle) {
    const enabled = isFixerEnabled();
    const mode = enabled ? 'full' : 'off';
    const degraded = fullDegraded && enabled;
    const checked = enabled ? 'true' : 'false';
    const label = enabled ? 'ELM Math Fixer on' : 'ELM Math Fixer off';
    const title = enabled
      ? 'Math Fixer is on. Click to restore original page.'
      : 'Math Fixer is off. Click to fix math rendering.';

    if (toggle.getAttribute('aria-checked') !== checked) toggle.setAttribute('aria-checked', checked);
    if (toggle.getAttribute('aria-label') !== label) toggle.setAttribute('aria-label', label);
    if (toggle.dataset.enabled !== checked) toggle.dataset.enabled = checked;
    if (toggle.dataset.mode !== mode) toggle.dataset.mode = mode;
    if (toggle.dataset.degraded !== String(degraded)) toggle.dataset.degraded = String(degraded);
    if (toggle.title !== title) toggle.title = title;
  }

  function positionCompactFixerToggle(toggle) {
    if (toggle.parentElement !== document.body) document.body.appendChild(toggle);
    toggle.classList.add('elm-mf-fallback', 'elm-mf-compact');

    const leftmost = getLeftmostTopBarControl();
    const size = 42;
    const gap = 14;

    if (leftmost) {
      const anchorRect = updateCompactAnchor(leftmost);
      if (!anchorRect) return;
      const rect = anchorRect;
      toggle.style.left = `${Math.max(8, rect.left - size - gap)}px`;
      toggle.style.top = `${Math.max(8, rect.top + (rect.height - size) / 2)}px`;
      toggle.style.right = '';
    } else {
      toggle.style.left = '';
      toggle.style.top = '22px';
      toggle.style.right = '30px';
    }
    toggle.style.bottom = '';
  }

  function isToggleMisdocked(toggle) {
    return Boolean(toggle?.isConnected && toggle.closest?.(CONTENT_EXCLUDE_SELECTOR));
  }

  function isToggleDocked(toggle) {
    if (isToggleMisdocked(toggle)) return false;
    return Boolean(
      toggle?.isConnected &&
      toggle.parentElement !== document.body &&
      !toggle.classList.contains('elm-mf-fallback')
    );
  }

  function placeFixerToggle(toggle) {
    // Self-heal a previously misdocked switch: if an older version inserted it
    // into body content, undock it now so this tick re-docks or falls back.
    if (isToggleMisdocked(toggle)) {
      document.body.appendChild(toggle);
    }
    const leftmost = getLeftmostTopBarControl();
    // Defensive: a top bar anchor must never live inside body content. Treat
    // it as missing so the switch falls back instead of docking into prose.
    const usableLeftmost = leftmost && !isContentControl(leftmost) ? leftmost : null;
    const leftmostRect = usableLeftmost?.getBoundingClientRect();
    if (leftmostRect && isInTopBarRegion(leftmostRect)) {
      if (isAnchorCoveredByOverlay(leftmostRect)) {
        // The whole anchor row is covered by an overlay. An already docked
        // switch stays put so the overlay hides it like ELM's own controls;
        // only a switch that is not docked yet falls back to compact mode.
        // isConnected is required: a freshly created (detached) toggle must
        // never take this path, or it would return before ever being inserted.
        if (isToggleDocked(toggle)) return;
      } else {
        toggle.classList.remove('elm-mf-fallback', 'elm-mf-compact');
        toggle.style.left = '';
        toggle.style.top = '';
        toggle.style.right = '';
        toggle.style.bottom = '';
        const parent = usableLeftmost.parentElement;
        if (toggle.parentElement !== parent || toggle.nextSibling !== usableLeftmost) {
          parent.insertBefore(toggle, usableLeftmost);
        }
        return;
      }
    } else {
      // No usable top-bar anchor (transient re-render, e.g. streaming
      // send->stop swap). Keep an already-docked switch in place instead of
      // bouncing it to compact fallback; only undocked switches fall back.
      if (isToggleDocked(toggle)) return;
    }
    positionCompactFixerToggle(toggle);
  }

  function ensureFixerToggle(promptButton) {
    let toggle = document.getElementById(FIXER_TOGGLE_ID);
    if (!toggle) {
      toggle = document.createElement('button');
      toggle.id = FIXER_TOGGLE_ID;
      toggle.type = 'button';
      toggle.setAttribute('role', 'switch');

      const label = document.createElement('span');
      label.className = 'elm-mf-switch-label';
      label.textContent = 'Fixer';
      const track = document.createElement('span');
      track.className = 'elm-mf-switch-track';
      track.setAttribute('aria-hidden', 'true');
      const thumb = document.createElement('span');
      thumb.className = 'elm-mf-switch-thumb';
      const powerIcon = document.createElement('span');
      powerIcon.className = 'elm-mf-power-icon';
      powerIcon.setAttribute('aria-hidden', 'true');
      powerIcon.textContent = '\u23fb';
      track.appendChild(thumb);
      toggle.appendChild(label);
      toggle.appendChild(track);
      toggle.appendChild(powerIcon);

      toggle.addEventListener('click', (event) => {
        // Alt+click opens diagnostics without toggling Fixer state.
        if (event.altKey) {
          event.preventDefault();
          event.stopPropagation();
          toggleDevPanel();
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        toggleFixerEnabled(!isFixerEnabled());
      });
    }

    updateFixerToggle(toggle);
    syncElmAccentColor(promptButton, toggle);
    syncFixerToggleFont(toggle);
    placeFixerToggle(toggle);
  }

  function toggleFixerEnabled(enabled) {
    const toggle = document.getElementById(FIXER_TOGGLE_ID);
    // Invalidate any in-flight scroll restores from a previous click so
    // rapid toggles cannot interleave rAF corrections out of order.
    clearUserScrollWatcher();
    MATH_REPAIR.cancelPendingRestores?.();
    const clickToken = ++toggleScrollToken;
    const wasEnabled = isFixerEnabled();
    const fromKey = wasEnabled ? 'on' : 'off';
    const toKey = enabled ? 'on' : 'off';
    let targetMemorySnapshot = null;
    if (
      isMemoryContextValid(toggleScrollMemory) &&
      matchesScrollerSnapshot(toggleScrollMemory[fromKey]) &&
      Array.isArray(toggleScrollMemory[toKey]) &&
      toggleScrollMemory[toKey].length > 0
    ) {
      targetMemorySnapshot = toggleScrollMemory[toKey];
    } else {
      toggleScrollMemory = null;
    }

    setFixerEnabled(enabled);
    if (toggle) updateFixerToggle(toggle);
    // Click-time scroller snapshot for the deferred-fire guard below.
    const clickSnap = snapshotClickScrollers();
    const scrollWatch = startUserScrollWatcher(clickToken);
    const applyTargetPosition = (saved) => {
      if (targetMemorySnapshot) applyScrollerSnapshot(targetMemorySnapshot);
      else MATH_REPAIR.restoreScrollAnchor?.(saved);
    };
    // Repaired formulas take different space than raw text, so capture a
    // content anchor at click time and restore the viewport after the
    // transition completes. Only the explicit switch does this —
    // background scans must never fight the user's scrolling.
    // During active streaming the content work waits for quiet (silent
    // gate, no UI change); the state flip above is already instant.
    const doApplyRepairs = () => {
      if (clickToken !== toggleScrollToken) {
        scrollWatch.stop();
        return;
      }
      const runScan = () => globalThis.ELMMathFixerRuntime?.scan([document], true, { rawForce: 'auto' });
      if (scrollWatch.wasInteracted() || userScrolledSinceClick(clickSnap)) {
        toggleScrollMemory = null;
        scrollWatch.stop();
        runScan();
        return;
      }
      requestAnimationFrame(() => {
        if (clickToken !== toggleScrollToken) {
          scrollWatch.stop();
          return;
        }
        if (scrollWatch.wasInteracted() || userScrolledSinceClick(clickSnap)) {
          toggleScrollMemory = null;
          scrollWatch.stop();
          runScan();
          return;
        }
        const saved = MATH_REPAIR.captureScrollAnchor?.();
        if (!targetMemorySnapshot && saved) recordToggleMemory(fromKey, saved);
        const verifyOpts = {
          restoreFn: () => applyTargetPosition(saved),
          onSettled: () => recordToggleMemory(toKey, saved)
        };
        const maybePromise = runScan();
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(() => {
            if (clickToken !== toggleScrollToken || !saved || scrollWatch.wasInteracted()) {
              scrollWatch.stop();
              return;
            }
            // Apply right when Full completes (before paint) and confirm on rAF.
            applyTargetPosition(saved);
            recordToggleMemory(toKey, saved);
            requestAnimationFrame(() => {
              if (clickToken !== toggleScrollToken || scrollWatch.wasInteracted()) {
                scrollWatch.stop();
                return;
              }
              applyTargetPosition(saved);
              recordToggleMemory(toKey, saved);
              scheduleSettledScrollVerify(saved, clickToken, scrollWatch, verifyOpts);
            });
          }, () => scrollWatch.stop());
          return;
        }
        if (saved) requestAnimationFrame(() => {
          if (clickToken !== toggleScrollToken || scrollWatch.wasInteracted()) {
            scrollWatch.stop();
            return;
          }
          applyTargetPosition(saved);
          recordToggleMemory(toKey, saved);
          scheduleSettledScrollVerify(saved, clickToken, scrollWatch, verifyOpts);
        });
        else scrollWatch.stop();
      });
    };
    const doRestoreOriginal = () => {
      if (clickToken !== toggleScrollToken) {
        scrollWatch.stop();
        return;
      }
      // Toggle-initiated restores run unobserved (see
      // runtime.runUnobserved): they shuffle original plain nodes that no
      // filter can tell apart from genuine edits, and must not feed the
      // streaming quiet gate.
      const runtime = globalThis.ELMMathFixerRuntime;
      const restore = (options) => {
        const run = () => {
          try {
            removeUserCopyButtons();
          } catch {
            // Best-effort copy-button cleanup.
          }
          try {
            FULL_REPAIR?.restoreAllFull?.();
          } catch {
            // Full teardown is best-effort; fast restore still runs.
          }
          const result = restoreAllRescuedMath(options);
          if (options?.savedScroll) {
            MATH_REPAIR.restoreScrollAnchor?.(options.savedScroll);
          }
          return result;
        };
        return (typeof runtime?.runUnobserved === 'function'
          ? runtime.runUnobserved(run)
          : run());
      };
      if (scrollWatch.wasInteracted() || userScrolledSinceClick(clickSnap)) {
        toggleScrollMemory = null;
        scrollWatch.stop();
        restore();
        return;
      }
      // Capture BEFORE restoreAllFull() dismantles .elm-math-full-doc so the
      // anchor reflects the pre-toggle viewport rather than post-teardown drift.
      const saved = MATH_REPAIR.captureScrollAnchor?.();
      if (!targetMemorySnapshot && saved) recordToggleMemory(fromKey, saved);
      const verifyOpts = {
        restoreFn: () => applyTargetPosition(saved),
        onSettled: () => recordToggleMemory(toKey, saved)
      };
      if (targetMemorySnapshot) {
        restore({ preserveScroll: false });
        applyScrollerSnapshot(targetMemorySnapshot);
        recordToggleMemory(toKey, saved);
        requestAnimationFrame(() => {
          if (clickToken !== toggleScrollToken || scrollWatch.wasInteracted()) {
            scrollWatch.stop();
            return;
          }
          applyScrollerSnapshot(targetMemorySnapshot);
          recordToggleMemory(toKey, saved);
          scheduleSettledScrollVerify(saved, clickToken, scrollWatch, verifyOpts);
        });
        return;
      }
      restore({
        preserveScroll: Boolean(saved),
        savedScroll: saved,
        onComplete: () => {
          if (clickToken !== toggleScrollToken || scrollWatch.wasInteracted()) {
            scrollWatch.stop();
            return;
          }
          recordToggleMemory(toKey, saved);
          scheduleSettledScrollVerify(saved, clickToken, scrollWatch, verifyOpts);
        }
      });
      if (saved) recordToggleMemory(toKey, saved);
      else scrollWatch.stop();
    };
    const runWhenQuiet = globalThis.ELMMathFixerRuntime?.runWhenMathQuiet;
    const apply = enabled ? doApplyRepairs : doRestoreOriginal;
    if (typeof runWhenQuiet === 'function') {
      // Already quiet => runs synchronously, preserving existing timing.
      runWhenQuiet.call(globalThis.ELMMathFixerRuntime, apply);
    } else {
      apply();
    }
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();

    try {
      document.execCommand('copy');
    } finally {
      textarea.remove();
    }
  }

  function extractKatexTex(katexEl) {
    if (!katexEl) return '';
    const ann = katexEl.querySelector?.('annotation[encoding="application/x-tex"]');
    if (ann && ann.textContent) return ann.textContent;
    return katexEl.dataset?.copytexLatex || '';
  }

  function formatCopiedTex(tex, isDisplay) {
    const trimmed = String(tex || '').trim();
    if (!trimmed) return '';
    if (/^\$\$[\s\S]+\$\$$/.test(trimmed) || /^\$(?!\$)[\s\S]+\$$/.test(trimmed)) return trimmed;
    return isDisplay ? `$$${trimmed}$$` : `$${trimmed}$`;
  }

  function replaceKatexWithTex(root) {
    if (!root) return 0;
    root.querySelectorAll?.(HIDDEN_COPY_BACKUP_SELECTOR).forEach((node) => node.remove());
    let replaced = 0;
    const nodes = Array.from(root.querySelectorAll?.('.katex-display, .katex') || []).filter(
      (el) => !el.parentElement?.closest?.('.katex, .katex-display')
    );
    for (const el of nodes) {
      const isDisplay = el.classList.contains('katex-display') ||
        Boolean(el.closest?.('.elm-math-full-block, .elm-math-rescued-block'));
      const tex = formatCopiedTex(extractKatexTex(el), isDisplay);
      if (!tex) continue;
      el.replaceWith(document.createTextNode(tex));
      replaced++;
    }
    return replaced;
  }

  const COPY_BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL', 'TABLE', 'HR']);

  function serializeFragmentToPlainText(root) {
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        parts.push(node.nodeValue || '');
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BUTTON' || node.hidden || node.classList?.contains(USER_COPY_BUTTON_CLASS)) {
        return;
      }
      if (tag === 'BR') {
        parts.push('\n');
        return;
      }
      if (tag === 'PRE') {
        parts.push('\n\n', node.textContent || '', '\n\n');
        return;
      }
      if (tag === 'TR') {
        const cells = Array.from(node.children || []).filter((c) => c.tagName === 'TD' || c.tagName === 'TH');
        const cellTexts = cells.map((cell) => serializeFragmentToPlainText(cell).replace(/\n+/g, ' ').trim());
        parts.push('\n', cellTexts.join('\t'), '\n');
        return;
      }
      if (tag === 'LI') {
        parts.push('\n');
        for (let child = node.firstChild; child; child = child.nextSibling) walk(child);
        parts.push('\n');
        return;
      }
      const isBlock = node !== root && COPY_BLOCK_TAGS.has(tag);
      if (isBlock) parts.push('\n\n');
      for (let child = node.firstChild; child; child = child.nextSibling) walk(child);
      if (isBlock) parts.push('\n\n');
    };
    walk(root);
    return parts
      .join('')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\n+|\n+$/g, '');
  }

  function isEditableElement(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    return Boolean(el?.closest?.('input, textarea, [contenteditable="true"], [contenteditable=""]'));
  }

  function onDocumentCopy(event) {
    if (!isFixerEnabled()) return;
    if (!event?.clipboardData) return;
    if (isEditableElement(document.activeElement)) return;
    const sel = globalThis.getSelection?.();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    if (isEditableElement(sel.anchorNode)) return;

    let katexCount = 0;
    const plainParts = [];
    const htmlParts = [];

    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      const commonEl = range.commonAncestorContainer?.nodeType === 1
        ? range.commonAncestorContainer
        : range.commonAncestorContainer?.parentElement;
      const singleKatex = commonEl?.closest?.('.katex-display, .katex');
      if (singleKatex) {
        const outer = singleKatex.closest('.katex-display') || singleKatex;
        const isDisplay = outer.classList.contains('katex-display') ||
          Boolean(outer.closest('.elm-math-full-block, .elm-math-rescued-block'));
        const tex = formatCopiedTex(extractKatexTex(outer), isDisplay);
        if (tex) {
          katexCount++;
          plainParts.push(tex);
          const span = document.createElement('span');
          span.textContent = tex;
          htmlParts.push(span.outerHTML);
          continue;
        }
      }

      const expanded = range.cloneRange();
      const startEl = expanded.startContainer?.nodeType === 1
        ? expanded.startContainer
        : expanded.startContainer?.parentElement;
      const startKatex = startEl?.closest?.('.katex-display, .katex');
      if (startKatex) expanded.setStartBefore(startKatex.closest('.katex-display') || startKatex);

      const endEl = expanded.endContainer?.nodeType === 1
        ? expanded.endContainer
        : expanded.endContainer?.parentElement;
      const endKatex = endEl?.closest?.('.katex-display, .katex');
      if (endKatex) expanded.setEndAfter(endKatex.closest('.katex-display') || endKatex);

      const wrapper = document.createElement('div');
      wrapper.appendChild(expanded.cloneContents());
      const replaced = replaceKatexWithTex(wrapper);
      katexCount += replaced;
      plainParts.push(serializeFragmentToPlainText(wrapper));
      htmlParts.push(wrapper.innerHTML);
    }

    if (katexCount === 0) return;
    const plainText = plainParts.filter((s) => s.length > 0).join('\n');
    event.clipboardData.setData('text/plain', plainText);
    event.clipboardData.setData('text/html', htmlParts.join(''));
    event.preventDefault();
  }

  document.addEventListener('copy', onDocumentCopy);

  function createSvgIcon(paths, strokeWidth = '1.8') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', strokeWidth);
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const def of paths) {
      const el = document.createElementNS('http://www.w3.org/2000/svg', def.tag);
      for (const [k, v] of Object.entries(def.attrs)) el.setAttribute(k, v);
      svg.appendChild(el);
    }
    return svg;
  }

  function createCopyIconSvg() {
    return createSvgIcon([
      { tag: 'rect', attrs: { x: '9', y: '9', width: '13', height: '13', rx: '2', ry: '2' } },
      { tag: 'path', attrs: { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' } }
    ]);
  }

  function createCheckIconSvg() {
    return createSvgIcon([
      { tag: 'polyline', attrs: { points: '20 6 9 17 4 12' } }
    ], '2.2');
  }

  async function resolveUserPromptRaw(responseEl, markdownEl) {
    const RAW = globalThis.ELMMathFixerRaw || null;
    const id = responseEl?.id || '';
    const lookup = () => {
      if (id && typeof RAW?.getRawById === 'function') {
        const byId = RAW.getRawById(id);
        if (typeof byId === 'string') return byId;
      }
      if (markdownEl && typeof RAW?.getRawForContainer === 'function') {
        const byDom = RAW.getRawForContainer(markdownEl);
        if (typeof byDom === 'string') return byDom;
      }
      return null;
    };

    let raw = lookup();
    if (raw !== null) return raw;

    if (typeof RAW?.ensureRaw === 'function') {
      try {
        await RAW.ensureRaw({ force: false });
        raw = lookup();
        if (raw !== null) return raw;
        await RAW.ensureRaw({ force: true });
        raw = lookup();
        if (raw !== null) return raw;
      } catch {
        // Offline/network errors fall through to DOM serialization.
      }
    }

    if (!markdownEl) return '';
    const holder = markdownEl.querySelector?.(':scope > .elm-math-full-original');
    const wrapper = document.createElement('div');
    if (holder) {
      for (let child = holder.firstChild; child; child = child.nextSibling) {
        wrapper.appendChild(child.cloneNode(true));
      }
    } else {
      wrapper.appendChild(markdownEl.cloneNode(true));
    }
    replaceKatexWithTex(wrapper);
    return serializeFragmentToPlainText(wrapper);
  }

  function setUserCopyButtonFeedback(button, copied) {
    button.replaceChildren(copied ? createCheckIconSvg() : createCopyIconSvg());
    if (copied) {
      button.dataset.copied = 'true';
      button.title = 'Copied';
      button.setAttribute('aria-label', 'Copied original prompt');
    } else {
      delete button.dataset.copied;
      button.title = 'Copy original prompt';
      button.setAttribute('aria-label', 'Copy original prompt');
    }
  }

  function isSystemNoticeResponse(responseEl, userBox) {
    const text = (userBox?.textContent || '').trim();
    if (/^Selected documents changed to /i.test(text)) return true;
    const iconLabels = [];
    responseEl?.querySelectorAll?.('.response-icon [aria-label], .response-icon [svgarialabel], .response-icon title').forEach((el) => {
      const a = el.getAttribute?.('aria-label');
      const s = el.getAttribute?.('svgarialabel');
      const t = el.tagName?.toUpperCase() === 'TITLE' ? el.textContent : '';
      if (a) iconLabels.push(a);
      if (s) iconLabels.push(s);
      if (t) iconLabels.push(t);
    });
    if (iconLabels.some((label) => /\b(?:info|information|system|notice)\b/i.test(label) && !/\b(?:human|user|subject|person|avatar)\b/i.test(label))) {
      return true;
    }
    return false;
  }

  function removeUserCopyButtons() {
    document.querySelectorAll(`.${USER_COPY_SLOT_CLASS}, .${USER_COPY_BUTTON_CLASS}`).forEach((el) => el.remove());
  }

  function ensureUserCopyButtons() {
    if (!isFixerEnabled()) {
      removeUserCopyButtons();
      return;
    }
    const userBoxes = document.querySelectorAll('.markdown-user');
    userBoxes.forEach((userBox) => {
      const responseEl = userBox.closest('.response');
      if (isSystemNoticeResponse(responseEl, userBox)) return;
      const container = userBox.closest('.markdown-container') || userBox.parentElement;
      if (!container) return;

      let slot = Array.from(container.children).find((el) => el.classList?.contains(USER_COPY_SLOT_CLASS)) || null;
      if (!slot) {
        slot = document.createElement('div');
        slot.className = USER_COPY_SLOT_CLASS;
        userBox.after(slot);
      }

      if (slot.querySelector(`.${USER_COPY_BUTTON_CLASS}`)) return;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = USER_COPY_BUTTON_CLASS;
      setUserCopyButtonFeedback(btn, false);

      let feedbackTimer = null;
      btn.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const markdownEl = userBox.querySelector('markdown, .markdown-container, .message-content') || userBox;
        try {
          const raw = await resolveUserPromptRaw(responseEl, markdownEl);
          await copyText(raw);
          setUserCopyButtonFeedback(btn, true);
          clearTimeout(feedbackTimer);
          feedbackTimer = setTimeout(() => {
            setUserCopyButtonFeedback(btn, false);
          }, 1600);
        } catch (error) {
          warn('failed to copy user prompt:', error);
        }
      });

      slot.appendChild(btn);
    });
  }

  function positionPromptPanel(panel, button) {
    const rect = button.getBoundingClientRect();
    const margin = 12;
    // The dev panel is wider than the prompt panel: measure the actual box
    // (callers position after unhiding) instead of assuming prompt width.
    const measuredWidth = panel.getBoundingClientRect?.().width || 0;
    const panelWidth = Math.min(measuredWidth > 0 ? measuredWidth : 420, window.innerWidth - 32);
    const estimatedHeight = Math.min(520, panel.scrollHeight || 420);

    if (button.classList.contains('elm-mf-sidebar')) {
      const left = Math.max(16, Math.min(rect.right + margin, window.innerWidth - panelWidth - 16));
      const top = Math.max(16, Math.min(rect.top, window.innerHeight - estimatedHeight - 16));
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      return;
    }

    const left = Math.max(16, Math.min(rect.right - panelWidth, window.innerWidth - panelWidth - 16));
    panel.style.left = `${left}px`;
    const top = rect.top - estimatedHeight - margin;
    panel.style.top = `${top > 16 ? top : rect.bottom + margin}px`;
  }

  function buildPromptPanel(button) {
    const oldPanel = document.getElementById(PROMPT_PANEL_ID);
    if (oldPanel) oldPanel.remove();

    const panel = document.createElement('div');
    panel.id = PROMPT_PANEL_ID;
    panel.hidden = true;

    const title = document.createElement('div');
    title.className = 'elm-mf-panel-title';
    title.textContent = 'Fixer Prompts';

    const closeButton = document.createElement('button');
    closeButton.className = 'elm-mf-close';
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Close prompt panel');
    closeButton.textContent = '\u00d7';
    closeButton.addEventListener('click', () => {
      panel.hidden = true;
    });
    title.appendChild(closeButton);
    panel.appendChild(title);

    const help = document.createElement('div');
    help.className = 'elm-mf-help';
    help.textContent = 'Copy a prompt, then open Prompts in the left-hand Tools sidebar, add a new prompt, paste it, and save. For best results, use the Math Rendering Fix prompt alongside the extension, although it is not required.';
    panel.appendChild(help);

    PROMPT_GROUPS.forEach((group) => {
      const item = document.createElement('div');
      item.className = 'elm-mf-prompt';

      const itemTitle = document.createElement('div');
      itemTitle.className = 'elm-mf-prompt-title';
      itemTitle.textContent = group.title;

      const description = document.createElement('div');
      description.className = 'elm-mf-prompt-desc';
      description.textContent = group.description;

      const actions = document.createElement('div');
      actions.className = 'elm-mf-actions';

      group.prompts.forEach((prompt) => {
        const copyButton = document.createElement('button');
        copyButton.className = 'elm-mf-copy';
        copyButton.type = 'button';
        copyButton.textContent = prompt.label;
        copyButton.addEventListener('click', async () => {
          const original = copyButton.textContent;
          try {
            await copyText(prompt.text);
            copyButton.textContent = 'Copied';
          } catch (error) {
            warn('failed to copy prompt:', error);
            copyButton.textContent = 'Copy failed';
          } finally {
            window.setTimeout(() => {
              copyButton.textContent = original;
            }, 1600);
          }
        });
        actions.appendChild(copyButton);
      });

      item.appendChild(itemTitle);
      item.appendChild(description);
      item.appendChild(actions);
      panel.appendChild(item);
    });

    document.body.appendChild(panel);

    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      panel.hidden = false;
      positionPromptPanel(panel, button);
    });
  }

  function ensurePromptLauncher() {
    if (!document.body) return;
    uiTickCache = {};
    try {
      ensurePromptLauncherUncached();
    } finally {
      uiTickCache = null;
    }
  }

  function ensurePromptLauncherUncached() {
    const hasElmChatUi = document.querySelector(CONTAINER_SELECTOR) ||
      findSidebarLabel('Prompts') ||
      getChatInputRect();
    if (!hasElmChatUi) return;

    let button = document.getElementById(PROMPT_BUTTON_ID);
    if (!button) {
      button = document.createElement('button');
      button.id = PROMPT_BUTTON_ID;
      button.type = 'button';
      button.title = 'Fixer Prompts';
      button.setAttribute('aria-label', 'Fixer Prompts');

      const icon = document.createElement('span');
      icon.className = 'elm-mf-launcher-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = 'fx';

      const label = document.createElement('span');
      label.className = 'elm-mf-launcher-label';
      label.textContent = 'Fixer Prompts';

      button.appendChild(icon);
      button.appendChild(label);
      buildPromptPanel(button);
    }

    placePromptButton(button);
    ensureFixerToggle(button);
    ensureUserCopyButtons();
    if (!devAutoOpened && isDevEnabled()) {
      devAutoOpened = true;
      try {
        toggleDevPanel(true);
      } catch (error) {
        warn('dev panel auto-open failed:', error);
      }
    }
  }

  let layoutTimer = null;

  window.addEventListener('resize', () => {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => {
      ensurePromptLauncher();
      const button = document.getElementById(PROMPT_BUTTON_ID);
      const panel = document.getElementById(PROMPT_PANEL_ID);
      if (button && panel && !panel.hidden) positionPromptPanel(panel, button);
    }, 120);
  });

  let devAutoOpened = false;

  const DEV_REASONS = {
    'sticky': 'sticky hit',
    'aligned': 'paired >=50',
    'aligned-weak': 'paired 30-50 (order-backed)',
    'legacy-single': 'paired >=50 (single)',
    'no-candidate': 'miss: no signal',
    'unknown': 'miss: unknown'
  };

  const DEV_ENGINES = {
    'doc': 'doc rebuild',
    'gaps': 'gap patch',
    'gaps-partial': 'gap patch + fast',
    'fast': 'fast',
    'fast-foreign': 'fast (foreign chrome)',
    'fast-no-anchors': 'fast (no anchors)',
    'fast-gaps-noop': 'fast (gaps skipped)',
    'fast-fallback': 'fast (gap threw)'
  };

  function isDevEnabled() {
    try {
      return localStorage.getItem(DEV_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  function collectDevReport() {
    let version = null;
    let katexVersion = null;
    let pairing = null;
    let scan = null;
    try {
      const manifest = globalThis.chrome && globalThis.chrome.runtime && globalThis.chrome.runtime.getManifest
        ? globalThis.chrome.runtime.getManifest()
        : null;
      version = (manifest && manifest.version) || null;
    } catch {
      version = null;
    }
    try {
      katexVersion = (globalThis.katex && globalThis.katex.version) || null;
    } catch {
      katexVersion = null;
    }
    try {
      pairing = globalThis.ELMMathFixerRaw && globalThis.ELMMathFixerRaw.getPairingReport
        ? globalThis.ELMMathFixerRaw.getPairingReport()
        : null;
    } catch {
      pairing = null;
    }
    try {
      scan = globalThis.ELMMathFixerRuntime && globalThis.ELMMathFixerRuntime.getScanReport
        ? globalThis.ELMMathFixerRuntime.getScanReport()
        : null;
    } catch {
      scan = null;
    }
    return { mode: getFixerMode(), version, katexVersion, pairing, scan };
  }

  function devEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function devSection(panel, title) {
    const head = devEl('div', 'elm-mf-prompt-title', title);
    panel.appendChild(head);
  }

  function devLine(parent, label, value) {
    const div = devEl('div', 'elm-mf-prompt-desc');
    const bold = devEl('strong', null, label + ': ');
    div.appendChild(bold);
    div.appendChild(document.createTextNode(value === null || value === undefined ? 'n/a' : String(value)));
    parent.appendChild(div);
  }

  function devTable(headers, rows) {
    const table = devEl('table', 'elm-mf-devtable');
    const thead = devEl('thead');
    const headRow = devEl('tr');
    headers.forEach((header) => {
      headRow.appendChild(devEl('th', null, header));
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = devEl('tbody');
    rows.forEach((cells) => {
      const row = devEl('tr');
      cells.forEach((cell) => {
        row.appendChild(devEl('td', null, cell));
      });
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
    return table;
  }

  function devAge(at) {
    if (!at) return 'n/a';
    const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
    return seconds + 's ago';
  }

  function devReasonLabel(reason) {
    if (!reason) return 'miss: unknown';
    if (reason in DEV_REASONS) return DEV_REASONS[reason];
    return reason;
  }

  function buildDevPanel() {
    const oldPanel = document.getElementById(DEV_PANEL_ID);
    if (oldPanel) oldPanel.remove();

    const panel = document.createElement('div');
    panel.id = DEV_PANEL_ID;
    panel.hidden = true;

    const title = devEl('div', 'elm-mf-panel-title', 'Fixer Diagnostics (dev)');
    const closeButton = document.createElement('button');
    closeButton.className = 'elm-mf-close';
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Close diagnostics panel');
    closeButton.textContent = '×';
    closeButton.addEventListener('click', () => {
      panel.hidden = true;
    });
    title.appendChild(closeButton);
    panel.appendChild(title);

    const help = devEl('div', 'elm-mf-help',
      'In-memory diagnostics. Alt+click toggles this panel. Force rescan may fetch raw text and repair the page. JSON includes chat identifiers and text previews; review before sharing.');
    panel.appendChild(help);

    const body = document.createElement('div');
    body.className = 'elm-mf-devbody';

    const actions = document.createElement('div');
    actions.className = 'elm-mf-actions';

    const refreshButton = document.createElement('button');
    refreshButton.className = 'elm-mf-copy';
    refreshButton.type = 'button';
    refreshButton.textContent = 'Refresh snapshot';
    refreshButton.addEventListener('click', () => {
      renderDevPanel(panel);
    });
    actions.appendChild(refreshButton);

    const rescanButton = document.createElement('button');
    rescanButton.className = 'elm-mf-copy';
    rescanButton.type = 'button';
    rescanButton.textContent = 'Force page rescan';
    rescanButton.addEventListener('click', () => {
      try {
        globalThis.ELMMathFixerRuntime?.scan?.([document], true, { rawForce: true });
      } catch (error) {
        warn('dev rescan failed:', error);
      }
      rescanButton.textContent = 'Scanning...';
      window.setTimeout(() => {
        rescanButton.textContent = 'Force page rescan';
        if (!panel.hidden) renderDevPanel(panel);
      }, 2500);
    });
    actions.appendChild(rescanButton);

    const copyButton = document.createElement('button');
    copyButton.className = 'elm-mf-copy';
    copyButton.type = 'button';
    copyButton.textContent = 'Copy JSON';
    copyButton.addEventListener('click', async () => {
      const original = copyButton.textContent;
      try {
        await copyText(JSON.stringify(collectDevReport(), null, 2));
        copyButton.textContent = 'Copied';
      } catch (error) {
        warn('failed to copy diagnostics:', error);
        copyButton.textContent = 'Copy failed';
      } finally {
        window.setTimeout(() => {
          copyButton.textContent = original;
        }, 1600);
      }
    });
    actions.appendChild(copyButton);
    // Actions first: the diagnostic body can grow taller than the viewport
    // (the panel scrolls), so the buttons stay reachable without scrolling.
    panel.appendChild(actions);
    panel.appendChild(body);

    document.body.appendChild(panel);
    return panel;
  }

  function renderDevPanel(panel) {
    const report = collectDevReport();
    const oldBody = panel.querySelector('.elm-mf-devbody');
    const body = document.createElement('div');
    body.className = 'elm-mf-devbody';
    if (oldBody) oldBody.replaceWith(body);
    else panel.appendChild(body);

    devSection(body, 'Mode');
    devLine(body, 'mode', report.mode);
    devLine(body, 'extension', report.version);
    devLine(body, 'katex', report.katexVersion);

    devSection(body, 'Raw fetch');
    const fetchMeta = report.pairing && report.pairing.fetch;
    if (!fetchMeta) {
      devLine(body, 'fetch', 'never attempted yet');
    } else {
      devLine(body, 'status', fetchMeta.status === null || fetchMeta.status === undefined ? 'n/a' : fetchMeta.status);
      devLine(body, 'shape', fetchMeta.shape);
      devLine(body, 'source', fetchMeta.source);
      devLine(body, 'error', fetchMeta.error);
      devLine(body, 'at', devAge(fetchMeta.at));
    }
    const cacheInfo = report.pairing && report.pairing.cache;
    if (!cacheInfo) {
      devLine(body, 'cache', 'empty (no raw text held)');
    } else {
      devLine(body, 'replies', cacheInfo.replies);
      devLine(body, 'cache key', cacheInfo.key);
      devLine(body, 'cache age', devAge(Date.now() - (cacheInfo.ageMs || 0)));
    }

    devSection(body, 'Pairing decisions');
    const decisions = (report.pairing && report.pairing.decisions) || [];
    if (decisions.length === 0) {
      devLine(body, 'decisions', 'none recorded yet (open after a scan runs)');
    } else {
      const paired = decisions.filter((d) => d.paired).length;
      devLine(body, 'paired', paired + '/' + decisions.length);
      body.appendChild(devTable(
        ['#', 'preview', 'reply', 'score', 'order', 'decision'],
        decisions.slice(0, 30).map((d, i) => [
          String(i + 1),
          d.preview || '',
          d.replyId === null || d.replyId === undefined ? '-' : String(d.replyId),
          String(Math.round(d.score || 0)),
          d.orderOk ? 'yes' : 'no',
          devReasonLabel(d.reason)
        ])
      ));
      if (decisions.length > 30) devLine(body, 'more', (decisions.length - 30) + ' rows omitted');
    }

    devSection(body, 'Last scan');
    const scan = report.scan;
    if (!scan) {
      devLine(body, 'scan', 'none recorded yet');
    } else {
      devLine(body, 'kind', scan.kind);
      devLine(body, 'mode', scan.mode);
      devLine(body, 'jobs', scan.jobs);
      devLine(body, 'degraded', scan.degraded === null || scan.degraded === undefined ? 'n/a (streaming)' : String(scan.degraded));
      devLine(body, 'at', devAge(scan.at));
      const rows = scan.decisions || [];
      if (rows.length > 0) {
        body.appendChild(devTable(
          ['preview', 'paired', 'engine', 'foreign'],
          rows.slice(0, 30).map((d) => [
            d.preview || '',
            d.paired ? 'yes' : 'no',
            (d.engine && DEV_ENGINES[d.engine]) || String(d.engine || ''),
            d.foreign ? 'yes' : 'no'
          ])
        ));
        if (rows.length > 30) devLine(body, 'more', (rows.length - 30) + ' rows omitted');
      }
    }
  }

  function toggleDevPanel(force) {
    let panel = document.getElementById(DEV_PANEL_ID);
    const show = force !== undefined ? force === true : !(panel && !panel.hidden);
    if (!show) {
      if (panel) panel.hidden = true;
      return;
    }
    if (!panel || !panel.isConnected) panel = buildDevPanel();
    renderDevPanel(panel);
    panel.hidden = false;
    const toggle = document.getElementById(FIXER_TOGGLE_ID);
    if (toggle) positionPromptPanel(panel, toggle);
  }


  globalThis.ELMMathFixerUI = {
    ensurePromptLauncher,
    isFixerEnabled,
    setFixerEnabled,
    getFixerMode,
    setFixerMode,
    setFullDegraded,
    toggleDevPanel,
    isDevEnabled,
    promptButtonId: PROMPT_BUTTON_ID,
    fixerToggleId: FIXER_TOGGLE_ID,
    devPanelId: DEV_PANEL_ID
  };

  log('UI module loaded');
})();
