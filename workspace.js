(function () {
  'use strict';

  const INTERNAL = globalThis.ELMMathFixerUIInternal;
  if (!INTERNAL) return;

  const PROMPT_GROUPS = globalThis.ELMMathFixerPrompts || [];

  const {
    PROMPT_BUTTON_ID,
    FIXER_TOGGLE_ID,
    WORKSPACE_ID,
    DEV_PANEL_ID
  } = INTERNAL.constants;

  const {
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
    getSettings,
    getExtensionVersion,
    refreshOpenDevViews,
    ensurePromptLauncher
  } = INTERNAL.utils;

  let workspaceActiveTab = 'general';
  let macroViewMode = 'table';
  let workspaceOpenedUrl = '';
  let macroDrafts = null;
  let macroDraftsDirty = false;
  let macroSaveTimer = null;
  let workspaceListenersAttached = false;
  let cachedNativeSurface = null;
  let cachedNativeBackStyle = null;
  let cachedNativeBackThemeKey = '';
  const macroPreviewSigCache = new WeakMap();

  function createChevronLeftIconSvg() {
    return createSvgIcon([
      { tag: 'polyline', attrs: { points: '15 18 9 12 15 6' } }
    ], '1.75');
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
    const sidebarEl = typeof findVisibleLeftSidebar === 'function' ? findVisibleLeftSidebar() : null;
    if (sidebarEl && isVisible(sidebarEl)) {
      const sRect = sidebarEl.getBoundingClientRect();
      if (sRect.width > 0 && sRect.right > 0 && sRect.right < window.innerWidth * 0.55) {
        left = Math.round(sRect.right);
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
    const bodyStyle = document.body ? getComputedStyle(document.body) : null;
    const themeKey = bodyStyle ? `${bodyStyle.color}|${bodyStyle.backgroundColor}` : '';
    if (cachedNativeBackStyle && cachedNativeBackThemeKey === themeKey) return;
    const nativeBack = findNativeBackToChatControl();
    if (!nativeBack) {
      if (cachedNativeBackThemeKey !== themeKey) {
        cachedNativeBackStyle = null;
        cachedNativeBackThemeKey = '';
      }
      return;
    }
    cachedNativeBackStyle = applyFontStyles(null, getComputedStyle(nativeBack), { includeColor: true, asPlainObject: true });
    cachedNativeBackThemeKey = themeKey;
  }

  function syncWorkspaceFont(workspace) {
    if (!workspace) return;
    const promptsLabel = findSidebarLabel('Prompts');
    const sample = promptsLabel || document.body;
    const sampleStyle = sample ? getComputedStyle(sample) : null;
    if (sampleStyle?.fontFamily) {
      workspace.style.fontFamily = sampleStyle.fontFamily;
    }

    const backBtn = workspace.querySelector('.elm-mf-ws-back');
    if (backBtn) {
      if (cachedNativeBackStyle) {
        applyFontStyles(backBtn.style, cachedNativeBackStyle, { includeColor: true });
      } else if (promptsLabel && sampleStyle) {
        backBtn.style.color = sampleStyle.color;
        backBtn.style.fontFamily = sampleStyle.fontFamily;
      }
    }
  }

  function renderKatexPreview(targetEl, expr, displayMode = false, extraMacros = null, preMergedMacros = false) {
    const katex = globalThis.katex;
    if (!targetEl || !katex || typeof katex.render !== 'function') return false;
    let macros;
    if (preMergedMacros && extraMacros) {
      macros = { ...extraMacros };
    } else {
      const baseMacros =
        globalThis.ELMMathFixerSettings?.getActiveMacroMapReadonly?.() ||
        globalThis.ELMMathFixerSettings?.getActiveMacroMap?.() ||
        {};
      macros = extraMacros ? { ...baseMacros, ...extraMacros } : { ...baseMacros };
    }
    katex.render(expr, targetEl, {
      throwOnError: true,
      strict: 'ignore',
      displayMode,
      maxExpand: 100,
      macros
    });
    return true;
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

  function setWsStyleIfChanged(styleObj, prop, value) {
    if (styleObj[prop] !== value) styleObj[prop] = value;
  }

  function positionWorkspace(workspace, options = {}) {
    const el = workspace || document.getElementById(WORKSPACE_ID);
    const allowHidden = options?.allowHidden === true;
    if (!el || (el.hidden && !allowHidden)) return;
    const { top, left } = options?.baseBounds || computeWorkspaceBaseBounds();
    syncWorkspaceFont(el);

    const s = cachedNativeSurface;
    setWsStyleIfChanged(el.style, 'top', `${top + (s?.topInset || 0)}px`);
    setWsStyleIfChanged(el.style, 'left', `${left + (s?.leftInset || 0)}px`);
    setWsStyleIfChanged(el.style, 'right', `${s?.rightInset || 0}px`);
    if (s?.backgroundColor) setWsStyleIfChanged(el.style, 'backgroundColor', s.backgroundColor);
    if (s?.borderTopLeftRadius && s.borderTopLeftRadius !== '0px') {
      setWsStyleIfChanged(el.style, 'borderTopLeftRadius', s.borderTopLeftRadius);
      setWsStyleIfChanged(el.style, 'borderTopRightRadius', s.borderTopRightRadius || s.borderTopLeftRadius);
      setWsStyleIfChanged(el.style, 'borderLeftWidth', '0px');
    } else {
      if (el.style.borderTopLeftRadius) el.style.removeProperty('border-top-left-radius');
      if (el.style.borderTopRightRadius) el.style.removeProperty('border-top-right-radius');
      if (el.style.borderLeftWidth) el.style.removeProperty('border-left-width');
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
      setTimeout(() => positionWorkspace(), 260);
      setTimeout(() => positionWorkspace(), 450);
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

  // ---- Workspace Tab 1: General ----

  function createSegmentedControl(settingKey, options, currentValue, disabled, onSelect, dataKey = 'value') {
    const group = devEl('div', 'elm-mf-segmented');
    group.setAttribute('role', 'group');
    options.forEach((opt) => {
      const btn = devEl('button', 'elm-mf-seg-btn', opt.label);
      btn.type = 'button';
      if (settingKey) btn.dataset.setting = settingKey;
      btn.dataset[dataKey] = opt.value;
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

  function createToggleCard({ title, desc, checked, settingKey, ariaLabel, onToggle, rows }) {
    const card = devEl('section', 'elm-mf-card');
    const head = devEl('div', 'elm-mf-card-head');
    const titleWrap = devEl('div');
    titleWrap.appendChild(devEl('h2', 'elm-mf-card-title', title));
    titleWrap.appendChild(devEl('p', 'elm-mf-card-desc', desc));

    const toggleLabel = devEl('label', 'elm-mf-inline-switch');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = checked;
    check.dataset.setting = settingKey;
    check.setAttribute('aria-label', ariaLabel);
    check.addEventListener('change', () => onToggle(check.checked));
    toggleLabel.append(check, devEl('span', 'elm-mf-inline-switch-track'));
    head.append(titleWrap, toggleLabel);
    card.appendChild(head);

    rows.forEach((r) => {
      const row = devEl('div', 'elm-mf-setting-row');
      row.append(
        devEl('span', 'elm-mf-setting-label', r.label),
        createSegmentedControl(r.key, r.options, r.value, r.disabled, r.onSelect)
      );
      card.appendChild(row);
    });
    return card;
  }

  const REPAIR_MODE_GUIDE_OPTIONS = [
    {
      value: 'auto',
      label: 'Auto',
      badge: 'Default',
      desc: "Best for everyday use. Repairs formulas right away with Lite while a reply streams, switches to Raw once finished, and lets Lite step in to fix anything Raw can't safely handle."
    },
    {
      value: 'lite',
      label: 'Lite',
      desc: "Lightweight fix directly on the page without reading chat history. Instant and keeps ELM's original layout untouched."
    },
    {
      value: 'raw',
      label: 'Raw',
      desc: "Re-renders replies from the original Markdown text instead of patching the page. Waits until streaming finishes, and leaves a message as-is if its original text can't be safely used."
    }
  ];

  function captureGeneralFocusDescriptor(panel) {
    const active = document.activeElement;
    if (!active || !panel.contains(active)) return null;
    if (active.dataset?.setting) {
      return { kind: 'setting', setting: active.dataset.setting, value: active.dataset.value || null };
    }
    if (active.dataset?.action) {
      return { kind: 'action', action: active.dataset.action };
    }
    return null;
  }

  function restoreGeneralFocusDescriptor(panel, desc) {
    if (!desc || !panel.isConnected) return;
    const candidates = panel.querySelectorAll('[data-setting], [data-action]');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (el.disabled) continue;
      if (
        desc.kind === 'setting' &&
        el.dataset?.setting === desc.setting &&
        (desc.value === null || el.dataset?.value === desc.value)
      ) {
        el.focus?.({ preventScroll: true });
        return;
      }
      if (desc.kind === 'action' && el.dataset?.action === desc.action) {
        el.focus?.({ preventScroll: true });
        return;
      }
    }
  }

  function renderWorkspaceGeneralTab(panel) {
    const focusDesc = captureGeneralFocusDescriptor(panel);
    panel.replaceChildren();
    const SETTINGS = globalThis.ELMMathFixerSettings;
    const s = getSettings();

    const cards = devEl('div', 'elm-mf-ws-stack');
    const updateAndRefresh = (patch, rerenderMath = false) => {
      SETTINGS?.updateSettings?.(patch);
      notifySettingsChanged(rerenderMath);
      renderWorkspaceGeneralTab(panel);
    };

    const repairCard = devEl('section', 'elm-mf-card');
    const repairHead = devEl('div', 'elm-mf-card-head');
    const repairTitleWrap = devEl('div');
    repairTitleWrap.appendChild(devEl('h2', 'elm-mf-card-title', 'Math Repair'));
    repairTitleWrap.appendChild(devEl('p', 'elm-mf-card-desc',
      'Choose how ELM Math Fixer repairs math formulas and how it appears in the top bar.'));
    repairHead.appendChild(repairTitleWrap);
    repairCard.appendChild(repairHead);

    const activeRepairMode = s.repairMode === 'lite' || s.repairMode === 'raw' ? s.repairMode : 'auto';
    const modeRow = devEl('div', 'elm-mf-setting-row');
    modeRow.append(
      devEl('span', 'elm-mf-setting-label', 'Repair mode'),
      createSegmentedControl(
        'repairMode',
        REPAIR_MODE_GUIDE_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label })),
        activeRepairMode,
        false,
        (value) => updateAndRefresh({ repairMode: value }, true)
      )
    );
    repairCard.appendChild(modeRow);

    const modeGuide = devEl('div', 'elm-mf-mode-guide');
    REPAIR_MODE_GUIDE_OPTIONS.forEach((opt) => {
      const item = devEl('div', 'elm-mf-mode-guide-item');
      item.dataset.mode = opt.value;
      const isSelected = activeRepairMode === opt.value;
      item.classList.toggle('is-active', isSelected);
      item.addEventListener('click', () => {
        if (activeRepairMode === opt.value) return;
        updateAndRefresh({ repairMode: opt.value }, true);
      });
      const itemHead = devEl('div', 'elm-mf-mode-guide-head');
      itemHead.appendChild(devEl('span', 'elm-mf-mode-guide-title', opt.label));
      if (opt.badge) itemHead.appendChild(devEl('span', 'elm-mf-mode-badge', opt.badge));
      item.appendChild(itemHead);
      item.appendChild(devEl('p', 'elm-mf-mode-guide-desc', opt.desc));
      modeGuide.appendChild(item);
    });
    repairCard.appendChild(modeGuide);

    const controlStyle = s.topBarControl === 'bar' ? 'bar' : 'switch';
    const controlRow = devEl('div', 'elm-mf-setting-row');
    controlRow.append(
      devEl('span', 'elm-mf-setting-label', 'Top-bar control'),
      createSegmentedControl(
        'topBarControl',
        [
          { value: 'switch', label: 'Switch' },
          { value: 'bar', label: 'Mode bar' }
        ],
        controlStyle,
        false,
        (value) => updateAndRefresh({ topBarControl: value }, false)
      )
    );
    repairCard.appendChild(controlRow);
    repairCard.appendChild(devEl('p', 'elm-mf-setting-note',
      'Mode bar shows Off | Lite | Raw | Auto directly in the top bar. Alt+click either control to open quick diagnostics.'));
    cards.appendChild(repairCard);

    cards.appendChild(createToggleCard({
      title: 'User Prompt Copy Button',
      desc: 'Adds a subtle copy icon below each user prompt bubble to copy the original unformatted message text.',
      checked: s.userCopyButton,
      settingKey: 'userCopyButton',
      ariaLabel: 'Enable User Prompt Copy Button',
      onToggle: (val) => updateAndRefresh({ userCopyButton: val }),
      rows: [
        {
          label: 'Activation',
          key: 'userCopyMode',
          options: [
            { value: 'follow', label: 'Follow Fixer On/Off' },
            { value: 'always', label: 'Always show' }
          ],
          value: s.userCopyMode,
          disabled: !s.userCopyButton,
          onSelect: (value) => updateAndRefresh({ userCopyMode: value })
        }
      ]
    }));

    cards.appendChild(createToggleCard({
      title: 'Selection LaTeX Copy (copy-tex)',
      desc: 'When copying highlighted text that includes KaTeX formulas, restores clean LaTeX source delimiters onto the clipboard.',
      checked: s.selectionCopyTex,
      settingKey: 'selectionCopyTex',
      ariaLabel: 'Enable Selection LaTeX Copy',
      onToggle: (val) => updateAndRefresh({ selectionCopyTex: val }),
      rows: [
        {
          label: 'Activation',
          key: 'selectionCopyMode',
          options: [
            { value: 'follow', label: 'Follow Fixer On/Off' },
            { value: 'always', label: 'Always active' }
          ],
          value: s.selectionCopyMode,
          disabled: !s.selectionCopyTex,
          onSelect: (value) => updateAndRefresh({ selectionCopyMode: value })
        },
        {
          label: 'Copied delimiters',
          key: 'selectionCopyDelimiters',
          options: [
            { value: 'dollar', label: '$...$ / $$...$$' },
            { value: 'paren', label: '\\(...\\) / \\[...\\]' }
          ],
          value: s.selectionCopyDelimiters,
          disabled: !s.selectionCopyTex,
          onSelect: (value) => updateAndRefresh({ selectionCopyDelimiters: value })
        }
      ]
    }));

    // Footer reset
    const footer = devEl('div', 'elm-mf-ws-footer');
    const resetBtn = devEl('button', 'elm-mf-btn-secondary', 'Reset to defaults');
    resetBtn.type = 'button';
    resetBtn.dataset.action = 'reset-general';
    resetBtn.addEventListener('click', () => {
      SETTINGS?.resetGeneralSettings?.();
      notifySettingsChanged(true);
      renderWorkspaceGeneralTab(panel);
    });
    footer.appendChild(resetBtn);
    cards.appendChild(footer);

    panel.appendChild(cards);
    restoreGeneralFocusDescriptor(panel, focusDesc);
  }

  // ---- Workspace Tab 2: LaTeX Macros ----

  function flushTableMacroDrafts() {
    if (workspaceActiveTab === 'macros' && macroViewMode === 'table' && (macroDraftsDirty || macroSaveTimer !== null)) {
      commitMacroDrafts(true);
    }
  }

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

  const MACRO_REF_TOKEN_RE = /\\[A-Za-z@]+|\\[^A-Za-z@\s]/g;

  function computeBuiltinOverrideSig(diagList) {
    if (!Array.isArray(diagList) || diagList.length === 0) return '';
    const overrides = [];
    for (let i = 0; i < diagList.length; i++) {
      const d = diagList[i];
      if (d && d.valid && d.enabled && d.overridesBuiltin) {
        overrides.push(`${d.name}=${d.expansion || ''}`);
      }
    }
    overrides.sort();
    return overrides.join('\x00');
  }

  function computeMacroPreviewSignature(itemDiag, rowMacros, builtinOverrideSig = '') {
    if (!itemDiag) return '!diag';
    if (!itemDiag.valid) return `invalid:${itemDiag.error || ''}`;
    const name = itemDiag.name;
    const deps = [];
    const seen = new Set([name]);
    const queue = [itemDiag.expansion || ''];
    while (queue.length > 0) {
      const body = queue.pop();
      if (!body || !body.includes('\\')) continue;
      MACRO_REF_TOKEN_RE.lastIndex = 0;
      let m;
      while ((m = MACRO_REF_TOKEN_RE.exec(body)) !== null) {
        const cmd = m[0];
        if (seen.has(cmd)) continue;
        seen.add(cmd);
        if (Object.prototype.hasOwnProperty.call(rowMacros, cmd)) {
          const val = rowMacros[cmd];
          deps.push(`${cmd}=${val}`);
          queue.push(val);
        } else {
          deps.push(`${cmd}=`);
        }
      }
    }
    deps.sort();
    return [
      name,
      itemDiag.argCount,
      itemDiag.expansion,
      itemDiag.overridesBuiltin ? 1 : 0,
      itemDiag.enabled ? 1 : 0,
      builtinOverrideSig,
      deps.join('\x00')
    ].join('\x01');
  }

  function updateMacroPreviewCell(cell, itemDiag, mergedActiveMap, preMergedMacros = false, builtinOverrideSig = '') {
    const rowMacros = itemDiag && itemDiag.valid
      ? { ...mergedActiveMap, [itemDiag.name]: itemDiag.expansion }
      : mergedActiveMap;
    const sig = computeMacroPreviewSignature(itemDiag, rowMacros, builtinOverrideSig);
    if (macroPreviewSigCache.get(cell) === sig) return;

    cell.replaceChildren();
    if (!itemDiag) {
      cell.appendChild(devEl('div', 'elm-mf-macro-error', 'Macro limit reached'));
      macroPreviewSigCache.set(cell, sig);
      return;
    }
    if (!itemDiag.valid) {
      cell.appendChild(devEl('div', 'elm-mf-macro-error', itemDiag.error || 'Invalid macro'));
      macroPreviewSigCache.set(cell, sig);
      return;
    }
    const previewWrap = devEl('div', 'elm-mf-macro-preview-inner');
    const rendered = devEl('span', 'elm-mf-macro-katex');
    try {
      const args = itemDiag.argCount > 0 ? '{x}'.repeat(itemDiag.argCount) : '';
      if (!renderKatexPreview(rendered, `${itemDiag.name}${args}`, false, rowMacros, preMergedMacros)) {
        rendered.textContent = itemDiag.expansion;
      }
    } catch (error) {
      rendered.replaceChildren(devEl('span', 'elm-mf-macro-error', String(error?.message || error)));
    }
    previewWrap.appendChild(rendered);
    if (itemDiag.overridesBuiltin) {
      previewWrap.appendChild(devEl('span', 'elm-mf-badge-warn', 'overrides built-in'));
    }
    if (!itemDiag.enabled) {
      previewWrap.appendChild(devEl('span', 'elm-mf-badge-muted', 'disabled'));
    }
    cell.appendChild(previewWrap);
    macroPreviewSigCache.set(cell, sig);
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
    const modeSwitch = createSegmentedControl(
      null,
      [
        { value: 'table', label: 'Table' },
        { value: 'source', label: 'LaTeX Source' }
      ],
      macroViewMode,
      false,
      (value) => {
        if (macroViewMode === value) return;
        flushTableMacroDrafts();
        macroViewMode = value;
        macroDrafts = SETTINGS.getMacros();
        macroDraftsDirty = false;
        renderWorkspaceMacrosTab(panel);
      },
      'macroView'
    );

    const summaryEl = devEl('div', 'elm-mf-macros-summary');
    if (macroViewMode === 'source') {
      updateMacroSummaryPill(summaryEl, SETTINGS.getMacroDiagnostics());
    }
    toolbar.appendChild(modeSwitch);
    toolbar.appendChild(summaryEl);
    panel.appendChild(toolbar);

    // Quick examples row: strictly \Q, \C (KaTeX already builds in \R, \Z, \N)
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
        renderKatexPreview(prev, demo.expansion, false);
      } catch {
        prev.replaceChildren();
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
        }

        clearTimeout(macroSaveTimer);
        macroSaveTimer = null;
        const beforeRev = SETTINGS.getMacroRevision();
        const base = (macroViewMode === 'table' && Array.isArray(macroDrafts))
          ? macroDrafts
          : SETTINGS.getMacros();
        if (base.length >= maxMacros || base.some((m) => SETTINGS.normalizeMacroName(m.name) === demo.name)) {
          return;
        }
        SETTINGS.setMacros([...base, { name: demo.name, expansion: demo.expansion, enabled: true }]);
        macroDrafts = SETTINGS.getMacros();
        macroDraftsDirty = false;
        notifySettingsChanged(beforeRev !== SETTINGS.getMacroRevision());
        renderWorkspaceMacrosTab(panel);
      });
      demoBar.appendChild(chip);
    });
    panel.appendChild(demoBar);

    const bodyContainer = devEl('div', 'elm-mf-macros-body');
    panel.appendChild(bodyContainer);

    if (macroViewMode === 'source') {
      const hint = devEl('div', 'elm-mf-help',
        'Supported syntax: \\newcommand{\\PL}{\\mathrm{PL}}, \\newcommand{\\abs}[1]{\\left|#1\\right|}, \\DeclareMathOperator{\\Spec}{Spec}, \\def\\Q{\\mathbb{Q}}, % comments.');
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
    const rowEntries = [];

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
    const initialMergedMap = initialSummary.liveMap;
    const initialOverrideSig = computeBuiltinOverrideSig(initialDiag);
    updateMacroSummaryPill(summaryEl, { valid: initialSummary.valid, invalid: initialSummary.invalid });

    const refreshLivePreviews = () => {
      const diagList = SETTINGS.validateMacros(macroDrafts);
      const { liveMap, valid, invalid } = summarizeDiagList(diagList);
      const overrideSig = computeBuiltinOverrideSig(diagList);
      updateMacroSummaryPill(summaryEl, { valid, invalid });
      syncDemoChipStates(panel, macroDrafts, SETTINGS);
      for (let idx = 0; idx < rowEntries.length; idx++) {
        const entry = rowEntries[idx];
        updateMacroPreviewCell(entry.tdPrev, diagList[idx], liveMap, true, overrideSig);
      }
    };

    const bottomBar = devEl('div', 'elm-mf-actions elm-mf-macros-actions');
    const addBtn = devEl('button', 'elm-mf-btn-primary', '+ Add macro');
    addBtn.type = 'button';
    const syncAddButtonState = () => {
      const atLimit = macroDrafts.length >= maxMacros;
      addBtn.disabled = atLimit;
      if (atLimit) addBtn.title = `Maximum ${maxMacros} macros reached`;
      else addBtn.removeAttribute('title');
    };
    syncAddButtonState();

    let emptyStateEl = null;
    let tableEl = null;
    let tbodyEl = null;

    const createEmptyStateEl = () => devEl('div', 'elm-mf-empty-state',
      'No custom macros yet. Click a quick example above or "+ Add macro" to define shortcuts like \\PL \u2192 \\mathrm{PL}.');

    const createMacroTextCell = (tdClass, placeholder, value, ariaLabel, onInputVal) => {
      const td = devEl('td', tdClass);
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'elm-mf-input elm-mf-input-mono';
      input.placeholder = placeholder;
      input.value = value;
      input.setAttribute('aria-label', ariaLabel);
      input.addEventListener('input', () => {
        onInputVal(input.value);
        macroDraftsDirty = true;
        refreshLivePreviews();
        commitMacroDrafts(false);
      });
      input.addEventListener('blur', () => commitMacroDrafts(true));
      td.appendChild(input);
      return td;
    };

    const appendMacroRow = (row, itemDiag, mergedMap, overrideSig = '') => {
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

      const tdDel = devEl('td', 'elm-mf-col-del');
      const delBtn = devEl('button', 'elm-mf-icon-delete', '\u00d7');
      delBtn.type = 'button';
      delBtn.setAttribute('aria-label', `Delete ${row.name || 'macro'}`);

      const tdCmd = createMacroTextCell('elm-mf-col-cmd', '\\PL', row.name, 'Macro command', (val) => {
        row.name = val;
        const labelSuffix = val || 'macro';
        toggle.setAttribute('aria-label', `Enable ${labelSuffix}`);
        delBtn.setAttribute('aria-label', `Delete ${labelSuffix}`);
      });
      const tdExp = createMacroTextCell('elm-mf-col-exp', '\\mathrm{PL}', row.expansion, 'Macro expansion', (val) => {
        row.expansion = val;
      });

      const tdPrev = devEl('td', 'elm-mf-col-prev');
      if (itemDiag) updateMacroPreviewCell(tdPrev, itemDiag, mergedMap, true, overrideSig);
      const entry = { row, tr, tdPrev };
      rowEntries.push(entry);

      delBtn.addEventListener('click', () => {
        const idx = macroDrafts.indexOf(row);
        if (idx < 0) return;
        macroDrafts.splice(idx, 1);
        const entryIdx = rowEntries.indexOf(entry);
        if (entryIdx >= 0) rowEntries.splice(entryIdx, 1);
        tr.remove();
        macroDraftsDirty = true;
        commitMacroDrafts(true);
        if (macroDrafts.length === 0 && tableEl) {
          emptyStateEl = createEmptyStateEl();
          tableEl.replaceWith(emptyStateEl);
          tableEl = null;
          tbodyEl = null;
        }
        syncAddButtonState();
        refreshLivePreviews();
      });
      tdDel.appendChild(delBtn);

      tr.append(tdOn, tdCmd, tdExp, tdPrev, tdDel);
      tbodyEl.appendChild(tr);
      return tr;
    };

    const ensureMacroTable = () => {
      if (tableEl && tbodyEl) return;
      tableEl = devEl('table', 'elm-mf-macro-table');
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      ['On', 'Command', 'Expansion', 'Preview', ''].forEach((title) => {
        headRow.appendChild(devEl('th', null, title));
      });
      thead.appendChild(headRow);
      tableEl.appendChild(thead);
      tbodyEl = document.createElement('tbody');
      tableEl.appendChild(tbodyEl);
      if (emptyStateEl) {
        emptyStateEl.replaceWith(tableEl);
        emptyStateEl = null;
      } else {
        bodyContainer.appendChild(tableEl);
      }
    };

    if (macroDrafts.length === 0) {
      emptyStateEl = createEmptyStateEl();
      bodyContainer.appendChild(emptyStateEl);
    } else {
      ensureMacroTable();
      macroDrafts.forEach((row, index) => {
        appendMacroRow(row, initialDiag[index], initialMergedMap, initialOverrideSig);
      });
    }

    addBtn.addEventListener('click', () => {
      if (!Array.isArray(macroDrafts)) macroDrafts = [];
      if (macroDrafts.length >= maxMacros) return;
      const newRow = {
        id: 'draft_' + Date.now().toString(36) + '_' + macroDrafts.length,
        name: '',
        expansion: '',
        enabled: true
      };
      macroDrafts.push(newRow);
      ensureMacroTable();
      const tr = appendMacroRow(newRow, null, null);
      syncAddButtonState();
      refreshLivePreviews();
      tr.querySelector('.elm-mf-col-cmd input')?.focus();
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
    const verCard = createCardShell('Version');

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
    const linksCard = createCardShell('Links');
    linksCard.appendChild(devEl('p', 'elm-mf-card-desc',
      'Chrome Web Store builds update automatically after Google review and may briefly trail behind GitHub Releases.'));
    const linkActions = devEl('div', 'elm-mf-actions');
    linkActions.appendChild(createExternalLink('Chrome Web Store', CHROME_STORE_URL));
    linkActions.appendChild(createExternalLink('GitHub Repository', GITHUB_REPO_URL));
    linkActions.appendChild(createExternalLink('GitHub Releases', GITHUB_RELEASES_URL));
    linksCard.appendChild(linkActions);
    stack.appendChild(linksCard);

    // Card 3: Privacy & Disclaimer
    const privacyCard = createCardShell('Privacy & Disclaimer');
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
      setTimeout(() => {
        curtain.remove();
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
    if (workspaceActiveTab === 'general') renderWorkspaceGeneralTab(tabPanel);
    else if (workspaceActiveTab === 'macros') renderWorkspaceMacrosTab(tabPanel);
    else if (workspaceActiveTab === 'prompts') renderWorkspacePromptsTab(tabPanel);
    else if (workspaceActiveTab === 'developer') {
      INTERNAL.diagnostics.renderWorkspaceDeveloperTab?.(tabPanel, () => workspaceActiveTab === 'developer');
    } else renderWorkspaceAboutTab(tabPanel);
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
      'Configure repair mode, top-bar control, custom LaTeX macros, copy tools, recommended prompts, diagnostics, and extension info locally in your browser.'));
    header.appendChild(devEl('p', 'elm-mf-ws-disclaimer',
      'Independent third-party extension, not affiliated with ELM, EDINA, or the University of Edinburgh. No user data is collected.'));
    inner.appendChild(header);

    const tabList = devEl('div', 'elm-mf-ws-tabs');
    tabList.setAttribute('role', 'tablist');
    [
      { id: 'general', label: 'General' },
      { id: 'macros', label: 'LaTeX Macros' },
      { id: 'prompts', label: 'Prompts' },
      { id: 'developer', label: 'Developer' },
      { id: 'about', label: 'About' }
    ].forEach((tab) => {
      const btn = devEl('button', 'elm-mf-ws-tab', tab.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.dataset.tab = tab.id;
      btn.addEventListener('click', () => {
        flushTableMacroDrafts();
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
      flushTableMacroDrafts();
      if (workspace) workspace.hidden = true;
      setWorkspaceGlobalListeners(false);
      updateWorkspaceLauncherState();
      return;
    }

    if (!workspace || !workspace.isConnected) workspace = buildWorkspace();
    if (!document.getElementById(PROMPT_BUTTON_ID)) {
      ensurePromptLauncher?.();
    }
    // Sample underlying ELM surface & Back link BEFORE showing the overlay
    // (when closed, elementsFromPoint hits the live ELM pane directly).
    const wasHidden = workspace.hidden;
    let sampledBase = null;
    if (wasHidden) {
      sampledBase = computeWorkspaceBaseBounds();
      sampleNativeMainSurface(sampledBase.top, sampledBase.left);
      sampleNativeBackButtonStyle();
    } else {
      flushTableMacroDrafts();
    }
    workspaceOpenedUrl = location.href;
    macroDrafts = globalThis.ELMMathFixerSettings?.getMacros?.() || [];
    macroDraftsDirty = false;
    positionWorkspace(workspace, { allowHidden: true, baseBounds: sampledBase });
    workspace.hidden = false;
    setWorkspaceGlobalListeners(true);
    renderWorkspaceActiveTab(workspace);
    updateWorkspaceLauncherState();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        const ws = document.getElementById(WORKSPACE_ID);
        if (ws && !ws.hidden) positionWorkspace(ws);
      });
    }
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

  Object.assign(INTERNAL.workspace, {
    openTab(tabId) {
      flushTableMacroDrafts();
      workspaceActiveTab = tabId;
      toggleWorkspace(true);
    },
    closeIfUrlChanged() {
      const workspace = document.getElementById(WORKSPACE_ID);
      if (workspace && !workspace.hidden && location.href !== workspaceOpenedUrl) {
        toggleWorkspace(false);
      }
    },
    syncLauncherAndPosition(button) {
      updateWorkspaceLauncherState(button);
      const workspace = document.getElementById(WORKSPACE_ID);
      if (workspace && !workspace.hidden) positionWorkspace(workspace);
    },
    repositionIfOpen() {
      const workspace = document.getElementById(WORKSPACE_ID);
      if (workspace && !workspace.hidden) positionWorkspace(workspace);
    },
    isDeveloperTabOpen() {
      const workspace = document.getElementById(WORKSPACE_ID);
      return Boolean(workspace && !workspace.hidden && workspaceActiveTab === 'developer');
    },
    refreshDeveloperTabIfOpen(snapshot = null) {
      const workspace = document.getElementById(WORKSPACE_ID);
      if (workspace && !workspace.hidden && workspaceActiveTab === 'developer') {
        const panel = workspace.querySelector('.elm-mf-ws-tabpanel');
        if (panel) {
          const existingBody = panel.querySelector('.elm-mf-devbody');
          if (existingBody) INTERNAL.diagnostics.renderDiagnosticsDashboard?.(existingBody, { compact: false, snapshot });
          else INTERNAL.diagnostics.renderWorkspaceDeveloperTab?.(panel, () => workspaceActiveTab === 'developer');
        }
      }
    },
    refreshGeneralTabIfOpen() {
      const workspace = document.getElementById(WORKSPACE_ID);
      if (workspace && !workspace.hidden && workspaceActiveTab === 'general') {
        const panel = workspace.querySelector('.elm-mf-ws-tabpanel');
        if (panel) renderWorkspaceGeneralTab(panel);
      }
    },
    attachLauncher: attachWorkspaceLauncher
  });

  if (globalThis.ELMMathFixerUI) {
    Object.assign(globalThis.ELMMathFixerUI, {
      toggleWorkspace
    });
  }

  globalThis.ELMMathFixerSettings?.onChange?.((_, meta) => {
    if (!meta?.fromStorage) return;
    notifySettingsChanged(Boolean(meta.macrosChanged || meta.repairModeChanged));
    const workspace = document.getElementById(WORKSPACE_ID);
    if (workspace && !workspace.hidden) {
      if (!(workspaceActiveTab === 'macros' && macroDraftsDirty)) {
        macroDrafts = globalThis.ELMMathFixerSettings?.getMacros?.() || [];
        macroDraftsDirty = false;
        if (workspaceActiveTab !== 'developer') {
          renderWorkspaceActiveTab(workspace);
        }
      }
    }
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
})();
