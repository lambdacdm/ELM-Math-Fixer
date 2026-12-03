(function () {
  'use strict';

  const CONTAINER_SELECTOR = 'markdown, .markdown, .markdown-container, .response-ai, .message-content';
  const DEBUG = false;
  const PROMPT_BUTTON_ID = 'elm-math-fixer-prompt-button';
  const FIXER_TOGGLE_ID = 'elm-math-fixer-toggle';
  const WORKSPACE_ID = 'elm-math-fixer-workspace';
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
    if (!saved && !options.hasMemoryTarget) {
      scrollWatch?.stop?.();
      return;
    }
    const verifyUrl = options.url || location.href;
    const baseline = readScrollerTops(saved);
    const runtime = globalThis.ELMMathFixerRuntime;
    const runSettled = runtime?.runWhenScanSettled;
    const restoreFn = typeof options.restoreFn === 'function'
      ? options.restoreFn
      : () => MATH_REPAIR.restoreScrollAnchor?.(saved);
    const verify = () => {
      if (clickToken !== toggleScrollToken || location.href !== verifyUrl) {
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
      if (clickToken !== toggleScrollToken || location.href !== verifyUrl) {
        scrollWatch?.stop?.();
        return;
      }
      const fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
      const timeout = new Promise((resolve) => setTimeout(resolve, FONTS_READY_TIMEOUT_MS));
      Promise.race([fontsReady, timeout]).then(() => {
        if (clickToken !== toggleScrollToken || location.href !== verifyUrl) {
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
    if (control.id === PROMPT_BUTTON_ID || control.id === FIXER_TOGGLE_ID || control.id === WORKSPACE_ID || control.id === DEV_PANEL_ID) return true;
    return Boolean(control.closest?.(`#${PROMPT_BUTTON_ID}, #${FIXER_TOGGLE_ID}, #${WORKSPACE_ID}, #${DEV_PANEL_ID}`));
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
      [document.documentElement, promptButton, toggle].forEach((control) => {
        if (control?.style && control.style.getPropertyValue('--elm-mf-accent') !== accent) {
          control.style.setProperty('--elm-mf-accent', accent);
        }
      });
    }
  }

  function setStyleIfChanged(styleObj, prop, value) {
    if (styleObj[prop] !== value) styleObj[prop] = value;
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
      setStyleIfChanged(label.style, 'fontFamily', font.fontFamily);
      setStyleIfChanged(label.style, 'fontSize', font.fontSize);
      setStyleIfChanged(label.style, 'fontWeight', font.fontWeight);
      setStyleIfChanged(label.style, 'lineHeight', font.lineHeight);
      setStyleIfChanged(label.style, 'letterSpacing', font.letterSpacing);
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

  function findSidebarHoverPill(mount, nativeIcon) {
    const itemRect = mount.promptsItem.getBoundingClientRect();
    let candidate = mount.promptsLabel.closest?.('button, a, [role="button"]');
    if (candidate && candidate !== mount.promptsItem && mount.promptsItem.contains(candidate)) {
      const r = candidate.getBoundingClientRect();
      if (r.width > 0 && r.width < itemRect.width - 16) return candidate;
    }

    let node = mount.promptsLabel.parentElement;
    while (node && node !== mount.promptsItem && mount.promptsItem.contains(node)) {
      const hasIcon = !nativeIcon || node.contains(nativeIcon);
      if (hasIcon) {
        const r = node.getBoundingClientRect();
        if (r.width > 0 && r.width < itemRect.width - 16) return node;
      }
      node = node.parentElement;
    }
    return mount.promptsItem;
  }

  function applySidebarPromptStyle(button, mount) {
    const itemRect = mount.promptsItem.getBoundingClientRect();
    const parentRect = mount.commonParent.getBoundingClientRect();
    const labelStyle = getComputedStyle(mount.promptsLabel);
    const nativeIcon = findSidebarItemIcon(mount.promptsItem, mount.promptsLabel);
    const pillEl = findSidebarHoverPill(mount, nativeIcon);
    const pillRect = pillEl.getBoundingClientRect();
    const pillStyle = getComputedStyle(pillEl);
    const launcherIcon = button.querySelector('.elm-mf-launcher-icon');
    const isCompactPill = pillRect.width > 0 && pillRect.width < parentRect.width - 16;

    setStyleIfChanged(button.style, 'height', `${pillRect.height}px`);
    setStyleIfChanged(button.style, 'minHeight', `${pillRect.height}px`);
    setStyleIfChanged(button.style, 'width', isCompactPill ? 'fit-content' : '100%');
    setStyleIfChanged(button.style, 'alignSelf', isCompactPill ? 'flex-start' : 'stretch');
    setStyleIfChanged(button.style, 'paddingTop', pillStyle.paddingTop);
    setStyleIfChanged(button.style, 'paddingBottom', pillStyle.paddingBottom);
    setStyleIfChanged(button.style, 'paddingRight', pillStyle.paddingRight !== '0px'
      ? pillStyle.paddingRight
      : (isCompactPill ? '12px' : pillStyle.paddingRight));
    setStyleIfChanged(button.style, 'borderRadius', pillStyle.borderRadius && pillStyle.borderRadius !== '0px'
      ? pillStyle.borderRadius
      : '8px');
    if (pillEl === mount.promptsItem) {
      setStyleIfChanged(button.style, 'marginTop', pillStyle.marginTop);
      setStyleIfChanged(button.style, 'marginBottom', pillStyle.marginBottom);
      setStyleIfChanged(button.style, 'marginLeft', pillStyle.marginLeft);
    } else {
      setStyleIfChanged(button.style, 'marginTop', `${Math.max(0, pillRect.top - itemRect.top)}px`);
      setStyleIfChanged(button.style, 'marginBottom', `${Math.max(0, itemRect.bottom - pillRect.bottom)}px`);
      setStyleIfChanged(button.style, 'marginLeft', `${Math.max(0, pillRect.left - itemRect.left)}px`);
    }
    if (button.style.marginRight) button.style.removeProperty('margin-right');
    setStyleIfChanged(button.style, 'fontFamily', labelStyle.fontFamily);
    setStyleIfChanged(button.style, 'fontSize', labelStyle.fontSize);
    setStyleIfChanged(button.style, 'fontWeight', labelStyle.fontWeight);
    setStyleIfChanged(button.style, 'lineHeight', labelStyle.lineHeight);
    setStyleIfChanged(button.style, 'letterSpacing', labelStyle.letterSpacing);
    setStyleIfChanged(button.style, 'color', labelStyle.color);

    let targetPaddingLeft = pillStyle.paddingLeft;
    if (nativeIcon && launcherIcon) {
      const iconRect = nativeIcon.getBoundingClientRect();
      const labelRect = mount.promptsLabel.getBoundingClientRect();
      targetPaddingLeft = `${Math.max(0, iconRect.left - pillRect.left)}px`;
      setStyleIfChanged(button.style, 'gap', `${Math.max(6, labelRect.left - iconRect.right)}px`);
      setStyleIfChanged(launcherIcon.style, 'width', `${iconRect.width}px`);
      setStyleIfChanged(launcherIcon.style, 'height', `${iconRect.height}px`);
    } else if (launcherIcon) {
      if (launcherIcon.style.width) launcherIcon.style.removeProperty('width');
      if (launcherIcon.style.height) launcherIcon.style.removeProperty('height');
      if (button.style.gap) button.style.removeProperty('gap');
    }
    setStyleIfChanged(button.style, 'paddingLeft', targetPaddingLeft);
  }

  function clearSidebarPromptStyle(button) {
    button.classList.remove('elm-mf-sidebar', 'elm-mf-hidden');
    [
      'height', 'min-height', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
      'border-radius', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing',
      'color', 'gap', 'width', 'align-self', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left'
    ].forEach((property) => button.style.removeProperty(property));

    const launcherIcon = button.querySelector('.elm-mf-launcher-icon');
    launcherIcon?.style.removeProperty('width');
    launcherIcon?.style.removeProperty('height');
  }

  function placePromptButton(button) {
    const sidebarMount = findSidebarPromptMount();

    if (sidebarMount) {
      if (button.classList.contains('elm-mf-fallback') || button.classList.contains('elm-mf-compact') || button.classList.contains('elm-mf-hidden')) {
        button.classList.remove('elm-mf-fallback', 'elm-mf-compact', 'elm-mf-hidden');
      }
      if (!button.classList.contains('elm-mf-sidebar')) button.classList.add('elm-mf-sidebar');
      setStyleIfChanged(button.style, 'left', '');
      setStyleIfChanged(button.style, 'top', '');
      setStyleIfChanged(button.style, 'right', '');
      setStyleIfChanged(button.style, 'bottom', '');
      if (button.parentElement !== sidebarMount.commonParent || button.nextSibling !== sidebarMount.promptsItem) {
        sidebarMount.commonParent.insertBefore(button, sidebarMount.promptsItem);
      }
      applySidebarPromptStyle(button, sidebarMount);
      return;
    }

    clearSidebarPromptStyle(button);
    button.classList.remove('elm-mf-fallback', 'elm-mf-compact');
    button.classList.add('elm-mf-hidden');
    setStyleIfChanged(button.style, 'left', '');
    setStyleIfChanged(button.style, 'top', '');
    setStyleIfChanged(button.style, 'right', '');
    setStyleIfChanged(button.style, 'bottom', '');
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
        if (toggle.classList.contains('elm-mf-fallback') || toggle.classList.contains('elm-mf-compact')) {
          toggle.classList.remove('elm-mf-fallback', 'elm-mf-compact');
        }
        setStyleIfChanged(toggle.style, 'left', '');
        setStyleIfChanged(toggle.style, 'top', '');
        setStyleIfChanged(toggle.style, 'right', '');
        setStyleIfChanged(toggle.style, 'bottom', '');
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
    const toggleUrl = location.href;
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
    refreshOpenDevViews();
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
      if (clickToken !== toggleScrollToken || location.href !== toggleUrl) {
        scrollWatch.stop();
        return;
      }
      const runScan = () => globalThis.ELMMathFixerRuntime?.scan([document], true, { rawForce: 'auto' });
      const runAndRefresh = () => {
        const res = runScan();
        if (res && typeof res.then === 'function') {
          res.then(refreshOpenDevViews, refreshOpenDevViews);
        } else {
          refreshOpenDevViews();
        }
        return res;
      };
      if (scrollWatch.wasInteracted() || userScrolledSinceClick(clickSnap)) {
        toggleScrollMemory = null;
        scrollWatch.stop();
        runAndRefresh();
        return;
      }
      requestAnimationFrame(() => {
        if (clickToken !== toggleScrollToken || location.href !== toggleUrl) {
          scrollWatch.stop();
          return;
        }
        if (scrollWatch.wasInteracted() || userScrolledSinceClick(clickSnap)) {
          toggleScrollMemory = null;
          scrollWatch.stop();
          runAndRefresh();
          return;
        }
        const saved = MATH_REPAIR.captureScrollAnchor?.();
        const hasTarget = Boolean(saved || targetMemorySnapshot);
        if (!targetMemorySnapshot && saved) recordToggleMemory(fromKey, saved);
        const verifyOpts = {
          url: toggleUrl,
          restoreFn: () => applyTargetPosition(saved),
          onSettled: () => recordToggleMemory(toKey, saved),
          hasMemoryTarget: Boolean(targetMemorySnapshot)
        };
        const maybePromise = runScan();
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(() => {
            refreshOpenDevViews();
            if (clickToken !== toggleScrollToken || location.href !== toggleUrl) {
              scrollWatch.stop();
              return;
            }
            if (!hasTarget) {
              scrollWatch.stop();
              return;
            }
            if (scrollWatch.wasInteracted()) {
              toggleScrollMemory = null;
              scrollWatch.stop();
              return;
            }
            // Apply right when Full completes (before paint) and confirm on rAF.
            applyTargetPosition(saved);
            recordToggleMemory(toKey, saved);
            requestAnimationFrame(() => {
              if (clickToken !== toggleScrollToken || location.href !== toggleUrl) {
                scrollWatch.stop();
                return;
              }
              if (scrollWatch.wasInteracted()) {
                toggleScrollMemory = null;
                scrollWatch.stop();
                return;
              }
              applyTargetPosition(saved);
              recordToggleMemory(toKey, saved);
              scheduleSettledScrollVerify(saved, clickToken, scrollWatch, verifyOpts);
            });
          }, () => {
            refreshOpenDevViews();
            scrollWatch.stop();
          });
          return;
        }
        refreshOpenDevViews();
        if (hasTarget) requestAnimationFrame(() => {
          if (clickToken !== toggleScrollToken || location.href !== toggleUrl) {
            scrollWatch.stop();
            return;
          }
          if (scrollWatch.wasInteracted()) {
            toggleScrollMemory = null;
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
      if (clickToken !== toggleScrollToken || location.href !== toggleUrl) {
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
            ensureUserCopyButtons();
          } catch {
            // Best-effort copy-button update.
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
        const restoreStart = typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
        const result = (typeof runtime?.runUnobserved === 'function'
          ? runtime.runUnobserved(run)
          : run());
        const restoreEnd = typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
        runtime?.noteOffRestore?.(restoreEnd - restoreStart);
        refreshOpenDevViews();
        return result;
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
        url: toggleUrl,
        restoreFn: () => applyTargetPosition(saved),
        onSettled: () => recordToggleMemory(toKey, saved),
        hasMemoryTarget: Boolean(targetMemorySnapshot)
      };
      if (targetMemorySnapshot) {
        restore({ preserveScroll: false });
        applyScrollerSnapshot(targetMemorySnapshot);
        recordToggleMemory(toKey, saved);
        requestAnimationFrame(() => {
          if (clickToken !== toggleScrollToken || location.href !== toggleUrl) {
            scrollWatch.stop();
            return;
          }
          if (scrollWatch.wasInteracted()) {
            toggleScrollMemory = null;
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
          if (clickToken !== toggleScrollToken || location.href !== toggleUrl) {
            scrollWatch.stop();
            return;
          }
          if (scrollWatch.wasInteracted()) {
            toggleScrollMemory = null;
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
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {
        // Fall through to execCommand fallback when Clipboard API rejects (e.g. expired activation).
      }
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus?.({ preventScroll: true });
    textarea.select();

    try {
      const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
      if (!ok) throw new Error('execCommand copy returned false');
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

  function getSettings() {
    try {
      const mod = globalThis.ELMMathFixerSettings;
      if (mod && typeof mod.getSettings === 'function') return mod.getSettings();
    } catch {
      // Fallback to defaults if settings module is unavailable.
    }
    return {
      userCopyButton: true,
      userCopyMode: 'follow',
      selectionCopyTex: true,
      selectionCopyMode: 'follow',
      selectionCopyDelimiters: 'dollar',
      macros: []
    };
  }

  function getExtensionVersion() {
    try {
      const manifest = globalThis.chrome?.runtime?.getManifest?.();
      if (manifest?.version) return String(manifest.version);
    } catch {
      // Ignore unavailable runtime manifest in tests.
    }
    return '1.4.8';
  }

  function formatCopiedTex(tex, isDisplay, delimiters = 'dollar') {
    const trimmed = String(tex || '').trim();
    if (!trimmed) return '';
    if (delimiters === 'paren') {
      if (/^\\\[[\s\S]+\\\]$/.test(trimmed) || /^\\\([\s\S]+\\\)$/.test(trimmed)) return trimmed;
      return isDisplay ? `\\[${trimmed}\\]` : `\\(${trimmed}\\)`;
    }
    if (/^\$\$[\s\S]+\$\$$/.test(trimmed) || /^\$(?!\$)[\s\S]+\$$/.test(trimmed)) return trimmed;
    return isDisplay ? `$$${trimmed}$$` : `$${trimmed}$`;
  }

  function replaceKatexWithTex(root, delimiters = 'dollar') {
    if (!root) return 0;
    root.querySelectorAll?.(HIDDEN_COPY_BACKUP_SELECTOR).forEach((node) => node.remove());
    let replaced = 0;
    const nodes = Array.from(root.querySelectorAll?.('.katex-display, .katex') || []).filter(
      (el) => !el.parentElement?.closest?.('.katex, .katex-display')
    );
    for (const el of nodes) {
      const isDisplay = el.classList.contains('katex-display') || Boolean(el.closest?.('.katex-display'));
      const tex = formatCopiedTex(extractKatexTex(el), isDisplay, delimiters);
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
        parts.push('\n\n');
        for (let child = node.firstChild; child; child = child.nextSibling) walk(child);
        parts.push('\n\n');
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
    const settings = getSettings();
    const active = settings.selectionCopyTex && (settings.selectionCopyMode === 'always' || isFixerEnabled());
    if (!active) return;
    if (!event?.clipboardData) return;
    if (isEditableElement(document.activeElement)) return;
    const sel = globalThis.getSelection?.();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    if (isEditableElement(sel.anchorNode)) return;

    const delimiters = settings.selectionCopyDelimiters || 'dollar';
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
        const isDisplay = outer.classList.contains('katex-display');
        const tex = formatCopiedTex(extractKatexTex(outer), isDisplay, delimiters);
        if (tex) {
          katexCount++;
          plainParts.push(tex);
          const span = document.createElement('span');
          span.textContent = tex;
          htmlParts.push(span.outerHTML);
          continue;
        }
      }

      const stripZeroWidth = (value) => String(value || '').replace(/[\u200b-\u200d\ufeff]/g, '').trim();
      const expanded = range.cloneRange();
      const startEl = expanded.startContainer?.nodeType === 1
        ? expanded.startContainer
        : expanded.startContainer?.parentElement;
      const startKatex = startEl?.closest?.('.katex-display, .katex');
      if (startKatex) {
        const outerStart = startKatex.closest('.katex-display') || startKatex;
        const startHtml = outerStart.querySelector?.('.katex-html') || outerStart;
        const probeEnd = startHtml.contains(expanded.startContainer) ? startHtml : outerStart;
        const probe = document.createRange();
        probe.setStart(expanded.startContainer, expanded.startOffset);
        probe.setEndAfter(probeEnd);
        if (probe.collapsed || !stripZeroWidth(probe.toString())) {
          expanded.setStartAfter(outerStart);
        } else {
          expanded.setStartBefore(outerStart);
        }
      }

      const endEl = expanded.endContainer?.nodeType === 1
        ? expanded.endContainer
        : expanded.endContainer?.parentElement;
      const endKatex = endEl?.closest?.('.katex-display, .katex');
      if (endKatex) {
        const outerEnd = endKatex.closest('.katex-display') || endKatex;
        const endHtml = outerEnd.querySelector?.('.katex-html') || null;
        const probe = document.createRange();
        if (endHtml && endHtml.contains(expanded.endContainer)) {
          probe.setStart(endHtml, 0);
        } else {
          probe.setStartBefore(outerEnd);
        }
        probe.setEnd(expanded.endContainer, expanded.endOffset);
        if (probe.collapsed || !stripZeroWidth(probe.toString())) {
          expanded.setEndBefore(outerEnd);
        } else {
          expanded.setEndAfter(outerEnd);
        }
      }

      if (expanded.collapsed) continue;

      const wrapper = document.createElement('div');
      wrapper.appendChild(expanded.cloneContents());
      wrapper.querySelectorAll?.(
        `script, style, button, [hidden], .${USER_COPY_BUTTON_CLASS}, .${USER_COPY_SLOT_CLASS}, #${WORKSPACE_ID}[hidden], #${DEV_PANEL_ID}[hidden]`
      ).forEach((node) => node.remove());
      const replaced = replaceKatexWithTex(wrapper, delimiters);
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
        const hadWarmCache = Boolean(typeof RAW.getCacheKey === 'function' && RAW.getCacheKey());
        await RAW.ensureRaw({ force: false });
        raw = lookup();
        if (raw !== null) return raw;
        if (hadWarmCache) {
          await RAW.ensureRaw({ force: true });
          raw = lookup();
          if (raw !== null) return raw;
        }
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
    replaceKatexWithTex(wrapper, 'dollar');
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
    const settings = getSettings();
    const shouldMount = settings.userCopyButton && (settings.userCopyMode === 'always' || isFixerEnabled());
    if (!shouldMount) {
      removeUserCopyButtons();
      return;
    }
    const userBoxes = document.querySelectorAll('.markdown-user');
    userBoxes.forEach((userBox) => {
      if (userBox.closest(HIDDEN_COPY_BACKUP_SELECTOR)) return;
      const responseEl = userBox.closest('.response');
      const existingSlot = userBox.nextElementSibling?.classList?.contains(USER_COPY_SLOT_CLASS)
        ? userBox.nextElementSibling
        : null;
      if (isSystemNoticeResponse(responseEl, userBox)) {
        if (existingSlot) existingSlot.remove();
        return;
      }
      if (!userBox.parentElement) return;

      let slot = existingSlot;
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
      const finalTop = Math.max(16, Math.min(rect.top, window.innerHeight - estimatedHeight - 16));
      panel.style.left = `${left}px`;
      panel.style.top = `${finalTop}px`;
      panel.style.maxHeight = `${Math.max(160, Math.floor(window.innerHeight - finalTop - 16))}px`;
      return;
    }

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
    'doc': 'doc rebuild',
    'gaps': 'gap patch',
    'gaps-partial': 'gap patch + fast',
    'gaps-no-op': 'no math in reply',
    'fast': 'fast',
    'fast-foreign': 'fast (foreign chrome)',
    'fast-no-anchors': 'fast (no anchors)',
    'fast-gaps-noop': 'fast (gaps skipped)',
    'fast-fallback': 'fast (gap threw)'
  };

  let workspaceActiveTab = 'macros';
  let macroViewMode = 'table';
  let workspaceOpenedUrl = '';
  let macroDrafts = null;
  let macroDraftsDirty = false;
  let macroSaveTimer = null;
  let workspaceListenersAttached = false;
  let cachedNativeSurface = null;
  let cachedNativeBackStyle = null;

  function createChevronLeftIconSvg() {
    return createSvgIcon([
      { tag: 'polyline', attrs: { points: '15 18 9 12 15 6' } }
    ], '1.75');
  }

  function findSidebarRoot(promptBtn) {
    if (
      !promptBtn ||
      !promptBtn.classList?.contains('elm-mf-sidebar') ||
      !promptBtn.parentElement ||
      promptBtn.parentElement === document.body
    ) {
      return null;
    }
    const asideOrNav = promptBtn.closest?.('aside, nav');
    if (asideOrNav && isVisible(asideOrNav)) {
      const r = asideOrNav.getBoundingClientRect();
      if (r.width > 0 && r.width <= 460 && r.left <= 60) return asideOrNav;
    }
    let root = promptBtn.parentElement;
    let node = promptBtn.parentElement;
    for (let depth = 0; node && node !== document.body && node !== document.documentElement && depth < 6; depth++) {
      const r = node.getBoundingClientRect();
      if (r.width > 0 && r.width <= 460 && r.left <= 60) {
        root = node;
        node = node.parentElement;
      } else {
        break;
      }
    }
    return root;
  }

  const BACK_CHAT_SKIP_SELECTOR = `#${WORKSPACE_ID}, #${DEV_PANEL_ID}, #${FIXER_TOGGLE_ID}, #${PROMPT_BUTTON_ID}, script, style, svg, pre, code, markdown, .markdown, .markdown-container, .response, .katex`;

  function matchesBackToCurrentChatText(raw) {
    if (!raw || raw.length < 18 || raw.length > 48) return false;
    const normalized = raw.replace(/[\u2039\u203a<>]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    return normalized === 'back to current chat';
  }

  function isValidNativeBackElement(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest?.(`#${WORKSPACE_ID}, #${DEV_PANEL_ID}, #${FIXER_TOGGLE_ID}, #${PROMPT_BUTTON_ID}`)) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.height <= 64 && rect.top >= 35 && rect.top <= 280;
  }

  function findNativeBackToChatControl() {
    // Pass 1: small fast sweep over native interactive controls only (never spans/divs across chat).
    const interactiveList = document.querySelectorAll('button, a, [role="button"]');
    for (let i = 0; i < interactiveList.length; i++) {
      const el = interactiveList[i];
      if (el.childElementCount > 6) continue;
      if (!matchesBackToCurrentChatText(el.textContent)) continue;
      if (isValidNativeBackElement(el)) return el;
    }

    // Pass 2: tree walk over text nodes, rejecting math/chat/extension subtrees immediately.
    if (!document.body || typeof document.createTreeWalker !== 'function') return null;
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node.nodeType === 1) {
            return node.matches?.(BACK_CHAT_SKIP_SELECTOR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
          }
          const text = node.nodeValue || '';
          return text.length >= 18 && text.length <= 48 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
      }
    );
    let textNode;
    while ((textNode = walker.nextNode())) {
      if (!matchesBackToCurrentChatText(textNode.nodeValue)) continue;
      const parent = textNode.parentElement;
      if (!parent) continue;
      const candidate = parent.closest?.('button, a, [role="button"]') || parent;
      if (isValidNativeBackElement(candidate)) return candidate;
    }
    return null;
  }

  function computeWorkspaceBaseBounds() {
    let top = 0;
    const toggle = document.getElementById(FIXER_TOGGLE_ID);
    if (toggle && isVisible(toggle) && !toggle.classList.contains('elm-mf-fallback')) {
      let headerEl = toggle;
      let node = toggle.parentElement;
      for (let depth = 0; node && node !== document.body && depth < 6; depth++) {
        const r = node.getBoundingClientRect();
        if (r.height > 0 && r.height <= 104 && r.width >= window.innerWidth * 0.55) {
          headerEl = node;
        }
        node = node.parentElement;
      }
      const headerRect = headerEl.getBoundingClientRect();
      if (headerRect.bottom > 0 && headerRect.bottom <= 140) {
        top = Math.round(headerRect.bottom);
      }
    }
    if (top === 0) {
      const header = document.querySelector('header, [role="banner"]');
      if (header && isVisible(header)) {
        const r = header.getBoundingClientRect();
        if (r.height > 0 && r.height <= 140) top = Math.max(0, Math.round(r.bottom));
      }
    }

    let left = 0;
    const button = document.getElementById(PROMPT_BUTTON_ID);
    if (button && button.classList.contains('elm-mf-sidebar') && isVisible(button)) {
      const sidebarEl = findSidebarRoot(button);
      if (sidebarEl && isVisible(sidebarEl)) {
        const sRect = sidebarEl.getBoundingClientRect();
        if (sRect.width > 0 && sRect.right > 0 && sRect.right < window.innerWidth * 0.55) {
          left = Math.round(sRect.right);
        }
      }
    }
    return { top, left };
  }

  function sampleNativeMainSurface(top, left) {
    const availW = Math.max(200, window.innerWidth - left);
    const x = Math.round(left + availW * 0.5);
    const y = Math.min(window.innerHeight - 40, top + 72);
    const stack = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [];
    const seen = new Set();
    const candidates = [];

    for (const hit of stack) {
      let node = hit;
      for (let depth = 0; node && depth < 8; depth++) {
        if (seen.has(node)) {
          node = node.parentElement;
          continue;
        }
        seen.add(node);
        if (node === document.body || node === document.documentElement) break;
        if (node.closest?.(`#${WORKSPACE_ID}, #${DEV_PANEL_ID}`)) break;
        const r = node.getBoundingClientRect();
        if (r.width >= availW * 0.72 && r.height >= 200) {
          const st = getComputedStyle(node);
          const bg = parseRgbColor(st.backgroundColor);
          if (bg && bg.a > 0.9 && bg.r >= 235 && bg.g >= 235 && bg.b >= 235) {
            candidates.push({ node, rect: r, st, bg });
          }
        }
        node = node.parentElement;
      }
    }

    if (candidates.length === 0) return;
    // Prefer a rounded card surface or brighter inner sheet over an outer muted wrapper.
    const chosen = candidates.find((c) => Number.parseFloat(c.st.borderTopLeftRadius) > 0 || (c.bg.r >= 248 && c.bg.g >= 248 && c.bg.b >= 248))
      || candidates[0];
    const r = chosen.rect;
    const topInset = Math.max(0, Math.min(24, Math.round(r.top - top)));
    const leftInset = Math.max(0, Math.min(28, Math.round(r.left - left)));
    const rightInset = Math.max(0, Math.min(28, Math.round(window.innerWidth - r.right)));

    cachedNativeSurface = {
      backgroundColor: chosen.st.backgroundColor,
      borderTopLeftRadius: chosen.st.borderTopLeftRadius || '0px',
      borderTopRightRadius: chosen.st.borderTopRightRadius || '0px',
      topInset,
      leftInset,
      rightInset
    };
  }

  function sampleNativeBackButtonStyle() {
    const nativeBack = findNativeBackToChatControl();
    if (!nativeBack) return;
    const st = getComputedStyle(nativeBack);
    cachedNativeBackStyle = {
      color: st.color,
      fontFamily: st.fontFamily,
      fontSize: st.fontSize,
      fontWeight: st.fontWeight,
      letterSpacing: st.letterSpacing,
      lineHeight: st.lineHeight
    };
  }

  function syncWorkspaceFont(workspace) {
    if (!workspace) return;
    const sample = findSidebarLabel('Prompts') || document.body;
    if (sample) {
      const fontFamily = getComputedStyle(sample).fontFamily;
      if (fontFamily) workspace.style.fontFamily = fontFamily;
    }

    const backBtn = workspace.querySelector('.elm-mf-ws-back');
    if (backBtn) {
      if (cachedNativeBackStyle) {
        backBtn.style.color = cachedNativeBackStyle.color;
        backBtn.style.fontFamily = cachedNativeBackStyle.fontFamily;
        backBtn.style.fontSize = cachedNativeBackStyle.fontSize;
        backBtn.style.fontWeight = cachedNativeBackStyle.fontWeight;
        backBtn.style.letterSpacing = cachedNativeBackStyle.letterSpacing;
        backBtn.style.lineHeight = cachedNativeBackStyle.lineHeight;
      } else {
        const promptsLabel = findSidebarLabel('Prompts');
        if (promptsLabel) {
          backBtn.style.color = getComputedStyle(promptsLabel).color;
          backBtn.style.fontFamily = getComputedStyle(promptsLabel).fontFamily;
        }
      }
    }
  }

  function renderKatexPreview(expr, displayMode = false, extraMacros = null) {
    const katex = globalThis.katex;
    if (!katex || typeof katex.renderToString !== 'function') return null;
    const baseMacros = globalThis.ELMMathFixerSettings?.getActiveMacroMap?.() || {};
    const macros = extraMacros ? { ...baseMacros, ...extraMacros } : { ...baseMacros };
    return katex.renderToString(expr, {
      throwOnError: true,
      strict: 'ignore',
      displayMode,
      maxExpand: 100,
      macros
    });
  }

  function updateWorkspaceLauncherState(button) {
    const btn = button || document.getElementById(PROMPT_BUTTON_ID);
    if (!btn) return;
    const workspace = document.getElementById(WORKSPACE_ID);
    const isOpen = Boolean(workspace && !workspace.hidden);
    if (isOpen) {
      if (btn.getAttribute('aria-current') !== 'page') btn.setAttribute('aria-current', 'page');
    } else if (btn.hasAttribute('aria-current')) {
      btn.removeAttribute('aria-current');
    }
  }

  function positionWorkspace(workspace) {
    const el = workspace || document.getElementById(WORKSPACE_ID);
    if (!el || el.hidden) return;
    syncWorkspaceFont(el);

    const { top, left } = computeWorkspaceBaseBounds();
    const s = cachedNativeSurface;
    el.style.top = `${top + (s?.topInset || 0)}px`;
    el.style.left = `${left + (s?.leftInset || 0)}px`;
    el.style.right = `${s?.rightInset || 0}px`;
    if (s?.backgroundColor) el.style.backgroundColor = s.backgroundColor;
    if (s?.borderTopLeftRadius && s.borderTopLeftRadius !== '0px') {
      el.style.borderTopLeftRadius = s.borderTopLeftRadius;
      el.style.borderTopRightRadius = s.borderTopRightRadius || s.borderTopLeftRadius;
      el.style.borderLeftWidth = '0px';
    } else {
      el.style.removeProperty('border-top-left-radius');
      el.style.removeProperty('border-top-right-radius');
      el.style.removeProperty('border-left-width');
    }
  }

  function onWorkspaceKeyDown(event) {
    if (event.isComposing || event.keyCode === 229 || event.key !== 'Escape') return;
    const devPanel = document.getElementById(DEV_PANEL_ID);
    if (devPanel && !devPanel.hidden) return;
    const workspace = document.getElementById(WORKSPACE_ID);
    if (!workspace || workspace.hidden) return;
    event.preventDefault();
    toggleWorkspace(false);
  }

  function onWorkspaceDocumentClick(event) {
    const workspace = document.getElementById(WORKSPACE_ID);
    if (!workspace || workspace.hidden) return;
    const target = event.target;
    if (!target || workspace.contains(target)) return;
    const promptBtn = document.getElementById(PROMPT_BUTTON_ID);
    if (promptBtn && promptBtn.contains(target)) return;
    const devPanel = document.getElementById(DEV_PANEL_ID);
    if (devPanel && devPanel.contains(target)) return;
    const toggle = document.getElementById(FIXER_TOGGLE_ID);
    if (toggle && toggle.contains(target)) return;

    // Keep workspace open if user toggles "Close Tools" / "Open Tools" in top bar,
    // and re-align workspace width once ELM animates/updates the sidebar.
    const toolsBtn = target.closest?.('button, [role="button"]');
    const toolsText = ((toolsBtn?.textContent || '') + ' ' + (toolsBtn?.getAttribute?.('aria-label') || '')).trim();
    if (toolsBtn && /\b(?:close|open|toggle)\s+tools\b/i.test(toolsText)) {
      setTimeout(() => positionWorkspace(), 80);
      return;
    }

    // Sibling item in the exact Tools navigation list (Prompts, Model Guide, Folders, Chat History)
    const toolsParent =
      promptBtn?.classList?.contains('elm-mf-sidebar') &&
      promptBtn.parentElement &&
      promptBtn.parentElement !== document.body
        ? promptBtn.parentElement
        : null;
    if (toolsParent && toolsParent.contains(target)) {
      const sibling = childUnderAncestor(target, toolsParent);
      if (sibling && sibling !== promptBtn) {
        toggleWorkspace(false);
        return;
      }
    }

    // Any other item in the sidebar container (e.g. Recent Chats, regardless of Angular tag names)
    const sidebarRoot = findSidebarRoot(promptBtn);
    if (sidebarRoot && sidebarRoot.contains(target) && target !== sidebarRoot) {
      const sRect = sidebarRoot.getBoundingClientRect();
      const isScrollbarClick = event.clientX > 0 && event.clientX >= sRect.right - 14;
      if (!isScrollbarClick) {
        toggleWorkspace(false);
        return;
      }
    }

    if (target.closest?.('aside, nav, [role="navigation"]') &&
      target.closest?.('button, a, [role="button"], [role="menuitem"], .nav-item, li')) {
      toggleWorkspace(false);
    }
  }

  function setWorkspaceGlobalListeners(active) {
    if (active && !workspaceListenersAttached) {
      document.addEventListener('keydown', onWorkspaceKeyDown);
      document.addEventListener('click', onWorkspaceDocumentClick, true);
      workspaceListenersAttached = true;
    } else if (!active && workspaceListenersAttached) {
      document.removeEventListener('keydown', onWorkspaceKeyDown);
      document.removeEventListener('click', onWorkspaceDocumentClick, true);
      workspaceListenersAttached = false;
    }
  }

  function notifySettingsChanged(rerenderMath) {
    let pending = null;
    try {
      pending = globalThis.ELMMathFixerRuntime?.reapplyForSettingsChange?.({ rerenderMath: Boolean(rerenderMath) });
    } catch (error) {
      warn('failed to reapply settings:', error);
    }
    refreshOpenDevViews();
    if (pending && typeof pending.then === 'function') {
      pending.then(refreshOpenDevViews, refreshOpenDevViews);
    }
  }

  function refreshOpenDevViews() {
    const devPanel = document.getElementById(DEV_PANEL_ID);
    if (devPanel && !devPanel.hidden) renderDevPanel(devPanel);
    const workspace = document.getElementById(WORKSPACE_ID);
    if (workspace && !workspace.hidden && workspaceActiveTab === 'developer') {
      const panel = workspace.querySelector('.elm-mf-ws-tabpanel');
      if (panel) {
        const existingBody = panel.querySelector('.elm-mf-devbody');
        if (existingBody) renderDiagnosticsDashboard(existingBody, { compact: false });
        else renderWorkspaceDeveloperTab(panel);
      }
    }
  }

  function createCopyActionButton(label, getText) {
    const btn = document.createElement('button');
    btn.className = 'elm-mf-copy';
    btn.type = 'button';
    btn.textContent = label;
    let resetTimer = null;
    let clickToken = 0;
    btn.addEventListener('click', async () => {
      const myToken = ++clickToken;
      clearTimeout(resetTimer);
      resetTimer = null;
      try {
        await copyText(getText());
        if (myToken !== clickToken) return;
        btn.textContent = 'Copied';
      } catch (error) {
        if (myToken !== clickToken) return;
        warn('failed to copy text:', error);
        btn.textContent = 'Copy failed';
      }
      clearTimeout(resetTimer);
      resetTimer = window.setTimeout(() => {
        if (myToken !== clickToken) return;
        resetTimer = null;
        btn.textContent = label;
      }, 1600);
    });
    return btn;
  }

  // ---- Workspace Tab 1: General ----

  function createSegmentedControl(settingKey, options, currentValue, disabled, onSelect) {
    const group = devEl('div', 'elm-mf-segmented');
    group.setAttribute('role', 'group');
    options.forEach((opt) => {
      const btn = devEl('button', 'elm-mf-seg-btn', opt.label);
      btn.type = 'button';
      btn.dataset.setting = settingKey;
      btn.dataset.value = opt.value;
      btn.disabled = Boolean(disabled);
      const selected = currentValue === opt.value;
      btn.classList.toggle('is-active', selected);
      btn.setAttribute('aria-pressed', String(selected));
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        onSelect(opt.value);
      });
      group.appendChild(btn);
    });
    return group;
  }

  function renderWorkspaceCopyToolsTab(panel) {
    panel.replaceChildren();
    const SETTINGS = globalThis.ELMMathFixerSettings;
    const s = getSettings();

    const cards = devEl('div', 'elm-mf-ws-stack');

    // Card 1: User Prompt Copy Button
    const userCard = devEl('section', 'elm-mf-card');
    const userHead = devEl('div', 'elm-mf-card-head');
    const userTitleWrap = devEl('div');
    userTitleWrap.appendChild(devEl('h2', 'elm-mf-card-title', 'User Prompt Copy Button'));
    userTitleWrap.appendChild(devEl('p', 'elm-mf-card-desc',
      'Adds a subtle copy icon below each user prompt bubble to copy the original unformatted message text.'));

    const userToggleLabel = devEl('label', 'elm-mf-inline-switch');
    const userCheck = document.createElement('input');
    userCheck.type = 'checkbox';
    userCheck.checked = s.userCopyButton;
    userCheck.dataset.setting = 'userCopyButton';
    userCheck.setAttribute('aria-label', 'Enable User Prompt Copy Button');
    userCheck.addEventListener('change', () => {
      SETTINGS?.updateSettings?.({ userCopyButton: userCheck.checked });
      notifySettingsChanged(false);
      renderWorkspaceCopyToolsTab(panel);
    });
    userToggleLabel.appendChild(userCheck);
    userToggleLabel.appendChild(devEl('span', 'elm-mf-inline-switch-track'));
    userHead.appendChild(userTitleWrap);
    userHead.appendChild(userToggleLabel);
    userCard.appendChild(userHead);

    const userRow = devEl('div', 'elm-mf-setting-row');
    userRow.appendChild(devEl('span', 'elm-mf-setting-label', 'Activation'));
    userRow.appendChild(createSegmentedControl(
      'userCopyMode',
      [
        { value: 'follow', label: 'Follow Fixer On/Off' },
        { value: 'always', label: 'Always show' }
      ],
      s.userCopyMode,
      !s.userCopyButton,
      (value) => {
        SETTINGS?.updateSettings?.({ userCopyMode: value });
        notifySettingsChanged(false);
        renderWorkspaceCopyToolsTab(panel);
      }
    ));
    userCard.appendChild(userRow);
    cards.appendChild(userCard);

    // Card 2: Selection LaTeX Copy (copy-tex)
    const copyCard = devEl('section', 'elm-mf-card');
    const copyHead = devEl('div', 'elm-mf-card-head');
    const copyTitleWrap = devEl('div');
    copyTitleWrap.appendChild(devEl('h2', 'elm-mf-card-title', 'Selection LaTeX Copy (copy-tex)'));
    copyTitleWrap.appendChild(devEl('p', 'elm-mf-card-desc',
      'When copying highlighted text that includes KaTeX formulas, restores clean LaTeX source delimiters onto the clipboard.'));

    const copyToggleLabel = devEl('label', 'elm-mf-inline-switch');
    const copyCheck = document.createElement('input');
    copyCheck.type = 'checkbox';
    copyCheck.checked = s.selectionCopyTex;
    copyCheck.dataset.setting = 'selectionCopyTex';
    copyCheck.setAttribute('aria-label', 'Enable Selection LaTeX Copy');
    copyCheck.addEventListener('change', () => {
      SETTINGS?.updateSettings?.({ selectionCopyTex: copyCheck.checked });
      notifySettingsChanged(false);
      renderWorkspaceCopyToolsTab(panel);
    });
    copyToggleLabel.appendChild(copyCheck);
    copyToggleLabel.appendChild(devEl('span', 'elm-mf-inline-switch-track'));
    copyHead.appendChild(copyTitleWrap);
    copyHead.appendChild(copyToggleLabel);
    copyCard.appendChild(copyHead);

    const copyModeRow = devEl('div', 'elm-mf-setting-row');
    copyModeRow.appendChild(devEl('span', 'elm-mf-setting-label', 'Activation'));
    copyModeRow.appendChild(createSegmentedControl(
      'selectionCopyMode',
      [
        { value: 'follow', label: 'Follow Fixer On/Off' },
        { value: 'always', label: 'Always active' }
      ],
      s.selectionCopyMode,
      !s.selectionCopyTex,
      (value) => {
        SETTINGS?.updateSettings?.({ selectionCopyMode: value });
        notifySettingsChanged(false);
        renderWorkspaceCopyToolsTab(panel);
      }
    ));
    copyCard.appendChild(copyModeRow);

    const delimRow = devEl('div', 'elm-mf-setting-row');
    delimRow.appendChild(devEl('span', 'elm-mf-setting-label', 'Copied delimiters'));
    delimRow.appendChild(createSegmentedControl(
      'selectionCopyDelimiters',
      [
        { value: 'dollar', label: '$...$ / $$...$$' },
        { value: 'paren', label: '\\(...\\) / \\[...\\]' }
      ],
      s.selectionCopyDelimiters,
      !s.selectionCopyTex,
      (value) => {
        SETTINGS?.updateSettings?.({ selectionCopyDelimiters: value });
        notifySettingsChanged(false);
        renderWorkspaceCopyToolsTab(panel);
      }
    ));
    copyCard.appendChild(delimRow);
    cards.appendChild(copyCard);

    // Footer reset
    const footer = devEl('div', 'elm-mf-ws-footer');
    const resetBtn = devEl('button', 'elm-mf-btn-secondary', 'Reset to defaults');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      SETTINGS?.resetGeneralSettings?.();
      notifySettingsChanged(false);
      renderWorkspaceCopyToolsTab(panel);
    });
    footer.appendChild(resetBtn);
    cards.appendChild(footer);

    panel.appendChild(cards);
  }

  // ---- Workspace Tab 2: LaTeX Macros ----

  function commitMacroDrafts(immediate = false) {
    const SETTINGS = globalThis.ELMMathFixerSettings;
    if (!SETTINGS || !Array.isArray(macroDrafts)) return;
    if (!macroDraftsDirty && macroSaveTimer === null) return;
    const flush = () => {
      macroSaveTimer = null;
      macroDraftsDirty = false;
      const beforeRev = SETTINGS.getMacroRevision();
      SETTINGS.setMacros(macroDrafts);
      const afterRev = SETTINGS.getMacroRevision();
      notifySettingsChanged(beforeRev !== afterRev);
    };
    clearTimeout(macroSaveTimer);
    if (immediate) {
      flush();
    } else {
      macroSaveTimer = setTimeout(flush, 220);
    }
  }

  function updateMacroSummaryPill(summaryEl, diag) {
    if (!summaryEl || !diag) return;
    summaryEl.replaceChildren();
    summaryEl.appendChild(devEl('span', 'elm-mf-pill', `${diag.valid} active`));
    if (diag.invalid > 0) {
      summaryEl.appendChild(devEl('span', 'elm-mf-pill elm-mf-pill-error', `${diag.invalid} invalid`));
    }
  }

  function updateMacroPreviewCell(cell, itemDiag, allActiveMap) {
    cell.replaceChildren();
    if (!itemDiag) {
      cell.appendChild(devEl('div', 'elm-mf-macro-error', 'Macro limit reached'));
      return;
    }
    if (!itemDiag.valid) {
      cell.appendChild(devEl('div', 'elm-mf-macro-error', itemDiag.error || 'Invalid macro'));
      return;
    }
    const previewWrap = devEl('div', 'elm-mf-macro-preview-inner');
    const rendered = devEl('span', 'elm-mf-macro-katex');
    try {
      const args = itemDiag.argCount > 0 ? '{x}'.repeat(itemDiag.argCount) : '';
      const html = renderKatexPreview(`${itemDiag.name}${args}`, false, {
        ...allActiveMap,
        [itemDiag.name]: itemDiag.expansion
      });
      if (html) rendered.innerHTML = html;
      else rendered.textContent = itemDiag.expansion;
    } catch (error) {
      rendered.appendChild(devEl('span', 'elm-mf-macro-error', String(error?.message || error)));
    }
    previewWrap.appendChild(rendered);
    if (itemDiag.overridesBuiltin) {
      previewWrap.appendChild(devEl('span', 'elm-mf-badge-warn', 'overrides built-in'));
    }
    if (!itemDiag.enabled) {
      previewWrap.appendChild(devEl('span', 'elm-mf-badge-muted', 'disabled'));
    }
    cell.appendChild(previewWrap);
  }

  function syncDemoChipStates(panel, macrosList, SETTINGS) {
    const maxMacros = SETTINGS?.MAX_MACROS_COUNT || 200;
    const list = Array.isArray(macrosList) ? macrosList : [];
    const atLimit = list.length >= maxMacros;
    panel.querySelectorAll('.elm-mf-demo-chip').forEach((chip) => {
      const name = chip.dataset.demoMacro;
      const has = list.some((m) => SETTINGS.normalizeMacroName(m.name) === name);
      chip.disabled = has || atLimit;
      chip.setAttribute('aria-pressed', String(has));
      const code = chip.querySelector('code');
      if (code) code.textContent = has ? `\u2713 ${name}` : `+ ${name}`;
    });
  }

  function renderWorkspaceMacrosTab(panel) {
    panel.replaceChildren();
    const SETTINGS = globalThis.ELMMathFixerSettings;
    if (!SETTINGS) return;
    const maxMacros = SETTINGS.MAX_MACROS_COUNT || 200;

    const toolbar = devEl('div', 'elm-mf-macros-toolbar');
    const modeSwitch = devEl('div', 'elm-mf-segmented');
    [
      { value: 'table', label: 'Table' },
      { value: 'source', label: 'LaTeX Source' }
    ].forEach((opt) => {
      const btn = devEl('button', 'elm-mf-seg-btn', opt.label);
      btn.type = 'button';
      btn.dataset.macroView = opt.value;
      const active = macroViewMode === opt.value;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.addEventListener('click', () => {
        if (macroViewMode === opt.value) return;
        if (macroViewMode === 'table') commitMacroDrafts(true);
        macroViewMode = opt.value;
        macroDrafts = SETTINGS.getMacros();
        macroDraftsDirty = false;
        renderWorkspaceMacrosTab(panel);
      });
      modeSwitch.appendChild(btn);
    });

    const summaryEl = devEl('div', 'elm-mf-macros-summary');
    updateMacroSummaryPill(summaryEl, SETTINGS.getMacroDiagnostics());
    toolbar.appendChild(modeSwitch);
    toolbar.appendChild(summaryEl);
    panel.appendChild(toolbar);

    // Quick examples row: strictly \R, \Q, \Z, \C
    const demoBar = devEl('div', 'elm-mf-demo-bar');
    demoBar.appendChild(devEl('span', 'elm-mf-demo-label', 'Quick examples:'));
    const currentMacros = SETTINGS.getMacros();
    const initialAtLimit = currentMacros.length >= maxMacros;
    SETTINGS.DEMO_MACROS.forEach((demo) => {
      const exists = currentMacros.some((m) => SETTINGS.normalizeMacroName(m.name) === demo.name);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'elm-mf-demo-chip';
      chip.dataset.demoMacro = demo.name;
      chip.disabled = exists || initialAtLimit;
      chip.setAttribute('aria-pressed', String(exists));
      chip.title = `${demo.name} \u2192 ${demo.expansion}`;

      chip.appendChild(devEl('code', null, exists ? `\u2713 ${demo.name}` : `+ ${demo.name}`));
      const prev = devEl('span', 'elm-mf-chip-preview');
      try {
        const html = renderKatexPreview(demo.expansion, false);
        if (html) prev.innerHTML = html;
      } catch {
        prev.textContent = '';
      }
      if (prev.firstChild) chip.appendChild(prev);

      chip.addEventListener('click', () => {
        if (macroViewMode === 'source') {
          const textarea = panel.querySelector('.elm-mf-macro-source');
          const savedPreamble = SETTINGS.formatMacrosAsPreamble(SETTINGS.getMacros()).trim();
          if (textarea && textarea.value.trim() !== savedPreamble) {
            const parsed = SETTINGS.parsePreambleToMacros(textarea.value);
            const alreadyInSource = parsed.macros.some((m) => SETTINGS.normalizeMacroName(m.name) === demo.name);
            if (!alreadyInSource && parsed.macros.length < maxMacros) {
              const prefix = textarea.value.trim() ? `${textarea.value.replace(/\s+$/, '')}\n` : '';
              textarea.value = `${prefix}\\newcommand{${demo.name}}{${demo.expansion}}`;
              syncDemoChipStates(panel, SETTINGS.parsePreambleToMacros(textarea.value).macros, SETTINGS);
              const statusBox = panel.querySelector('.elm-mf-macro-source-status');
              if (statusBox) {
                statusBox.replaceChildren(
                  devEl('div', 'elm-mf-macro-ok', `Added ${demo.name} to source — click Apply to save.`)
                );
              }
            }
            textarea.focus();
            return;
          }
          const latest = SETTINGS.getMacros();
          if (latest.length >= maxMacros || latest.some((m) => SETTINGS.normalizeMacroName(m.name) === demo.name)) {
            return;
          }
          const next = [...latest, { name: demo.name, expansion: demo.expansion, enabled: true }];
          SETTINGS.setMacros(next);
          macroDrafts = SETTINGS.getMacros();
          macroDraftsDirty = false;
          notifySettingsChanged(true);
          renderWorkspaceMacrosTab(panel);
          return;
        }

        commitMacroDrafts(true);
        if (!Array.isArray(macroDrafts)) macroDrafts = SETTINGS.getMacros();
        if (macroDrafts.length >= maxMacros) return;
        if (macroDrafts.some((m) => SETTINGS.normalizeMacroName(m.name) === demo.name)) return;
        macroDrafts.push({
          id: 'm_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
          name: demo.name,
          expansion: demo.expansion,
          enabled: true
        });
        macroDraftsDirty = true;
        commitMacroDrafts(true);
        renderWorkspaceMacrosTab(panel);
      });
      demoBar.appendChild(chip);
    });
    panel.appendChild(demoBar);

    const bodyContainer = devEl('div', 'elm-mf-macros-body');
    panel.appendChild(bodyContainer);

    if (macroViewMode === 'source') {
      const hint = devEl('div', 'elm-mf-help',
        'Supported syntax: \\newcommand{\\PL}{\\mathrm{PL}}, \\newcommand{\\abs}[1]{\\left|#1\\right|}, \\DeclareMathOperator{\\Spec}{Spec}, \\def\\R{\\mathbb{R}}, % comments.');
      bodyContainer.appendChild(hint);

      const textarea = document.createElement('textarea');
      textarea.className = 'elm-mf-macro-source';
      textarea.rows = 11;
      textarea.spellcheck = false;
      textarea.placeholder = '% Example:\n\\newcommand{\\PL}{\\mathrm{PL}}\n\\newcommand{\\abs}[1]{\\left|#1\\right|}\n\\DeclareMathOperator{\\Spec}{Spec}';
      textarea.value = SETTINGS.formatMacrosAsPreamble(SETTINGS.getMacros());
      textarea.addEventListener('input', () => {
        syncDemoChipStates(panel, SETTINGS.parsePreambleToMacros(textarea.value).macros, SETTINGS);
      });
      bodyContainer.appendChild(textarea);

      const statusBox = devEl('div', 'elm-mf-macro-source-status');
      bodyContainer.appendChild(statusBox);

      const actions = devEl('div', 'elm-mf-actions');
      const applyBtn = devEl('button', 'elm-mf-btn-primary', 'Apply');
      applyBtn.type = 'button';
      applyBtn.addEventListener('click', () => {
        const parsed = SETTINGS.parsePreambleToMacros(textarea.value);
        statusBox.replaceChildren();
        if (parsed.errors.length > 0) {
          parsed.errors.forEach((err) => statusBox.appendChild(devEl('div', 'elm-mf-macro-error', err)));
          return;
        }
        const beforeRev = SETTINGS.getMacroRevision();
        SETTINGS.setMacros(parsed.macros);
        macroDrafts = SETTINGS.getMacros();
        macroDraftsDirty = false;
        const afterRev = SETTINGS.getMacroRevision();
        const diag = SETTINGS.getMacroDiagnostics();
        updateMacroSummaryPill(summaryEl, diag);
        // Update chip disabled states without discarding the user's status message.
        syncDemoChipStates(panel, macroDrafts, SETTINGS);
        notifySettingsChanged(beforeRev !== afterRev);
        const invalidItems = diag.items.filter((item) => !item.valid);
        statusBox.appendChild(devEl('div', 'elm-mf-macro-ok',
          `Applied ${diag.valid} active macro${diag.valid === 1 ? '' : 's'}.`));
        if (parsed.macros.length > maxMacros) {
          statusBox.appendChild(devEl('div', 'elm-mf-macro-error',
            `Only the first ${maxMacros} macros were saved (${parsed.macros.length - maxMacros} extra ignored).`));
        }
        invalidItems.forEach((item) => {
          statusBox.appendChild(devEl('div', 'elm-mf-macro-error',
            `${item.name || '(empty)'}: ${item.error || 'Invalid macro'}`));
        });
      });

      const copySrcBtn = createCopyActionButton('Copy .tex', () => textarea.value);
      actions.appendChild(applyBtn);
      actions.appendChild(copySrcBtn);
      bodyContainer.appendChild(actions);
      return;
    }

    // Table View (default)
    if (!Array.isArray(macroDrafts)) macroDrafts = SETTINGS.getMacros();
    const initialDiag = SETTINGS.validateMacros(macroDrafts);
    const activeMapForPreview = SETTINGS.getActiveMacroMap();
    const previewCells = [];

    const summarizeDiagList = (diagList) => {
      const liveMap = {};
      let valid = 0;
      let invalid = 0;
      diagList.forEach((d) => {
        if (!d.valid) invalid++;
        else if (d.enabled) {
          valid++;
          liveMap[d.name] = d.expansion;
        }
      });
      return { liveMap, valid, invalid };
    };
    const initialSummary = summarizeDiagList(initialDiag);
    updateMacroSummaryPill(summaryEl, { valid: initialSummary.valid, invalid: initialSummary.invalid });

    const refreshLivePreviews = () => {
      const diagList = SETTINGS.validateMacros(macroDrafts);
      const { liveMap, valid, invalid } = summarizeDiagList(diagList);
      updateMacroSummaryPill(summaryEl, { valid, invalid });
      syncDemoChipStates(panel, macroDrafts, SETTINGS);
      previewCells.forEach((cell, idx) => {
        if (diagList[idx]) updateMacroPreviewCell(cell, diagList[idx], liveMap);
      });
    };

    if (macroDrafts.length === 0) {
      bodyContainer.appendChild(devEl('div', 'elm-mf-empty-state',
        'No custom macros yet. Click a quick example above or "+ Add macro" to define shortcuts like \\PL \u2192 \\mathrm{PL}.'));
    } else {
      const table = devEl('table', 'elm-mf-macro-table');
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      ['On', 'Command', 'Expansion', 'Preview', ''].forEach((title) => {
        headRow.appendChild(devEl('th', null, title));
      });
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      macroDrafts.forEach((row, index) => {
        const tr = document.createElement('tr');
        tr.className = 'elm-mf-macro-row';

        const tdOn = devEl('td', 'elm-mf-col-on');
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = row.enabled !== false;
        toggle.setAttribute('aria-label', `Enable ${row.name || 'macro'}`);
        toggle.addEventListener('change', () => {
          row.enabled = toggle.checked;
          macroDraftsDirty = true;
          commitMacroDrafts(true);
          refreshLivePreviews();
        });
        tdOn.appendChild(toggle);

        const tdCmd = devEl('td', 'elm-mf-col-cmd');
        const cmdInput = document.createElement('input');
        cmdInput.type = 'text';
        cmdInput.className = 'elm-mf-input elm-mf-input-mono';
        cmdInput.placeholder = '\\PL';
        cmdInput.value = row.name;
        cmdInput.setAttribute('aria-label', 'Macro command');
        cmdInput.addEventListener('input', () => {
          row.name = cmdInput.value;
          macroDraftsDirty = true;
          refreshLivePreviews();
          commitMacroDrafts(false);
        });
        cmdInput.addEventListener('blur', () => {
          commitMacroDrafts(true);
        });
        tdCmd.appendChild(cmdInput);

        const tdExp = devEl('td', 'elm-mf-col-exp');
        const expInput = document.createElement('input');
        expInput.type = 'text';
        expInput.className = 'elm-mf-input elm-mf-input-mono';
        expInput.placeholder = '\\mathrm{PL}';
        expInput.value = row.expansion;
        expInput.setAttribute('aria-label', 'Macro expansion');
        expInput.addEventListener('input', () => {
          row.expansion = expInput.value;
          macroDraftsDirty = true;
          refreshLivePreviews();
          commitMacroDrafts(false);
        });
        expInput.addEventListener('blur', () => {
          commitMacroDrafts(true);
        });
        tdExp.appendChild(expInput);

        const tdPrev = devEl('td', 'elm-mf-col-prev');
        updateMacroPreviewCell(tdPrev, initialDiag[index], activeMapForPreview);
        previewCells.push(tdPrev);

        const tdDel = devEl('td', 'elm-mf-col-del');
        const delBtn = devEl('button', 'elm-mf-icon-delete', '\u00d7');
        delBtn.type = 'button';
        delBtn.setAttribute('aria-label', `Delete ${row.name || 'macro'}`);
        delBtn.addEventListener('click', () => {
          macroDrafts.splice(index, 1);
          macroDraftsDirty = true;
          commitMacroDrafts(true);
          renderWorkspaceMacrosTab(panel);
        });
        tdDel.appendChild(delBtn);

        tr.append(tdOn, tdCmd, tdExp, tdPrev, tdDel);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      bodyContainer.appendChild(table);
    }

    const bottomBar = devEl('div', 'elm-mf-actions elm-mf-macros-actions');
    const addBtn = devEl('button', 'elm-mf-btn-primary', '+ Add macro');
    addBtn.type = 'button';
    if (macroDrafts.length >= maxMacros) {
      addBtn.disabled = true;
      addBtn.title = `Maximum ${maxMacros} macros reached`;
    }
    addBtn.addEventListener('click', () => {
      if (!Array.isArray(macroDrafts)) macroDrafts = [];
      if (macroDrafts.length >= maxMacros) return;
      macroDrafts.push({
        id: 'draft_' + Date.now().toString(36) + '_' + macroDrafts.length,
        name: '',
        expansion: '',
        enabled: true
      });
      renderWorkspaceMacrosTab(panel);
      const inputs = panel.querySelectorAll('.elm-mf-col-cmd input');
      const last = inputs[inputs.length - 1];
      last?.focus();
    });
    bottomBar.appendChild(addBtn);
    bodyContainer.appendChild(bottomBar);
  }

  // ---- Workspace Tab 3: Prompts ----

  function renderWorkspacePromptsTab(panel) {
    panel.replaceChildren();
    const help = devEl('div', 'elm-mf-help',
      'Copy a recommended system prompt, then open Prompts in the left-hand Tools sidebar, create a new prompt, paste it, and save. Using these prompts alongside ELM Math Fixer is optional.');
    panel.appendChild(help);

    const grid = devEl('div', 'elm-mf-prompt-grid');
    PROMPT_GROUPS.forEach((group) => {
      const card = devEl('article', 'elm-mf-prompt-card');
      card.appendChild(devEl('h2', 'elm-mf-card-title', group.title));
      card.appendChild(devEl('p', 'elm-mf-card-desc', group.description));

      if (group.prompts?.[0]?.text) {
        const preview = devEl('pre', 'elm-mf-prompt-preview', group.prompts[0].text);
        card.appendChild(preview);
      }

      const actions = devEl('div', 'elm-mf-actions');
      group.prompts.forEach((prompt) => {
        actions.appendChild(createCopyActionButton(prompt.label, () => prompt.text));
      });
      card.appendChild(actions);
      grid.appendChild(card);
    });
    panel.appendChild(grid);
  }

  // ---- Workspace Tab 4 + Shared Floating Popup: Developer Diagnostics ----

  const NON_FULLDOC_PATCH_SELECTOR =
    '.elm-math-full-rendered, .elm-math-full-block, .elm-math-rescued-block, .elm-math-rescued-wrapper, .elm-math-rescued-text, .elm-math-rescued-code-rendered, .elm-math-local-rendered, .elm-math-native-brace-repair';
  const RED_KATEX_SELECTOR = '[style*="cc0000" i], [style*="rgb(204, 0, 0)"]';

  function isExcludedDiagNode(node) {
    return Boolean(
      node?.closest?.(HIDDEN_COPY_BACKUP_SELECTOR) ||
      node?.closest?.(`#${WORKSPACE_ID}, #${DEV_PANEL_ID}`)
    );
  }

  function diagPreview(el, stripHidden = true) {
    try {
      if (!el) return '';
      if (stripHidden && el.querySelector?.(HIDDEN_COPY_BACKUP_SELECTOR)) {
        const clone = el.cloneNode(true);
        clone.querySelectorAll(HIDDEN_COPY_BACKUP_SELECTOR).forEach((node) => node.remove());
        return String(clone.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 16);
      }
      return String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 16);
    } catch {
      return '';
    }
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

    root.querySelectorAll('.katex').forEach((el) => {
      if (el.parentElement?.closest?.('.katex')) return;
      if (skipExcluded && isExcludedDiagNode(el)) return;
      katexCount += 1;
      if (el.querySelector?.(RED_KATEX_SELECTOR)) redKatexNodes += 1;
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

  function analyzePageMathRepairs() {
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
        const origHolder = container?.querySelector?.(':scope > .elm-math-full-original') || null;
        const after = countFormulaStats(fullDoc, false);
        const before = origHolder
          ? countFormulaStats(origHolder, false)
          : { katexCount: 0, katexErrorNodes: 0, redKatexNodes: 0, errorCount: 0, texList: [] };

        const beforeTotal = before.katexCount + before.katexErrorNodes;
        const afterTotal = after.katexCount + after.katexErrorNodes;
        const rescued = Math.max(0, afterTotal - beforeTotal);
        const errorsCleared = Math.max(0, before.errorCount - after.errorCount);
        const redCleared = Math.max(0, before.redKatexNodes - after.redKatexNodes);
        const unmatched = countUnmatchedTex(before.texList, after.texList);
        const rewritten = Math.max(0, Math.min(after.katexCount, unmatched) - redCleared);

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
    try {
      if (!el) return '';
      if (el.querySelector?.(HIDDEN_COPY_BACKUP_SELECTOR)) {
        const clone = el.cloneNode(true);
        clone.querySelectorAll(HIDDEN_COPY_BACKUP_SELECTOR).forEach((node) => node.remove());
        return String(clone.textContent || '');
      }
      return String(el.textContent || '');
    } catch {
      return '';
    }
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
    let version = null;
    let katexVersion = null;
    let pairing = null;
    let scan = null;
    try {
      version = getExtensionVersion();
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

    const s = getSettings();
    const macroDiag = globalThis.ELMMathFixerSettings?.getMacroDiagnostics?.() || {
      total: s.macros.length,
      enabled: s.macros.filter((m) => m.enabled !== false).length,
      valid: 0,
      invalid: 0
    };
    const runtime = globalThis.ELMMathFixerRuntime;
    const core = globalThis.ELMMathFixerCore;
    let perf = null;
    try {
      perf = typeof runtime?.getPerfStats === 'function' ? runtime.getPerfStats() : null;
    } catch {
      perf = null;
    }
    let mathCoreCaches = null;
    try {
      mathCoreCaches = typeof core?.getCacheStats === 'function' ? core.getCacheStats() : null;
    } catch {
      mathCoreCaches = null;
    }
    const analysis = analysisOverride || analyzePageMathRepairs();
    const context = detectActiveChatContext(pairing);

    return {
      enabled: isFixerEnabled(),
      mode: getFixerMode(),
      version,
      katexVersion,
      context,
      settings: {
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

  function devEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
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
    if (engine === 'doc') return createDevPill('full-doc', 'ok');
    if (engine === 'gaps' || engine === 'gaps-no-op') return createDevPill(engine === 'gaps' ? 'gaps' : 'gaps (no-op)', 'ok');
    if (engine === 'gaps-partial') return createDevPill('gaps + fast', 'warn');
    if (engine.startsWith('fast')) {
      const text = engine === 'fast' ? 'fast' : (DEV_ENGINES[engine] || engine);
      return createDevPill(text, 'warn');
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
    const scanRows = (report.scan && report.scan.decisions) || [];
    const pairingPool = ((report.pairing && report.pairing.decisions) || []).map((d) => ({ ...d }));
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

    const analysis = analyzePageMathRepairs();
    const report = collectDevReport(analysis);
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
    const speedPill = lastMs === null
      ? ['Idle', 'muted']
      : lastMs < 50
        ? ['Fast', 'ok']
        : lastMs < 200
          ? ['Moderate', 'muted']
          : ['Slow', 'warn'];
    const speedVal = lastMs !== null ? formatMs(lastMs) : 'n/a';
    const speedSub = `${perf?.lastKind || 'idle'} · fetch ${perf && perf.lastFetchMs !== null ? formatMs(perf.lastFetchMs) : 'n/a'} · ${perf?.scans || 0} scans`;
    kpiGrid.appendChild(createDevKpiCard('Render Speed', speedVal, speedSub, speedPill[0], speedPill[1]));

    const pairedCount = pairingDecisions.filter((d) => d.paired).length;
    const pairingPill = scan?.degraded === true
      ? ['Fallback', 'warn']
      : pairingDecisions.length > 0 && pairedCount === pairingDecisions.length
        ? ['Aligned', 'ok']
        : pairingDecisions.length > 0
          ? ['Partial', 'warn']
          : ['No data', 'muted'];
    const pairingVal = pairingDecisions.length > 0
      ? `${pairedCount} / ${pairingDecisions.length}`
      : dom.fullDocContainers > 0
        ? `${dom.fullDocContainers} full-doc`
        : 'n/a';
    const pairingSub = scan?.degraded === true
      ? 'Fallback heuristics used on >=1 reply'
      : scan?.degraded === null
        ? 'Streaming fast preview (waiting for settle)'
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

    const runtimeCard = devEl('section', 'elm-mf-card');
    const runtimeHead = devEl('div', 'elm-mf-card-head');
    runtimeHead.appendChild(devEl('h2', 'elm-mf-card-title', 'Runtime & Features'));
    runtimeHead.appendChild(createDevPill(report.enabled ? `On (${report.mode})` : 'Off', report.enabled ? 'ok' : 'muted'));
    runtimeCard.appendChild(runtimeHead);
    const runtimeKv = devEl('div', 'elm-mf-dev-kv');
    appendDevKvRow(runtimeKv, 'Fixer', createDevPill(report.enabled ? 'On' : 'Off', report.enabled ? 'ok' : 'muted'));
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

    const perfMemCard = devEl('section', 'elm-mf-card');
    const perfMemHead = devEl('div', 'elm-mf-card-head');
    perfMemHead.appendChild(devEl('h2', 'elm-mf-card-title', 'Performance & Memory'));
    perfMemHead.appendChild(createDevPill(`${dom.katexNodes} KaTeX`, 'muted'));
    perfMemCard.appendChild(perfMemHead);
    const perfMemKv = devEl('div', 'elm-mf-dev-kv');
    appendDevKvRow(
      perfMemKv,
      'Last render',
      perf && perf.lastRenderMs !== null
        ? `${formatMs(perf.lastRenderMs)}${perf.lastKind ? ` (${perf.lastKind})` : ''}`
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
      `${dom.katexNodes} KaTeX (${dom.fullDocContainers} full-doc, ${dom.remainingErrors || 0} errors)`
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
    if (scan?.degraded === true) msgBadges.appendChild(createDevPill('Fallback used', 'warn'));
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
      appendDevKvRow(scanKv, 'Scan kind', scan.kind || 'n/a');
      appendDevKvRow(scanKv, 'Container jobs', scan.jobs);
      const timingParts = [];
      if (scan.renderMs !== null && scan.renderMs !== undefined) timingParts.push(`render ${formatMs(scan.renderMs)}`);
      if (scan.fetchMs !== null && scan.fetchMs !== undefined) timingParts.push(`fetch ${formatMs(scan.fetchMs)}`);
      appendDevKvRow(scanKv, 'Timing', timingParts.length > 0 ? timingParts.join(', ') : 'n/a');
      appendDevKvRow(scanKv, 'Fallback used', scan.degraded === null || scan.degraded === undefined ? 'n/a (streaming)' : String(scan.degraded));
      appendDevKvRow(scanKv, 'Recorded', devAge(scan.at));
    }
    internalsGrid.appendChild(scanKv);

    rawDetails.appendChild(internalsGrid);
    frag.appendChild(rawDetails);
    body.replaceChildren(frag);
    if (scroller) scroller.scrollTop = savedScrollTop;
    body.scrollTop = savedBodyScrollTop;
  }

  function renderWorkspaceDeveloperTab(panel) {
    panel.replaceChildren();
    const topbar = devEl('div', 'elm-mf-dev-topbar');
    topbar.appendChild(devEl('div', 'elm-mf-help',
      'In-memory diagnostics (same live data as Alt+click on the top-bar Fixer switch). JSON includes chat identifiers and short previews; review before sharing.'));
    const body = devEl('div', 'elm-mf-devbody elm-mf-dev-dashboard');
    const actions = buildDiagnosticsActions(() => {
      const workspace = document.getElementById(WORKSPACE_ID);
      if (body.isConnected && workspace && !workspace.hidden && workspaceActiveTab === 'developer') {
        renderDiagnosticsDashboard(body, { compact: false });
      }
    });
    topbar.appendChild(actions);
    panel.appendChild(topbar);
    panel.appendChild(body);
    renderDiagnosticsDashboard(body, { compact: false });
  }

  // ---- Workspace Tab 5: About ----

  const CHROME_STORE_URL = 'https://chromewebstore.google.com/detail/elm-math-fixer/llkakngbkhmnfopiidofpnfacmiboddd';
  const GITHUB_REPO_URL = 'https://github.com/lambdacdm/ELM-Math-Fixer';
  const GITHUB_RELEASES_URL = 'https://github.com/lambdacdm/ELM-Math-Fixer/releases';

  function getInstallSource() {
    try {
      const updateUrl = globalThis.chrome?.runtime?.getManifest?.()?.update_url;
      return updateUrl ? 'cws' : 'local';
    } catch {
      return 'local';
    }
  }

  function createExternalLink(label, href) {
    const link = devEl('a', 'elm-mf-link-btn', label);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function renderWorkspaceAboutTab(panel) {
    panel.replaceChildren();
    const stack = devEl('div', 'elm-mf-ws-stack');

    const currentVersion = getExtensionVersion();
    const katexVersion = (globalThis.katex && globalThis.katex.version) || 'n/a';
    const installSource = getInstallSource();

    // Card 1: Version & Install Source
    const verCard = devEl('section', 'elm-mf-card');
    verCard.appendChild(devEl('h2', 'elm-mf-card-title', 'Version'));

    const metaGrid = devEl('div', 'elm-mf-about-meta');
    [
      ['Extension version', 'v' + currentVersion],
      ['Bundled KaTeX', String(katexVersion)],
      ['Install source', installSource === 'cws' ? 'Chrome Web Store (auto-updates)' : 'Local / Unpacked (manual updates)']
    ].forEach(([label, val]) => {
      const row = devEl('div', 'elm-mf-about-meta-row');
      row.appendChild(devEl('span', 'elm-mf-about-meta-label', label));
      row.appendChild(devEl('span', 'elm-mf-about-meta-value', val));
      metaGrid.appendChild(row);
    });
    verCard.appendChild(metaGrid);
    stack.appendChild(verCard);

    // Card 2: Links
    const linksCard = devEl('section', 'elm-mf-card');
    linksCard.appendChild(devEl('h2', 'elm-mf-card-title', 'Links'));
    linksCard.appendChild(devEl('p', 'elm-mf-card-desc',
      'Chrome Web Store builds update automatically after Google review and may briefly trail behind GitHub Releases.'));
    const linkActions = devEl('div', 'elm-mf-actions');
    linkActions.appendChild(createExternalLink('Chrome Web Store', CHROME_STORE_URL));
    linkActions.appendChild(createExternalLink('GitHub Repository', GITHUB_REPO_URL));
    linkActions.appendChild(createExternalLink('GitHub Releases', GITHUB_RELEASES_URL));
    linksCard.appendChild(linkActions);
    stack.appendChild(linksCard);

    // Card 3: Privacy & Disclaimer
    const privacyCard = devEl('section', 'elm-mf-card');
    privacyCard.appendChild(devEl('h2', 'elm-mf-card-title', 'Privacy & Disclaimer'));
    privacyCard.appendChild(devEl('p', 'elm-mf-card-desc',
      'ELM Math Fixer is an independent third-party extension and is not developed, maintained, reviewed, endorsed, or affiliated with the University of Edinburgh, EDINA, or the ELM platform.'));
    privacyCard.appendChild(devEl('p', 'elm-mf-card-desc',
      'All math repairs, copy preferences, and custom LaTeX macros are stored and processed strictly locally in your browser on https://elm.edina.ac.uk/. This extension requests no extra permissions, makes zero external network requests, and never collects or transmits user data.'));
    stack.appendChild(privacyCard);

    panel.appendChild(stack);
  }

  // ---- Workspace Shell ----

  function showNavTransitionCurtain(snapshot) {
    document.querySelectorAll('.elm-mf-nav-curtain').forEach((el) => el.remove());
    if (!document.body || !snapshot) return null;

    const curtain = document.createElement('div');
    curtain.className = 'elm-mf-nav-curtain';
    curtain.setAttribute('aria-hidden', 'true');
    curtain.style.top = snapshot.top || '0px';
    curtain.style.left = snapshot.left || '0px';
    curtain.style.right = snapshot.right || '0px';
    if (snapshot.backgroundColor) curtain.style.backgroundColor = snapshot.backgroundColor;
    if (snapshot.borderTopLeftRadius && snapshot.borderTopLeftRadius !== '0px') {
      curtain.style.borderTopLeftRadius = snapshot.borderTopLeftRadius;
      curtain.style.borderTopRightRadius = snapshot.borderTopRightRadius || snapshot.borderTopLeftRadius;
    }
    document.body.appendChild(curtain);

    const startUrl = location.href;
    let dismissed = false;
    let urlPoll = null;
    let hardTimer = null;
    let settleTimer = null;
    let removeTimer = null;

    const fadeAndRemove = () => {
      if (dismissed) return;
      dismissed = true;
      if (urlPoll !== null) clearInterval(urlPoll);
      if (hardTimer !== null) clearTimeout(hardTimer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      urlPoll = null;
      hardTimer = null;
      settleTimer = null;
      curtain.style.opacity = '0';
      removeTimer = setTimeout(() => {
        curtain.remove();
        removeTimer = null;
      }, 120);
    };

    urlPoll = setInterval(() => {
      if (location.href !== startUrl) {
        if (urlPoll !== null) {
          clearInterval(urlPoll);
          urlPoll = null;
        }
        settleTimer = setTimeout(fadeAndRemove, 60);
      }
    }, 40);

    hardTimer = setTimeout(fadeAndRemove, 280);
    return curtain;
  }

  function renderWorkspaceActiveTab(workspace) {
    const el = workspace || document.getElementById(WORKSPACE_ID);
    if (!el) return;
    el.querySelectorAll('.elm-mf-ws-tab').forEach((tabBtn) => {
      const active = tabBtn.dataset.tab === workspaceActiveTab;
      tabBtn.classList.toggle('is-active', active);
      tabBtn.setAttribute('aria-selected', String(active));
    });
    const tabPanel = el.querySelector('.elm-mf-ws-tabpanel');
    if (!tabPanel) return;
    if (workspaceActiveTab === 'macros') renderWorkspaceMacrosTab(tabPanel);
    else if (workspaceActiveTab === 'copy') renderWorkspaceCopyToolsTab(tabPanel);
    else if (workspaceActiveTab === 'prompts') renderWorkspacePromptsTab(tabPanel);
    else if (workspaceActiveTab === 'developer') renderWorkspaceDeveloperTab(tabPanel);
    else renderWorkspaceAboutTab(tabPanel);
  }

  function buildWorkspace() {
    const old = document.getElementById(WORKSPACE_ID);
    if (old) old.remove();

    const workspace = document.createElement('section');
    workspace.id = WORKSPACE_ID;
    workspace.hidden = true;
    workspace.setAttribute('aria-label', 'ELM Math Fixer Settings');

    const inner = devEl('div', 'elm-mf-ws-inner');

    const backBtn = devEl('button', 'elm-mf-ws-back');
    backBtn.type = 'button';
    const backIcon = createChevronLeftIconSvg();
    backIcon.setAttribute('width', '13');
    backIcon.setAttribute('height', '13');
    backBtn.appendChild(backIcon);
    backBtn.appendChild(devEl('span', null, 'Back to current chat'));
    backBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const ws = document.getElementById(WORKSPACE_ID);
      const snapshot = ws
        ? {
          top: ws.style.top || '0px',
          left: ws.style.left || '0px',
          right: ws.style.right || '0px',
          backgroundColor: ws.style.backgroundColor || '',
          borderTopLeftRadius: ws.style.borderTopLeftRadius || '',
          borderTopRightRadius: ws.style.borderTopRightRadius || ''
        }
        : null;
      toggleWorkspace(false);
      const nativeBack = findNativeBackToChatControl();
      if (nativeBack) {
        if (snapshot) showNavTransitionCurtain(snapshot);
        try {
          nativeBack.click();
        } catch {
          // Ignore host navigation errors.
        }
      }
    });
    inner.appendChild(backBtn);

    const header = devEl('div', 'elm-mf-ws-header');
    const titleRow = devEl('div', 'elm-mf-ws-title-row');
    titleRow.appendChild(devEl('h1', 'elm-mf-ws-title', 'ELM Math Fixer'));
    titleRow.appendChild(devEl('span', 'elm-mf-ws-version', 'v' + getExtensionVersion()));
    header.appendChild(titleRow);
    header.appendChild(devEl('p', 'elm-mf-ws-subtitle',
      'Configure custom LaTeX macros, copy tools, recommended prompts, diagnostics, and extension info locally in your browser.'));
    header.appendChild(devEl('p', 'elm-mf-ws-disclaimer',
      'Independent third-party extension, not affiliated with ELM, EDINA, or the University of Edinburgh. No user data is collected.'));
    inner.appendChild(header);

    const tabList = devEl('div', 'elm-mf-ws-tabs');
    tabList.setAttribute('role', 'tablist');
    [
      { id: 'macros', label: 'LaTeX Macros' },
      { id: 'copy', label: 'Copy Tools' },
      { id: 'prompts', label: 'Prompts' },
      { id: 'developer', label: 'Developer' },
      { id: 'about', label: 'About' }
    ].forEach((tab) => {
      const btn = devEl('button', 'elm-mf-ws-tab', tab.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.dataset.tab = tab.id;
      btn.addEventListener('click', () => {
        if (workspaceActiveTab === 'macros' && macroViewMode === 'table' && (macroDraftsDirty || macroSaveTimer !== null)) {
          commitMacroDrafts(true);
        }
        workspaceActiveTab = tab.id;
        macroDrafts = globalThis.ELMMathFixerSettings?.getMacros?.() || [];
        macroDraftsDirty = false;
        renderWorkspaceActiveTab(workspace);
      });
      tabList.appendChild(btn);
    });
    inner.appendChild(tabList);

    const tabPanel = devEl('div', 'elm-mf-ws-tabpanel');
    tabPanel.setAttribute('role', 'tabpanel');
    inner.appendChild(tabPanel);

    workspace.appendChild(inner);
    document.body.appendChild(workspace);
    return workspace;
  }

  function toggleWorkspace(force) {
    let workspace = document.getElementById(WORKSPACE_ID);
    const show = force !== undefined ? force === true : !(workspace && !workspace.hidden);
    if (!show) {
      if (workspaceActiveTab === 'macros' && macroViewMode === 'table' && (macroDraftsDirty || macroSaveTimer !== null)) {
        commitMacroDrafts(true);
      }
      if (workspace) workspace.hidden = true;
      setWorkspaceGlobalListeners(false);
      updateWorkspaceLauncherState();
      return;
    }

    if (!workspace || !workspace.isConnected) workspace = buildWorkspace();
    // Sample underlying ELM surface & Back link BEFORE showing the overlay
    // (when closed, elementsFromPoint hits the live ELM pane directly).
    const wasHidden = workspace.hidden;
    if (wasHidden) {
      const base = computeWorkspaceBaseBounds();
      sampleNativeMainSurface(base.top, base.left);
      sampleNativeBackButtonStyle();
    } else if (workspaceActiveTab === 'macros' && macroViewMode === 'table' && (macroDraftsDirty || macroSaveTimer !== null)) {
      commitMacroDrafts(true);
    }
    workspaceOpenedUrl = location.href;
    macroDrafts = globalThis.ELMMathFixerSettings?.getMacros?.() || [];
    macroDraftsDirty = false;
    workspace.hidden = false;
    positionWorkspace(workspace);
    setWorkspaceGlobalListeners(true);
    renderWorkspaceActiveTab(workspace);
    updateWorkspaceLauncherState();
  }

  function attachWorkspaceLauncher(button) {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const ws = document.getElementById(WORKSPACE_ID);
      if (ws && !ws.hidden) return;
      toggleWorkspace(true);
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
    const workspace = document.getElementById(WORKSPACE_ID);
    if (workspace && !workspace.hidden && location.href !== workspaceOpenedUrl) {
      toggleWorkspace(false);
    }

    const hasElmChatUi = document.querySelector(CONTAINER_SELECTOR) ||
      findSidebarLabel('Prompts') ||
      getChatInputRect();
    if (!hasElmChatUi) return;

    let button = document.getElementById(PROMPT_BUTTON_ID);
    if (!button) {
      button = document.createElement('button');
      button.id = PROMPT_BUTTON_ID;
      button.type = 'button';
      button.setAttribute('aria-label', 'Math Fixer');

      const icon = document.createElement('span');
      icon.className = 'elm-mf-launcher-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = 'fx';

      const label = document.createElement('span');
      label.className = 'elm-mf-launcher-label';
      label.textContent = 'Math Fixer';

      button.appendChild(icon);
      button.appendChild(label);
      attachWorkspaceLauncher(button);
    }

    placePromptButton(button);
    ensureFixerToggle(button);
    ensureUserCopyButtons();
    updateWorkspaceLauncherState(button);
    if (workspace && !workspace.hidden) positionWorkspace(workspace);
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
      const devPanel = document.getElementById(DEV_PANEL_ID);
      const toggle = document.getElementById(FIXER_TOGGLE_ID);
      if (toggle && devPanel && !devPanel.hidden) positionPromptPanel(devPanel, toggle);
      const workspace = document.getElementById(WORKSPACE_ID);
      if (workspace && !workspace.hidden) positionWorkspace(workspace);
    }, 120);
  });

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
      if (workspaceActiveTab === 'macros' && macroViewMode === 'table' && (macroDraftsDirty || macroSaveTimer !== null)) {
        commitMacroDrafts(true);
      }
      workspaceActiveTab = 'developer';
      toggleWorkspace(true);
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
      if (panel.isConnected && !panel.hidden) renderDevPanel(panel);
    });
    // Actions first: the diagnostic body can grow taller than the viewport
    // (the panel scrolls), so the buttons stay reachable without scrolling.
    panel.appendChild(actions);
    panel.appendChild(body);

    document.body.appendChild(panel);
    return panel;
  }

  function renderDevPanel(panel) {
    let body = panel.querySelector('.elm-mf-devbody');
    if (!body) {
      body = document.createElement('div');
      body.className = 'elm-mf-devbody elm-mf-dev-dashboard elm-mf-dev-compact';
      panel.appendChild(body);
    } else {
      body.classList.add('elm-mf-dev-dashboard', 'elm-mf-dev-compact');
    }
    renderDiagnosticsDashboard(body, { compact: true });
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
    if (toggle) positionPromptPanel(panel, toggle);
    setDevPanelGlobalListeners(true);
  }


  globalThis.ELMMathFixerUI = {
    ensurePromptLauncher,
    isFixerEnabled,
    setFixerEnabled,
    getFixerMode,
    setFixerMode,
    setFullDegraded,
    toggleDevPanel,
    toggleWorkspace,
    refreshOpenDevViews,
    isDevEnabled,
    promptButtonId: PROMPT_BUTTON_ID,
    fixerToggleId: FIXER_TOGGLE_ID,
    workspaceId: WORKSPACE_ID,
    devPanelId: DEV_PANEL_ID
  };

  globalThis.ELMMathFixerSettings?.onChange?.((_, meta) => {
    if (!meta?.fromStorage) return;
    try {
      globalThis.ELMMathFixerRuntime?.reapplyForSettingsChange?.({ rerenderMath: Boolean(meta.macrosChanged) });
    } catch (error) {
      warn('failed to apply cross-tab settings change:', error);
    }
    const workspace = document.getElementById(WORKSPACE_ID);
    if (workspace && !workspace.hidden) {
      if (!(workspaceActiveTab === 'macros' && macroDraftsDirty)) {
        macroDrafts = globalThis.ELMMathFixerSettings?.getMacros?.() || [];
        macroDraftsDirty = false;
        renderWorkspaceActiveTab(workspace);
      }
    }
    refreshOpenDevViews();
  });

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => {
      if (!Array.isArray(macroDrafts) || (!macroDraftsDirty && macroSaveTimer === null)) return;
      clearTimeout(macroSaveTimer);
      macroSaveTimer = null;
      macroDraftsDirty = false;
      try {
        globalThis.ELMMathFixerSettings?.setMacros?.(macroDrafts);
      } catch {
        // Best-effort draft save on pagehide without DOM rerender.
      }
    });
  }

  log('UI module loaded');
})();
