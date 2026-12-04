# Chrome Web Store Submission Notes

Use this file as a working checklist when publishing ELM Math Fixer.

## Before Uploading

- Confirm `manifest.json` is at the top level of the ZIP.
- Confirm the ZIP includes `settings.js`, `content.js`, `diagnostics.js`, `workspace.js`, `runtime.js`, `math-core.js`, `math-repair.js`, `full-math.js`, `full-doc.js`, `raw-source.js`, `prompts.js`, `ui.css`, `katex/`, `icons/`, `README.md`, `LICENSE`, and `THIRD_PARTY_NOTICES.md`.
- Confirm the extension loads locally from `chrome://extensions`.
- Test on `https://elm.edina.ac.uk/`.
- Run the browser regression tests before packaging.
- Build the ZIP with `powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1`.

Run the local verification commands after installing development dependencies:

```powershell
npm run check
npm test
npm run build
```

## Suggested Store Listing

Name:

```text
ELM Math Fixer
```

Short description:

```text
Fixes common KaTeX math rendering failures on the ELM platform.
```

Detailed description:

```text
ELM Math Fixer is an independent third-party extension (not affiliated with, endorsed by, or operated by the University of Edinburgh, EDINA, or the ELM platform) that improves mathematical formula rendering on ELM.

It locally repairs known failures caused when Markdown alters formulas before KaTeX can render them. These include display math split across paragraphs, standalone equals signs consumed as heading markers, damaged subscript underscores, valid formulas wrapped as code, and accidental doubled backslashes before LaTeX commands.

An in-page Math Fixer workspace is accessible from the top of ELM's left Tools sidebar, opening to a General tab where you can choose between Auto (default: Lite while streaming, upgrades to Raw once settled, with Lite fallback for anything Raw cannot safely handle), Lite (fast on-page DOM repair only without reading chat history), and Raw (renders strictly from the page's own first-party raw Markdown once finished, kept in memory only), as well as switch the top-bar control between a Fixer On/Off Switch and a 4-way Mode bar (Off | Lite | Raw | Auto) and configure copy tools.

The workspace also provides tabs for custom LaTeX Macros (table or \newcommand source), optional Prompts, local Developer diagnostics (also reachable via Alt+click on the top-bar Fixer control), and About. All bundled KaTeX resources run strictly locally inside the browser, with no extra permissions and zero external network requests.
```

Single purpose:

```text
Fix KaTeX rendering problems on https://elm.edina.ac.uk/ by re-rendering affected math formulas in page content.
```

Privacy statement:

```text
This extension runs only on https://elm.edina.ac.uk/, requests no extra permissions, makes zero external network requests, and does not collect, transmit, sell, or share any user data. It is an independent third-party project not affiliated with the University of Edinburgh, EDINA, or ELM. All math rendering repairs and local diagnostics run strictly locally in the browser. User preferences (Fixer On/Off state, General settings including repair mode, top-bar control style, user-prompt and selection LaTeX copy preferences, and custom LaTeX macros) are stored only locally in the browser's localStorage; in Auto or Raw mode, first-party chat history read for raw-anchored rebuilding stays in memory only and is cleared when switching chats (Lite mode does not read chat history).
```

Testing instructions for reviewers:

```text
1. Load the extension.
2. Visit https://elm.edina.ac.uk/.
3. Open an ELM chat page containing Markdown/KaTeX math formulas.
4. Verify that formulas containing subscripts, split display math, and standalone equals signs render correctly.
5. Use the top-bar Fixer control to confirm that the original page can be restored and repairs re-enabled.
6. Click Math Fixer at the top of the left Tools sidebar to open the workspace (General, LaTeX Macros, Prompts, Developer, About), test switching between Auto / Lite / Raw modes and Switch / Mode bar controls, and verify Alt+click on the top-bar control opens quick diagnostics without toggling Fixer.

No external account is provided by this extension. If ELM access is required, please use a reviewer test account for the platform.
```

## Upload Steps

1. Register as a Chrome Web Store developer if you have not done so.
2. Run `powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1` from the repository root.
3. Open the Chrome Developer Dashboard.
4. Open the existing store item (`Add new item` if creating a new listing, or **Package** -> **Upload new package** to update).
5. Upload the ZIP file.
6. Complete Store Listing, Privacy, Distribution, and Test instructions.
7. Submit for review.

## Notes

- Chrome recommends PNG extension icons and specifically notes that SVG and WebP are not supported for manifest icons.
- The extension is intentionally narrow: it only matches `https://elm.edina.ac.uk/*`.
- The ZIP package limit is far above this project size, but avoid adding screenshots, archives, or unrelated files to the ZIP.
