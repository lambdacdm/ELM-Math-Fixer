(function () {
  'use strict';

  const CORE = globalThis.ELMMathFixerCore;
  const CONTAINER_SELECTOR = CORE.CONTAINER_SELECTOR;
  const DEBUG = false;
  const PROMPT_BUTTON_ID = 'elm-math-fixer-prompt-button';
  const FIXER_TOGGLE_ID = 'elm-math-fixer-toggle';
  const WORKSPACE_ID = 'elm-math-fixer-workspace';
  const DEV_PANEL_ID = 'elm-math-fixer-dev-panel';
  const USER_COPY_BUTTON_CLASS = 'elm-mf-user-copy';
  const USER_COPY_SLOT_CLASS = 'elm-mf-user-copy-slot';
  const HIDDEN_COPY_BACKUP_SELECTOR = `${CORE.HIDDEN_BACKUP_SELECTOR}, .elm-math-full-hidden`;
  const FIXER_ENABLED_STORAGE_KEY = 'elmMathFixerEnabled';
  const FIXER_MODE_STORAGE_KEY = 'elmMathFixerMode';
  let fixerEnabledFallback = true;
  let fullDegraded = false;
  // Guards toggle-initiated scroll chains against rapid re-clicks: each click
  // bumps the token and stale rAF callbacks no-op.
  let toggleScrollToken = 0;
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
  function scheduleSettledScrollVerify(saved, clickToken, scrollWatch, options = {}) {
    if (!saved && !options.hasMemoryTarget) {
      scrollWatch?.stop?.();
      return;
    }
    const verifyUrl = options.url || location.href;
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
      if (scrollWatch.wasInteracted()) {
        toggleScrollMemory = null;
        scrollWatch.stop();
        return;
      }
      scrollWatch.stop();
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

  const MODE_BAR_ITEMS = [
    { mode: 'off', label: 'Off', title: 'Restore original page' },
    { mode: 'lite', label: 'Lite', title: 'Lightweight DOM repair only' },
    { mode: 'raw', label: 'Raw', title: 'Render from raw Markdown only' },
    { mode: 'auto', label: 'Auto', title: 'Lite during streaming -> Raw when finished -> Lite fallback' }
  ];

  function normalizeSelectedRepairMode(mode) {
    if (mode === 'lite' || mode === 'fast') return 'lite';
    if (mode === 'raw') return 'raw';
    return 'auto';
  }

  function getActiveRepairMode() {
    return normalizeSelectedRepairMode(getSettings().repairMode);
  }

  function getTopBarControlStyle() {
    return getSettings().topBarControl === 'bar' ? 'bar' : 'switch';
  }

  function getFixerMode() {
    return isFixerEnabled() ? getActiveRepairMode() : 'off';
  }

  function persistRepairModeSetting(mode) {
    const settingsMod = globalThis.ELMMathFixerSettings;
    const normalized = normalizeSelectedRepairMode(mode);
    try {
      const current = settingsMod?.getSettings?.();
      if (current && current.repairMode === normalized) return;
      settingsMod?.updateSettings?.({ repairMode: normalized });
    } catch {
      // Settings persistence is best-effort.
    }
  }

  function setFixerMode(mode) {
    if (mode === 'off') {
      setFixerEnabled(false);
      return;
    }
    if (mode === 'fast' || mode === 'lite' || mode === 'raw' || mode === 'auto' || mode === 'full') {
      setFixerEnabled(true);
      persistRepairModeSetting(mode);
    }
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
  // The accent color is purely cosmetic and rarely changes; cache per theme key
  // so steady-state UI ticks and :hover transitions do not trigger getComputedStyle sweeps.
  let accentColorCache = { color: null, initialized: false, themeKey: '', hadRoots: false };
  const sidebarLabelCache = new Map();

  function getAccentThemeKey() {
    const root = document.documentElement;
    const body = document.body;
    return [
      root?.className || '',
      root?.getAttribute?.('data-theme') || '',
      body?.className || '',
      body?.getAttribute?.('style') || '',
      body?.getAttribute?.('data-theme') || ''
    ].join('|');
  }

  function getControlRect(el) {
    if (!el) return null;
    if (uiTickCache) {
      if (!uiTickCache.controlRects) uiTickCache.controlRects = new WeakMap();
      const hit = uiTickCache.controlRects.get(el);
      if (hit) return hit;
      const rect = el.getBoundingClientRect();
      uiTickCache.controlRects.set(el, rect);
      return rect;
    }
    return el.getBoundingClientRect();
  }

  function isVisible(el) {
    const rect = getControlRect(el);
    return Boolean(rect && rect.width > 0 && rect.height > 0);
  }

  function isExtensionToolbarControl(control) {
    if (
      control.id === PROMPT_BUTTON_ID ||
      control.id === FIXER_TOGGLE_ID ||
      control.id === WORKSPACE_ID ||
      control.id === DEV_PANEL_ID ||
      control.classList?.contains(USER_COPY_BUTTON_CLASS) ||
      control.classList?.contains(USER_COPY_SLOT_CLASS)
    ) {
      return true;
    }
    return Boolean(control.closest?.(`#${PROMPT_BUTTON_ID}, #${FIXER_TOGGLE_ID}, #${WORKSPACE_ID}, #${DEV_PANEL_ID}, .${USER_COPY_SLOT_CLASS}`));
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
    const themeKey = getAccentThemeKey();
    if (accentColorCache.initialized && accentColorCache.themeKey === themeKey) {
      if (accentColorCache.color !== null || accentColorCache.hadRoots) {
        return accentColorCache.color;
      }
      if (getVisibleTopBarControls().length === 0) return null;
    }
    const roots = getVisibleTopBarControls();
    const { color, skippedHovered } = readElmAccentColorUncached(roots);
    accentColorCache = {
      color,
      initialized: true,
      themeKey,
      hadRoots: roots.length > 0 && !skippedHovered
    };
    return color;
  }

  function readElmAccentColorUncached(roots = getVisibleTopBarControls()) {
    let best = null;
    let skippedHovered = false;

    roots.forEach((root) => {
      if (root.matches?.(':hover')) {
        skippedHovered = true;
        return;
      }
      [root, ...root.querySelectorAll('*')].forEach((node) => {
        if (node.closest?.(`#${PROMPT_BUTTON_ID}, #${FIXER_TOGGLE_ID}`)) return;
        if (node !== root && node.matches?.(':hover')) {
          skippedHovered = true;
          return;
        }
        const rect = getControlRect(node);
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

    return { color: best?.color || null, skippedHovered };
  }

  const BUNDLED_KATEX_FONTS = [
    ['KaTeX_AMS', 'KaTeX_AMS-Regular.woff2', '400', 'normal'],
    ['KaTeX_Caligraphic', 'KaTeX_Caligraphic-Bold.woff2', '700', 'normal'],
    ['KaTeX_Caligraphic', 'KaTeX_Caligraphic-Regular.woff2', '400', 'normal'],
    ['KaTeX_Fraktur', 'KaTeX_Fraktur-Bold.woff2', '700', 'normal'],
    ['KaTeX_Fraktur', 'KaTeX_Fraktur-Regular.woff2', '400', 'normal'],
    ['KaTeX_Main', 'KaTeX_Main-Bold.woff2', '700', 'normal'],
    ['KaTeX_Main', 'KaTeX_Main-BoldItalic.woff2', '700', 'italic'],
    ['KaTeX_Main', 'KaTeX_Main-Italic.woff2', '400', 'italic'],
    ['KaTeX_Main', 'KaTeX_Main-Regular.woff2', '400', 'normal'],
    ['KaTeX_Math', 'KaTeX_Math-BoldItalic.woff2', '700', 'italic'],
    ['KaTeX_Math', 'KaTeX_Math-Italic.woff2', '400', 'italic'],
    ['KaTeX_SansSerif', 'KaTeX_SansSerif-Bold.woff2', '700', 'normal'],
    ['KaTeX_SansSerif', 'KaTeX_SansSerif-Italic.woff2', '400', 'italic'],
    ['KaTeX_SansSerif', 'KaTeX_SansSerif-Regular.woff2', '400', 'normal'],
    ['KaTeX_Script', 'KaTeX_Script-Regular.woff2', '400', 'normal'],
    ['KaTeX_Size1', 'KaTeX_Size1-Regular.woff2', '400', 'normal'],
    ['KaTeX_Size2', 'KaTeX_Size2-Regular.woff2', '400', 'normal'],
    ['KaTeX_Size3', 'KaTeX_Size3-Regular.woff2', '400', 'normal'],
    ['KaTeX_Size4', 'KaTeX_Size4-Regular.woff2', '400', 'normal'],
    ['KaTeX_Typewriter', 'KaTeX_Typewriter-Regular.woff2', '400', 'normal']
  ];
  let bundledFontsRegistered = false;

  function registerBundledKatexFonts() {
    if (bundledFontsRegistered) return;
    bundledFontsRegistered = true;
    try {
      const getURL = globalThis.chrome?.runtime?.getURL;
      if (typeof getURL !== 'function' || typeof FontFace !== 'function' || !document?.fonts?.add) return;
      for (let i = 0; i < BUNDLED_KATEX_FONTS.length; i++) {
        const [family, file, weight, style] = BUNDLED_KATEX_FONTS[i];
        const url = getURL(`katex/fonts/${file}`);
        if (!url) continue;
        const face = new FontFace(family, `url("${url}") format("woff2")`, { weight, style });
        document.fonts.add(face);
      }
    } catch {
      // Fall back silently to host/system fonts when extension font loading is unavailable.
    }
  }

  function applyElmAccentColor(accent, promptButton, toggle) {
    if (!accent) return;
    [document.documentElement, promptButton, toggle].forEach((control) => {
      if (control?.style && control.style.getPropertyValue('--elm-mf-accent') !== accent) {
        control.style.setProperty('--elm-mf-accent', accent);
      }
    });
  }

  function setStyleIfChanged(styleObj, prop, value) {
    if (styleObj[prop] !== value) styleObj[prop] = value;
  }

  const FONT_STYLE_PROPS = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing'];

  function applyFontStyles(target, source, options = {}) {
    const { includeColor = false, useDiff = false, asPlainObject = false } = options;
    const props = includeColor ? ['color', ...FONT_STYLE_PROPS] : FONT_STYLE_PROPS;
    if (asPlainObject) {
      const obj = {};
      props.forEach((prop) => { obj[prop] = source[prop]; });
      return obj;
    }
    props.forEach((prop) => {
      if (useDiff) setStyleIfChanged(target, prop, source[prop]);
      else target[prop] = source[prop];
    });
  }

  function applyToggleLabelFont(toggle, font) {
    if (!font) return;
    const switchLabels = toggle.querySelectorAll('.elm-mf-switch-label');
    switchLabels.forEach((label) => applyFontStyles(label.style, font, { useDiff: true }));
    if (font.fontFamily) {
      const modeLabels = toggle.querySelectorAll('.elm-mf-mode-label');
      modeLabels.forEach((label) => setStyleIfChanged(label.style, 'fontFamily', font.fontFamily));
    }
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

  let cachedComposerEl = null;

  function getChatInputRectUncached() {
    if (cachedComposerEl?.isConnected) {
      const rect = getControlRect(cachedComposerEl);
      if (rect && rect.width > 0 && rect.height > 0 && rect.top > window.innerHeight * 0.5) return rect;
      cachedComposerEl = null;
    }
    const textareas = document.getElementsByTagName('textarea');
    for (let i = 0; i < textareas.length; i++) {
      const input = textareas[i];
      const rect = getControlRect(input);
      if (rect && rect.width > 0 && rect.height > 0 && rect.top > window.innerHeight * 0.5) {
        cachedComposerEl = input;
        return rect;
      }
    }
    const editables = document.querySelectorAll('[contenteditable="true"], [contenteditable=""]');
    for (let i = 0; i < editables.length; i++) {
      const input = editables[i];
      const rect = getControlRect(input);
      if (rect && rect.width > 0 && rect.height > 0 && rect.top > window.innerHeight * 0.5) {
        cachedComposerEl = input;
        return rect;
      }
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
  function getTopBarBandControls() {
    if (uiTickCache?.topBarBand) return uiTickCache.topBarBand;
    const band = getTopBarBandControlsUncached();
    if (uiTickCache) uiTickCache.topBarBand = band;
    return band;
  }

  function getVisibleTopBarControls() {
    if (uiTickCache?.topBarControls) return uiTickCache.topBarControls;
    const band = getTopBarBandControls();
    if (band.length === 0) {
      if (uiTickCache) uiTickCache.topBarControls = band;
      return band;
    }
    const exposed = band.filter(
      (control) => !isAnchorCoveredByOverlay(getControlRect(control))
    );
    const controls = exposed.length > 0 ? exposed : band;
    if (uiTickCache) uiTickCache.topBarControls = controls;
    return controls;
  }

  const TOP_BAR_CONTROL_SELECTOR = 'button, a, [role="button"], [role="switch"], input[type="checkbox"], mat-slide-toggle, .mat-slide-toggle';
  const TOP_BAR_REJECT_TAGS = new Set(['MAIN', 'ARTICLE', 'UL', 'OL', 'LI', 'P', 'TD', 'TH', 'MARKDOWN', 'PRE', 'CODE', 'SVG', 'MATH', 'SCRIPT', 'STYLE']);
  const TOP_BAR_REJECT_CLASSES = [
    'markdown',
    'markdown-container',
    'message-content',
    'response',
    'markdown-user',
    'response-ai',
    'katex',
    'elm-math-full-doc',
    'elm-math-full-original',
    USER_COPY_SLOT_CLASS,
    USER_COPY_BUTTON_CLASS
  ];
  let cachedTopBarRoot = null;

  function findTopBarContainerRoot(band) {
    if (!Array.isArray(band) || band.length < 2) return null;
    let root = band[0]?.parentElement || null;
    while (root && root !== document.body && root !== document.documentElement) {
      let containsAll = true;
      for (let i = 1; i < band.length; i++) {
        if (!root.contains(band[i])) {
          containsAll = false;
          break;
        }
      }
      if (containsAll) break;
      root = root.parentElement;
    }
    if (!root || root === document.body || root === document.documentElement) return null;
    // Climb to the enclosing header bar (so late-mounted siblings in the same
    // bar are included), stopping before the full-page layout wrapper.
    let best = root;
    let parent = root.parentElement;
    for (let depth = 0; depth < 3 && parent && parent !== document.body && parent !== document.documentElement; depth++) {
      if (isContentControl(parent)) break;
      const r = getControlRect(parent);
      if (!r || r.height <= 0 || r.height > 120 || !isInTopBarRegion(r)) break;
      if (parent.querySelector?.(CONTAINER_SELECTOR)) break;
      best = parent;
      parent = parent.parentElement;
    }
    if (isContentControl(best) || best.querySelector?.(CONTAINER_SELECTOR)) return null;
    return best;
  }

  function pickTopBarFromCandidates(rawControls, composerRect, minLeft) {
    const candidates = [];
    for (let i = 0; i < rawControls.length; i++) {
      const control = rawControls[i];
      if (isExtensionToolbarControl(control)) continue;
      // Body content links (e.g. search result lists) must never anchor the
      // top bar placement, even when they satisfy the geometric filters.
      if (isContentControl(control)) continue;
      // A bare link is only a top bar control when it carries a known top bar
      // label (e.g. Support); prose links never qualify.
      if (control.tagName === 'A' && !matchesTopBarAnchor(control)) continue;
      const rect = getControlRect(control);
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;
      if (!(isInTopBarRegion(rect) && rect.height >= 20 && rect.height <= 64 && rect.left > minLeft)) {
        continue;
      }
      // Controls at or below the composer input belong to the composer row.
      if (composerRect && rect.top >= composerRect.top - 8) continue;
      candidates.push(control);
    }
    if (candidates.length === 0) return [];

    const bands = [];
    candidates.forEach((control) => {
      const rect = getControlRect(control);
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

    // Sort left-to-right here without running overlay hit-tests yet so
    // getLeftmostTopBarControl() only hit-tests the leftmost control(s).
    return topBarBand.controls
      .slice()
      .sort((a, b) => getControlRect(a).left - getControlRect(b).left);
  }

  function getTopBarBandControlsUncached() {
    const composerRect = getChatInputRect();
    const minLeft = window.innerWidth * 0.38;
    const headerRoots = typeof document.getElementsByTagName === 'function'
      ? document.getElementsByTagName('header')
      : document.querySelectorAll('header, [role="banner"]');
    if (headerRoots.length > 0) {
      const headerControls = [];
      for (let r = 0; r < headerRoots.length; r++) {
        const list = headerRoots[r].querySelectorAll(TOP_BAR_CONTROL_SELECTOR);
        for (let i = 0; i < list.length; i++) headerControls.push(list[i]);
      }
      if (headerControls.length > 0) {
        const hit = pickTopBarFromCandidates(headerControls, composerRect, minLeft);
        if (hit.length > 0) return hit;
      }
    }
    if (cachedTopBarRoot) {
      if (cachedTopBarRoot.isConnected && !isContentControl(cachedTopBarRoot)) {
        const cachedControls = cachedTopBarRoot.querySelectorAll(TOP_BAR_CONTROL_SELECTOR);
        if (cachedControls.length > 0 && cachedControls.length <= 40) {
          const hit = pickTopBarFromCandidates(cachedControls, composerRect, minLeft);
          if (hit.length > 0) return hit;
        }
      }
      cachedTopBarRoot = null;
    }
    if (!document.body) return [];
    const walkedControls = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT,
      (el) => {
        if (
          el.id === PROMPT_BUTTON_ID ||
          el.id === FIXER_TOGGLE_ID ||
          el.id === WORKSPACE_ID ||
          el.id === DEV_PANEL_ID
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        const tag = el.tagName;
        if (TOP_BAR_REJECT_TAGS.has(tag)) return NodeFilter.FILTER_REJECT;
        const cl = el.classList;
        if (cl) {
          for (let c = 0; c < TOP_BAR_REJECT_CLASSES.length; c++) {
            if (cl.contains(TOP_BAR_REJECT_CLASSES[c])) return NodeFilter.FILTER_REJECT;
          }
        }
        if (
          tag === 'BUTTON' ||
          tag === 'A' ||
          tag === 'MAT-SLIDE-TOGGLE' ||
          (tag === 'INPUT' && el.type === 'checkbox') ||
          cl?.contains('mat-slide-toggle') ||
          el.getAttribute('role') === 'button' ||
          el.getAttribute('role') === 'switch'
        ) {
          return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_SKIP;
      }
    );
    let node;
    while ((node = walker.nextNode())) walkedControls.push(node);
    const band = pickTopBarFromCandidates(walkedControls, composerRect, minLeft);
    if (band.length > 0) {
      const root = findTopBarContainerRoot(band);
      if (root && root.querySelectorAll(TOP_BAR_CONTROL_SELECTOR).length <= 40) {
        cachedTopBarRoot = root;
      }
    }
    return band;
  }

  function getLeftmostTopBarControl() {
    const band = getTopBarBandControls();
    if (band.length === 0) return null;
    for (let i = 0; i < band.length; i++) {
      if (!isAnchorCoveredByOverlay(getControlRect(band[i]))) return band[i];
    }
    return band[0];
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
    const rect = getControlRect(leftmost);

    if (lastCompactAnchorControl && lastCompactAnchorRect && isVisible(lastCompactAnchorControl)) {
      const currentRect = getControlRect(lastCompactAnchorControl);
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
    const cacheKey = `${Math.round(rect.left)}:${Math.round(rect.top)}:${Math.round(rect.width)}:${Math.round(rect.height)}`;
    if (uiTickCache?.overlayCovered?.has(cacheKey)) {
      return uiTickCache.overlayCovered.get(cacheKey);
    }
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const topElement = document.elementsFromPoint(x, y)[0];
    let covered = false;
    if (!topElement) {
      covered = true;
    } else if (!topElement.closest(`#${FIXER_TOGGLE_ID}, #${PROMPT_BUTTON_ID}`)) {
      let node = topElement;
      for (let depth = 0; node && depth < 10; depth++) {
        if (node === document.body || node === document.documentElement) break;
        const nodeRect = node.getBoundingClientRect();
        const zIndex = Number.parseInt(getComputedStyle(node).zIndex, 10) || 0;
        if (zIndex >= 100 && nodeRect.height > 150 && nodeRect.height > rect.height * 1.8) {
          covered = true;
          break;
        }
        node = node.parentElement;
      }
    }
    if (uiTickCache) {
      if (!uiTickCache.overlayCovered) uiTickCache.overlayCovered = new Map();
      uiTickCache.overlayCovered.set(cacheKey, covered);
    }
    return covered;
  }

  const SIDEBAR_LABEL_EXCLUDE_SELECTOR = `header, [role="banner"], #${WORKSPACE_ID}, #${DEV_PANEL_ID}`;

  function matchesSidebarLabelCandidate(node, text, maxLeft) {
    if (!node || !node.isConnected || node.id === PROMPT_BUTTON_ID) return false;
    if (node.closest?.(SIDEBAR_LABEL_EXCLUDE_SELECTOR)) return false;
    if (node.childElementCount > 6) return false;
    if ((node.textContent || '').trim() !== text) return false;
    const rect = getControlRect(node);
    return Boolean(
      rect &&
      rect.width > 0 && rect.height > 0 &&
      rect.left >= 0 && rect.left < maxLeft &&
      rect.top >= 32 && rect.top < 620 && rect.height <= 72
    );
  }

  function findSidebarLabel(text) {
    if (uiTickCache?.sidebarLabels?.has(text)) return uiTickCache.sidebarLabels.get(text);
    const maxLeft = Math.min(620, window.innerWidth * 0.4);
    const cached = sidebarLabelCache.get(text);
    let label = null;
    if (cached && matchesSidebarLabelCandidate(cached, text, maxLeft)) {
      label = cached;
    } else {
      sidebarLabelCache.delete(text);
      label = findSidebarLabelUncached(text, maxLeft);
      if (label) sidebarLabelCache.set(text, label);
    }
    if (uiTickCache) {
      if (!uiTickCache.sidebarLabels) uiTickCache.sidebarLabels = new Map();
      uiTickCache.sidebarLabels.set(text, label);
    }
    return label;
  }

  const SIDEBAR_CANDIDATE_TAGS = new Set(['A', 'BUTTON', 'SPAN', 'DIV', 'P']);
  const SIDEBAR_SKIP_TAGS = new Set(['MARKDOWN', 'PRE', 'CODE', 'SVG', 'MATH', 'SCRIPT', 'STYLE']);
  const SIDEBAR_SKIP_CLASSES = [
    'markdown',
    'markdown-container',
    'message-content',
    'response',
    'markdown-user',
    'response-ai',
    'katex',
    'katex-display',
    'elm-math-full-doc',
    'elm-math-full-original',
    'elm-math-rescued-block',
    USER_COPY_SLOT_CLASS
  ];

  function pickSidebarMatch(nodes, text, maxLeft) {
    let best = null;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (matchesSidebarLabelCandidate(node, text, maxLeft)) {
        if (!best || node.children.length < best.children.length) best = node;
      }
    }
    return best;
  }

  function findSidebarLabelUncached(text, maxLeft = Math.min(620, window.innerWidth * 0.4)) {
    const checkRoots = (roots) => {
      for (let r = 0; r < roots.length; r++) {
        const hit = pickSidebarMatch(roots[r].querySelectorAll('a, button, span, div, p'), text, maxLeft);
        if (hit) return hit;
      }
      return null;
    };
    if (typeof document.getElementsByTagName === 'function') {
      const asideHit = checkRoots(document.getElementsByTagName('aside'));
      if (asideHit) return asideHit;
      const navHit = checkRoots(document.getElementsByTagName('nav'));
      if (navHit) return navHit;
    } else {
      const navRoots = document.querySelectorAll('aside, nav, [role="navigation"]');
      const hit = checkRoots(navRoots);
      if (hit) return hit;
    }
    if (typeof document.querySelectorAll === 'function') {
      const roleNavHit = checkRoots(document.querySelectorAll('[role="navigation"]'));
      if (roleNavHit) return roleNavHit;
    }
    if (!document.body) return null;
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT,
      (el) => {
        if (el.id === PROMPT_BUTTON_ID || el.id === WORKSPACE_ID || el.id === DEV_PANEL_ID) {
          return NodeFilter.FILTER_REJECT;
        }
        if (SIDEBAR_SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
        const cl = el.classList;
        if (cl) {
          for (let c = 0; c < SIDEBAR_SKIP_CLASSES.length; c++) {
            if (cl.contains(SIDEBAR_SKIP_CLASSES[c])) return NodeFilter.FILTER_REJECT;
          }
        }
        return SIDEBAR_CANDIDATE_TAGS.has(el.tagName) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    );
    let best = null;
    let node;
    while ((node = walker.nextNode())) {
      if (node.closest?.('header, [role="banner"]')) continue;
      if (node.childElementCount > 6) continue;
      if ((node.textContent || '').trim() !== text) continue;
      const rect = getControlRect(node);
      if (
        rect &&
        rect.width > 0 && rect.height > 0 &&
        rect.left >= 0 && rect.left < maxLeft &&
        rect.top >= 32 && rect.top < 620 && rect.height <= 72
      ) {
        if (!best || node.children.length < best.children.length) best = node;
      }
    }
    return best;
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
    if (!promptsLabel) return null;
    const modelGuideLabel = findSidebarLabel('Model Guide');
    if (!modelGuideLabel) return null;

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
    const labelRect = getControlRect(label);
    return Array.from(item.querySelectorAll('*'))
      .filter((node) => {
        if (node === label || !isVisible(node)) return false;
        const rect = getControlRect(node);
        return rect && rect.right <= labelRect.left && rect.width >= 8 && rect.width <= 40 && rect.height >= 8 && rect.height <= 40;
      })
      .sort((a, b) => getControlRect(b).right - getControlRect(a).right)[0] || null;
  }

  function findSidebarHoverPill(mount, nativeIcon) {
    const itemRect = getControlRect(mount.promptsItem);
    let candidate = mount.promptsLabel.closest?.('button, a, [role="button"]');
    if (candidate && candidate !== mount.promptsItem && mount.promptsItem.contains(candidate)) {
      const r = getControlRect(candidate);
      if (r && r.width > 0 && r.width < itemRect.width - 16) return candidate;
    }

    let node = mount.promptsLabel.parentElement;
    while (node && node !== mount.promptsItem && mount.promptsItem.contains(node)) {
      const hasIcon = !nativeIcon || node.contains(nativeIcon);
      if (hasIcon) {
        const r = getControlRect(node);
        if (r && r.width > 0 && r.width < itemRect.width - 16) return node;
      }
      node = node.parentElement;
    }
    return mount.promptsItem;
  }

  function applySidebarPromptStyle(button, mount) {
    const itemRect = getControlRect(mount.promptsItem);
    const parentRect = getControlRect(mount.commonParent);
    const labelStyle = getComputedStyle(mount.promptsLabel);
    const nativeIcon = findSidebarItemIcon(mount.promptsItem, mount.promptsLabel);
    const pillEl = findSidebarHoverPill(mount, nativeIcon);
    const pillRect = getControlRect(pillEl);
    const pillStyle = getComputedStyle(pillEl);
    const launcherIcon = button.querySelector('.elm-mf-launcher-icon');
    const iconRect = nativeIcon && launcherIcon ? getControlRect(nativeIcon) : null;
    const labelRect = nativeIcon && launcherIcon ? getControlRect(mount.promptsLabel) : null;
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
    applyFontStyles(button.style, labelStyle, { includeColor: true, useDiff: true });

    let targetPaddingLeft = pillStyle.paddingLeft;
    if (iconRect && labelRect && launcherIcon) {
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
    button.classList.remove('elm-mf-sidebar');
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
      if (button.classList.contains('elm-mf-hidden')) button.classList.remove('elm-mf-hidden');
      if (!button.classList.contains('elm-mf-sidebar')) button.classList.add('elm-mf-sidebar');
      if (button.parentElement !== sidebarMount.commonParent || button.nextSibling !== sidebarMount.promptsItem) {
        sidebarMount.commonParent.insertBefore(button, sidebarMount.promptsItem);
      }
      applySidebarPromptStyle(button, sidebarMount);
      return;
    }

    if (button.classList.contains('elm-mf-sidebar')) clearSidebarPromptStyle(button);
    if (!button.classList.contains('elm-mf-hidden')) button.classList.add('elm-mf-hidden');
    if (button.parentElement !== document.body) document.body.appendChild(button);
  }

  function updateFixerToggle(toggle) {
    const enabled = isFixerEnabled();
    const activeMode = getActiveRepairMode();
    const controlStyle = getTopBarControlStyle();
    const mode = enabled ? activeMode : 'off';
    const degraded = fullDegraded && enabled;
    const checked = enabled ? 'true' : 'false';

    if (toggle.dataset.controlStyle !== controlStyle) toggle.dataset.controlStyle = controlStyle;
    if (toggle.dataset.enabled !== checked) toggle.dataset.enabled = checked;
    if (toggle.dataset.mode !== mode) toggle.dataset.mode = mode;
    if (toggle.dataset.degraded !== String(degraded)) toggle.dataset.degraded = String(degraded);

    if (controlStyle === 'bar') {
      const title = enabled
        ? `Math Fixer mode: ${activeMode.charAt(0).toUpperCase() + activeMode.slice(1)}. Click a mode or Alt+click for diagnostics.`
        : 'Math Fixer is off. Select Lite, Raw, or Auto to repair formulas.';
      if (toggle.title !== title) toggle.title = title;
      toggle.querySelectorAll('.elm-mf-mode').forEach((btn) => {
        const selected = btn.dataset.mode === mode;
        const selectedStr = String(selected);
        const btnDegraded = String(selected && degraded);
        if (btn.dataset.selected !== selectedStr) btn.dataset.selected = selectedStr;
        if (btn.getAttribute('aria-checked') !== selectedStr) btn.setAttribute('aria-checked', selectedStr);
        if (btn.dataset.degraded !== btnDegraded) btn.dataset.degraded = btnDegraded;
      });
      const compactBtn = toggle.querySelector('.elm-mf-power-icon');
      if (compactBtn) {
        const label = enabled ? 'ELM Math Fixer on' : 'ELM Math Fixer off';
        if (compactBtn.getAttribute('aria-checked') !== checked) compactBtn.setAttribute('aria-checked', checked);
        if (compactBtn.getAttribute('aria-label') !== label) compactBtn.setAttribute('aria-label', label);
      }
      return;
    }

    const modeTitle = activeMode.charAt(0).toUpperCase() + activeMode.slice(1);
    const label = enabled ? 'ELM Math Fixer on' : 'ELM Math Fixer off';
    const title = enabled
      ? `Math Fixer is on (${modeTitle}). Click to restore original page.`
      : 'Math Fixer is off. Click to fix math rendering.';

    if (toggle.getAttribute('aria-checked') !== checked) toggle.setAttribute('aria-checked', checked);
    if (toggle.getAttribute('aria-label') !== label) toggle.setAttribute('aria-label', label);
    if (toggle.title !== title) toggle.title = title;
  }

  function positionCompactFixerToggle(toggle) {
    const leftmost = getLeftmostTopBarControl();
    const anchorRect = leftmost ? updateCompactAnchor(leftmost) : null;
    if (toggle.parentElement !== document.body) document.body.appendChild(toggle);
    if (!toggle.classList.contains('elm-mf-fallback')) toggle.classList.add('elm-mf-fallback');
    if (!toggle.classList.contains('elm-mf-compact')) toggle.classList.add('elm-mf-compact');

    const size = 42;
    const gap = 14;

    if (leftmost) {
      if (!anchorRect) return;
      setStyleIfChanged(toggle.style, 'left', `${Math.max(8, anchorRect.left - size - gap)}px`);
      setStyleIfChanged(toggle.style, 'top', `${Math.max(8, anchorRect.top + (anchorRect.height - size) / 2)}px`);
      setStyleIfChanged(toggle.style, 'right', '');
    } else {
      setStyleIfChanged(toggle.style, 'left', '');
      setStyleIfChanged(toggle.style, 'top', '22px');
      setStyleIfChanged(toggle.style, 'right', '30px');
    }
    setStyleIfChanged(toggle.style, 'bottom', '');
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
    const leftmostRect = usableLeftmost ? getControlRect(usableLeftmost) : null;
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
        lastCompactAnchorControl = null;
        lastCompactAnchorRect = null;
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

  function buildFixerToggleElement(controlStyle) {
    const isBar = controlStyle === 'bar';
    const toggle = document.createElement(isBar ? 'div' : 'button');
    toggle.id = FIXER_TOGGLE_ID;
    toggle.dataset.controlStyle = controlStyle;

    if (isBar) {
      toggle.setAttribute('role', 'radiogroup');
      toggle.setAttribute('aria-label', 'ELM Math Fixer mode');
      MODE_BAR_ITEMS.forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'elm-mf-mode';
        btn.setAttribute('role', 'radio');
        btn.dataset.mode = item.mode;
        btn.title = item.title;
        const text = document.createElement('span');
        text.className = 'elm-mf-mode-label';
        text.textContent = item.label;
        btn.appendChild(text);
        btn.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (event.altKey) {
            globalThis.ELMMathFixerUI.toggleDevPanel?.();
            return;
          }
          switchFixerMode(item.mode);
        });
        toggle.appendChild(btn);
      });
      const powerIcon = document.createElement('button');
      powerIcon.type = 'button';
      powerIcon.className = 'elm-mf-power-icon';
      powerIcon.setAttribute('role', 'switch');
      powerIcon.textContent = '\u23fb';
      toggle.appendChild(powerIcon);

      toggle.addEventListener('click', (event) => {
        if (event.target?.closest?.('.elm-mf-mode')) return;
        const clickedPower = Boolean(event.target?.closest?.('.elm-mf-power-icon'));
        if (!clickedPower && !toggle.classList.contains('elm-mf-compact')) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.altKey) {
          globalThis.ELMMathFixerUI.toggleDevPanel?.();
          return;
        }
        toggleFixerEnabled(!isFixerEnabled());
      });
      return toggle;
    }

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
      event.preventDefault();
      event.stopPropagation();
      // Alt+click opens diagnostics without toggling Fixer state.
      if (event.altKey) {
        globalThis.ELMMathFixerUI.toggleDevPanel?.();
        return;
      }
      toggleFixerEnabled(!isFixerEnabled());
    });
    return toggle;
  }

  function ensureFixerToggle(promptButton) {
    const controlStyle = getTopBarControlStyle();
    let toggle = document.getElementById(FIXER_TOGGLE_ID);
    if (!toggle || toggle.dataset.controlStyle !== controlStyle) {
      const replacement = buildFixerToggleElement(controlStyle);
      if (toggle) toggle.replaceWith(replacement);
      toggle = replacement;
    }

    const accent = readElmAccentColor();
    const anchor = getLeftmostTopBarControl();
    const anchorFont = anchor ? getComputedStyle(anchor) : null;

    updateFixerToggle(toggle);
    applyToggleLabelFont(toggle, anchorFont);
    applyElmAccentColor(accent, promptButton, toggle);
    placeFixerToggle(toggle);
  }

  function toggleFixerEnabled(enabled) {
    switchFixerMode(enabled ? getActiveRepairMode() : 'off');
  }

  function switchFixerMode(targetMode) {
    const prevMode = getFixerMode();
    const nextMode = targetMode === 'off' ? 'off' : normalizeSelectedRepairMode(targetMode);
    if (prevMode === nextMode) return;
    const enabled = nextMode !== 'off';
    const toggle = document.getElementById(FIXER_TOGGLE_ID);
    // Invalidate any in-flight scroll restores from a previous click so
    // rapid toggles cannot interleave rAF corrections out of order.
    clearUserScrollWatcher();
    MATH_REPAIR.cancelPendingRestores?.();
    const clickToken = ++toggleScrollToken;
    const toggleUrl = location.href;
    const wasEnabled = prevMode !== 'off';
    const fromKey = wasEnabled ? 'on' : 'off';
    const toKey = enabled ? 'on' : 'off';
    let targetMemorySnapshot = null;
    if (
      fromKey !== toKey &&
      isMemoryContextValid(toggleScrollMemory) &&
      matchesScrollerSnapshot(toggleScrollMemory[fromKey]) &&
      Array.isArray(toggleScrollMemory[toKey]) &&
      toggleScrollMemory[toKey].length > 0
    ) {
      targetMemorySnapshot = toggleScrollMemory[toKey];
    } else {
      toggleScrollMemory = null;
    }

    setFixerMode(nextMode);
    if (toggle) updateFixerToggle(toggle);
    refreshOpenDevViews();
    INTERNAL.workspace.refreshGeneralTabIfOpen?.();
    // Click-time scroller snapshot for the deferred-fire guard below.
    const clickSnap = snapshotClickScrollers();
    const scrollWatch = startUserScrollWatcher(clickToken);
    const applyTargetPosition = (saved) => {
      if (targetMemorySnapshot) applyScrollerSnapshot(targetMemorySnapshot);
      else MATH_REPAIR.restoreScrollAnchor?.(saved);
    };
    const isStale = () => clickToken !== toggleScrollToken || location.href !== toggleUrl;
    const stopScrollWatch = () => {
      scrollWatch.stop();
    };
    const abortInteracted = () => {
      toggleScrollMemory = null;
      scrollWatch.stop();
    };
    const makeVerifyOpts = (saved) => ({
      url: toggleUrl,
      restoreFn: () => applyTargetPosition(saved),
      onSettled: () => recordToggleMemory(toKey, saved),
      hasMemoryTarget: Boolean(targetMemorySnapshot)
    });
    const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now());
    const confirmScrollRestore = (saved, verifyOpts, applyFn, applyImmediate = true) => {
      if (applyImmediate) {
        applyFn();
        recordToggleMemory(toKey, saved);
      }
      requestAnimationFrame(() => {
        if (isStale()) return stopScrollWatch();
        if (scrollWatch.wasInteracted()) return abortInteracted();
        applyFn();
        recordToggleMemory(toKey, saved);
        scheduleSettledScrollVerify(saved, clickToken, scrollWatch, verifyOpts);
      });
    };
    // Repaired formulas take different space than raw text, so capture a
    // content anchor at click time and restore the viewport after the
    // transition completes. Only the explicit switch does this —
    // background scans must never fight the user's scrolling.
    // During active streaming the content work waits for quiet (silent
    // gate, no UI change); the state flip above is already instant.
    const doApplyRepairs = () => {
      if (isStale()) return stopScrollWatch();
      const runScan = () => {
        const runtime = globalThis.ELMMathFixerRuntime;
        if (wasEnabled && nextMode !== prevMode) {
          if (typeof runtime?.teardownForModeSwitch === 'function') {
            runtime.teardownForModeSwitch({ preserveScroll: false });
          } else {
            const tearDown = () => {
              try {
                FULL_REPAIR?.restoreAllFull?.();
              } catch {
                // Best-effort full teardown on active mode switch.
              }
              try {
                restoreAllRescuedMath({ preserveScroll: false });
              } catch {
                // Best-effort rescued restore on active mode switch.
              }
            };
            if (typeof runtime?.runUnobserved === 'function') runtime.runUnobserved(tearDown);
            else tearDown();
          }
        }
        return runtime?.scan([document], true, { explicitRescan: true, rawForce: 'auto' });
      };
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
        abortInteracted();
        runAndRefresh();
        return;
      }
      requestAnimationFrame(() => {
        if (isStale()) return stopScrollWatch();
        if (scrollWatch.wasInteracted() || userScrolledSinceClick(clickSnap)) {
          abortInteracted();
          runAndRefresh();
          return;
        }
        const saved = MATH_REPAIR.captureScrollAnchor?.();
        const hasTarget = Boolean(saved || targetMemorySnapshot);
        if (!targetMemorySnapshot && saved) recordToggleMemory(fromKey, saved);
        const verifyOpts = makeVerifyOpts(saved);
        const maybePromise = runScan();
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(() => {
            refreshOpenDevViews();
            if (isStale() || !hasTarget) return stopScrollWatch();
            if (scrollWatch.wasInteracted()) return abortInteracted();
            // Apply right when Full completes (before paint) and confirm on rAF.
            confirmScrollRestore(saved, verifyOpts, () => applyTargetPosition(saved), true);
          }, () => {
            refreshOpenDevViews();
            stopScrollWatch();
          });
          return;
        }
        refreshOpenDevViews();
        if (hasTarget) confirmScrollRestore(saved, verifyOpts, () => applyTargetPosition(saved), false);
        else stopScrollWatch();
      });
    };
    const doRestoreOriginal = () => {
      if (isStale()) return stopScrollWatch();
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
          if (typeof runtime?.teardownForModeSwitch === 'function') {
            return runtime.teardownForModeSwitch(options);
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
        const restoreStart = nowMs();
        const result = (typeof runtime?.runUnobserved === 'function'
          ? runtime.runUnobserved(run)
          : run());
        const restoreEnd = nowMs();
        runtime?.noteOffRestore?.(restoreEnd - restoreStart);
        refreshOpenDevViews();
        return result;
      };
      if (scrollWatch.wasInteracted() || userScrolledSinceClick(clickSnap)) {
        abortInteracted();
        restore();
        return;
      }
      // Capture BEFORE restoreAllFull() dismantles .elm-math-full-doc so the
      // anchor reflects the pre-toggle viewport rather than post-teardown drift.
      const saved = MATH_REPAIR.captureScrollAnchor?.();
      if (!targetMemorySnapshot && saved) recordToggleMemory(fromKey, saved);
      const verifyOpts = makeVerifyOpts(saved);
      if (targetMemorySnapshot) {
        restore({ preserveScroll: false });
        confirmScrollRestore(
          saved,
          verifyOpts,
          () => applyScrollerSnapshot(targetMemorySnapshot),
          true
        );
        return;
      }
      restore({
        preserveScroll: Boolean(saved),
        savedScroll: saved,
        onComplete: () => {
          if (isStale()) return stopScrollWatch();
          if (scrollWatch.wasInteracted()) return abortInteracted();
          recordToggleMemory(toKey, saved);
          scheduleSettledScrollVerify(saved, clickToken, scrollWatch, verifyOpts);
        }
      });
      if (saved) recordToggleMemory(toKey, saved);
      else stopScrollWatch();
    };
    const runWhenQuiet = globalThis.ELMMathFixerRuntime?.runWhenMathQuiet;
    const apply = enabled ? doApplyRepairs : doRestoreOriginal;
    if (typeof runWhenQuiet === 'function') {
      // Already quiet => runs synchronously, preserving existing timing.
      runWhenQuiet.call(globalThis.ELMMathFixerRuntime, apply, isStale);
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
      repairMode: 'auto',
      topBarControl: 'switch',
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
    return '1.5.1';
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

    let anyMaybeMath = false;
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      const common = range.commonAncestorContainer;
      const commonEl = common?.nodeType === 1
        ? common
        : (common?.nodeType === 9 ? common.documentElement : common?.parentElement);
      if (commonEl?.closest?.('.katex-display, .katex') || commonEl?.querySelector?.('.katex, .katex-display')) {
        anyMaybeMath = true;
        break;
      }
    }
    if (!anyMaybeMath) return;

    const delimiters = settings.selectionCopyDelimiters || 'dollar';
    let katexCount = 0;
    const entries = [];

    for (let i = 0; i < sel.rangeCount; i++) {
      const range = sel.getRangeAt(i);
      const common = range.commonAncestorContainer;
      const commonEl = common?.nodeType === 1
        ? common
        : (common?.nodeType === 9 ? common.documentElement : common?.parentElement);
      const singleKatex = commonEl?.closest?.('.katex-display, .katex');
      if (singleKatex) {
        const outer = singleKatex.closest('.katex-display') || singleKatex;
        const isDisplay = outer.classList.contains('katex-display');
        const tex = formatCopiedTex(extractKatexTex(outer), isDisplay, delimiters);
        if (tex) {
          katexCount++;
          entries.push({ type: 'tex', tex });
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
        `script, style, button, [hidden], .${USER_COPY_BUTTON_CLASS}, .${USER_COPY_SLOT_CLASS}`
      ).forEach((node) => node.remove());
      const replaced = replaceKatexWithTex(wrapper, delimiters);
      katexCount += replaced;
      entries.push({ type: 'wrapper', wrapper });
    }

    if (katexCount === 0) return;
    const plainParts = [];
    const htmlParts = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.type === 'tex') {
        plainParts.push(entry.tex);
        const span = document.createElement('span');
        span.textContent = entry.tex;
        htmlParts.push(span.outerHTML);
      } else {
        plainParts.push(serializeFragmentToPlainText(entry.wrapper));
        htmlParts.push(entry.wrapper.innerHTML);
      }
    }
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

  function readLeadingTrimmedPrefix(root, limit = 32) {
    if (!root) return '';
    if (typeof document.createTreeWalker !== 'function') {
      return (root.textContent || '').trimStart().slice(0, limit);
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let out = '';
    let node;
    while ((node = walker.nextNode())) {
      let val = node.nodeValue || '';
      if (!out) val = val.replace(/^\s+/, '');
      if (!val) continue;
      const need = limit - out.length;
      if (val.length >= need) {
        out += val.slice(0, need);
        break;
      }
      out += val;
    }
    return out;
  }

  let verifiedUserCopyBoxes = new WeakSet();

  function isSystemNoticeResponse(responseEl, userBox) {
    const prefix = readLeadingTrimmedPrefix(userBox, 32);
    if (/^(?:Selected documents changed to |Cleared selected documents\b)/i.test(prefix)) return true;
    if (!responseEl?.querySelector?.('.response-icon')) return false;
    const iconLabels = [];
    responseEl.querySelectorAll('.response-icon [aria-label], .response-icon [svgarialabel], .response-icon title').forEach((el) => {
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

  function isSystemNoticeContainer(container) {
    const userBox = container?.closest?.('.markdown-user');
    if (!userBox) return false;
    return isSystemNoticeResponse(userBox.closest('.response'), userBox);
  }

  let hasMountedUserCopyButtons = false;

  function removeUserCopyButtons() {
    verifiedUserCopyBoxes = new WeakSet();
    if (!hasMountedUserCopyButtons) return;
    hasMountedUserCopyButtons = false;
    document.querySelectorAll(`.${USER_COPY_SLOT_CLASS}, .${USER_COPY_BUTTON_CLASS}`).forEach((el) => el.remove());
  }

  function ensureUserCopyButtons() {
    const settings = getSettings();
    const shouldMount = settings.userCopyButton && (settings.userCopyMode === 'always' || isFixerEnabled());
    if (!shouldMount) {
      removeUserCopyButtons();
      return;
    }
    const userBoxes = typeof document.getElementsByClassName === 'function'
      ? document.getElementsByClassName('markdown-user')
      : document.querySelectorAll('.markdown-user');
    for (let i = 0; i < userBoxes.length; i++) {
      const userBox = userBoxes[i];
      const next = userBox.nextElementSibling;
      if (
        verifiedUserCopyBoxes.has(userBox) &&
        next?.classList?.contains(USER_COPY_SLOT_CLASS) &&
        next.firstElementChild?.classList?.contains(USER_COPY_BUTTON_CLASS)
      ) {
        continue;
      }
      if (userBox.closest(HIDDEN_COPY_BACKUP_SELECTOR)) continue;
      const responseEl = userBox.closest('.response');
      const existingSlot = next?.classList?.contains(USER_COPY_SLOT_CLASS) ? next : null;
      if (isSystemNoticeResponse(responseEl, userBox)) {
        verifiedUserCopyBoxes.delete(userBox);
        if (existingSlot) existingSlot.remove();
        continue;
      }
      if (!userBox.parentElement) continue;

      let slot = existingSlot;
      if (!slot) {
        slot = document.createElement('div');
        slot.className = USER_COPY_SLOT_CLASS;
        userBox.after(slot);
      }

      if (slot.querySelector(`.${USER_COPY_BUTTON_CLASS}`)) {
        hasMountedUserCopyButtons = true;
        verifiedUserCopyBoxes.add(userBox);
        continue;
      }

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
      hasMountedUserCopyButtons = true;
      verifiedUserCopyBoxes.add(userBox);
    }
  }

  function devEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function createCardShell(title, pill = null) {
    const card = devEl('section', 'elm-mf-card');
    if (pill) {
      const head = devEl('div', 'elm-mf-card-head');
      head.append(devEl('h2', 'elm-mf-card-title', title), pill);
      card.appendChild(head);
    } else {
      card.appendChild(devEl('h2', 'elm-mf-card-title', title));
    }
    return card;
  }

  function findSidebarAncestor(node) {
    if (!node || !node.parentElement || node.parentElement === document.body) return null;
    const asideOrNav = node.closest?.('aside, nav, [role="navigation"]');
    if (asideOrNav && isVisible(asideOrNav)) {
      const r = asideOrNav.getBoundingClientRect();
      if (r.width > 0 && r.width <= 460 && r.left <= 60) return asideOrNav;
    }
    let root = node.parentElement;
    let cur = node.parentElement;
    for (let depth = 0; cur && cur !== document.body && cur !== document.documentElement && depth < 6; depth++) {
      if (cur.closest?.(`#${WORKSPACE_ID}, #${DEV_PANEL_ID}`)) break;
      const r = cur.getBoundingClientRect();
      if (r.width > 0 && r.width <= 460 && r.left <= 60) {
        root = cur;
        cur = cur.parentElement;
      } else {
        break;
      }
    }
    return root;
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
    return findSidebarAncestor(promptBtn);
  }

  function findVisibleLeftSidebar() {
    const promptBtn = document.getElementById(PROMPT_BUTTON_ID);
    const viaButton = findSidebarRoot(promptBtn);
    if (viaButton && isVisible(viaButton)) return viaButton;

    for (const labelText of ['Prompts', 'Chats', 'Tools']) {
      const labelNode = findSidebarLabel(labelText);
      const root = labelNode ? findSidebarAncestor(labelNode) : null;
      if (root && isVisible(root)) {
        const r = root.getBoundingClientRect();
        if (r.width > 0 && r.right > 0 && r.right < window.innerWidth * 0.55) return root;
      }
    }

    const minHeight = Math.min(200, (window.innerHeight || 900) * 0.3);
    const candidates = document.querySelectorAll('aside, nav, [role="navigation"]');
    let best = null;
    let bestRight = 0;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!el || el.closest?.(`#${WORKSPACE_ID}, #${DEV_PANEL_ID}, header, [role="banner"]`)) continue;
      if (!isVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (
        r.left <= 60 &&
        r.width >= 120 &&
        r.width <= 460 &&
        r.right > 0 &&
        r.right < window.innerWidth * 0.55 &&
        r.height >= minHeight
      ) {
        if (!best || r.right > bestRight) {
          best = el;
          bestRight = r.right;
        }
      }
    }
    return best;
  }

  function refreshOpenDevViews() {
    const popupOpen = Boolean(INTERNAL.diagnostics.isPopupOpen?.());
    const tabOpen = Boolean(INTERNAL.workspace.isDeveloperTabOpen?.());
    if (!popupOpen && !tabOpen) return;
    const sharedSnapshot = INTERNAL.diagnostics.createSharedSnapshot?.() || null;
    if (popupOpen) INTERNAL.diagnostics.refreshPopupIfOpen?.(sharedSnapshot);
    if (tabOpen) INTERNAL.workspace.refreshDeveloperTabIfOpen?.(sharedSnapshot);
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
      resetTimer = window.setTimeout(() => {
        if (myToken !== clickToken) return;
        resetTimer = null;
        btn.textContent = label;
      }, 1600);
    });
    return btn;
  }



  function ensurePromptLauncher() {
    if (!document.body) return false;
    uiTickCache = {};
    try {
      return ensurePromptLauncherUncached();
    } finally {
      uiTickCache = null;
    }
  }

  function ensurePromptLauncherUncached() {
    INTERNAL.workspace.closeIfUrlChanged?.();
    if (toggleScrollMemory && toggleScrollMemory.url !== location.href) {
      toggleScrollMemory = null;
    }

    const hasElmChatUi = document.querySelector(CONTAINER_SELECTOR) ||
      findSidebarLabel('Prompts') ||
      getChatInputRect();
    if (!hasElmChatUi) return false;
    registerBundledKatexFonts();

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
      INTERNAL.workspace.attachLauncher?.(button);
    }

    placePromptButton(button);
    ensureFixerToggle(button);
    ensureUserCopyButtons();
    INTERNAL.workspace.syncLauncherAndPosition?.(button);
    INTERNAL.diagnostics.autoOpenIfDev?.();
    return true;
  }

  let layoutTimer = null;

  window.addEventListener('resize', () => {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => {
      const runtime = globalThis.ELMMathFixerRuntime;
      const run = () => {
        if (!ensurePromptLauncher()) INTERNAL.workspace.repositionIfOpen?.();
        INTERNAL.diagnostics.repositionIfOpen?.();
      };
      if (typeof runtime?.runUnobserved === 'function') runtime.runUnobserved(run);
      else run();
    }, 120);
  });

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      if (
        event &&
        event.key !== null &&
        event.key !== FIXER_ENABLED_STORAGE_KEY &&
        event.key !== FIXER_MODE_STORAGE_KEY
      ) {
        return;
      }
      try {
        if (event?.storageArea && typeof localStorage !== 'undefined' && event.storageArea !== localStorage) {
          return;
        }
      } catch {
        // Ignore cross-realm storageArea comparison failures.
      }
      const prevEnabled = fixerEnabledFallback;
      let nextEnabled = true;
      try {
        const storedEnabled = localStorage.getItem(FIXER_ENABLED_STORAGE_KEY);
        const legacyMode = localStorage.getItem(FIXER_MODE_STORAGE_KEY);
        if (storedEnabled === 'true') nextEnabled = true;
        else if (storedEnabled === 'false') nextEnabled = false;
        else if (legacyMode === 'off') nextEnabled = false;
        else nextEnabled = true;
      } catch {
        nextEnabled = prevEnabled;
      }
      fixerEnabledFallback = nextEnabled;
      const toggle = document.getElementById(FIXER_TOGGLE_ID);
      if (toggle) updateFixerToggle(toggle);
      ensureUserCopyButtons();
      refreshOpenDevViews();
      INTERNAL.workspace.refreshGeneralTabIfOpen?.();
      if (prevEnabled !== nextEnabled) {
        globalThis.ELMMathFixerRuntime?.scan?.([document], true, { explicitRescan: true, rawForce: 'auto' });
      }
    });
  }

  const INTERNAL = {
    constants: {
      PROMPT_BUTTON_ID,
      FIXER_TOGGLE_ID,
      WORKSPACE_ID,
      DEV_PANEL_ID,
      HIDDEN_COPY_BACKUP_SELECTOR,
      USER_COPY_BUTTON_CLASS
    },
    utils: {
      warn,
      devEl,
      createSvgIcon,
      createCopyActionButton,
      createCardShell,
      findSidebarRoot,
      findVisibleLeftSidebar,
      findSidebarLabel,
      childUnderAncestor,
      isVisible,
      parseRgbColor,
      applyFontStyles,
      extractKatexTex,
      getSettings,
      getExtensionVersion,
      refreshOpenDevViews,
      ensurePromptLauncher
    },
    diagnostics: {},
    workspace: {}
  };

  globalThis.ELMMathFixerUIInternal = INTERNAL;

  globalThis.ELMMathFixerUI = {
    ensurePromptLauncher,
    isFixerEnabled,
    setFixerEnabled,
    getFixerMode,
    setFixerMode,
    setFullDegraded,
    isSystemNoticeContainer,
    refreshOpenDevViews,
    promptButtonId: PROMPT_BUTTON_ID,
    fixerToggleId: FIXER_TOGGLE_ID,
    workspaceId: WORKSPACE_ID,
    devPanelId: DEV_PANEL_ID
  };

  log('UI module loaded');
})();
