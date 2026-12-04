[English](https://github.com/lambdacdm/ELM-Math-Fixer#english) | [中文](https://github.com/lambdacdm/ELM-Math-Fixer#%E4%B8%AD%E6%96%87)

# ELM Math Fixer

> **Disclaimer:** This is an independent, unofficial project created by a third-party developer. It is not developed, operated, maintained, reviewed, endorsed, or affiliated in any way with the University of Edinburgh, EDINA, or the ELM platform. "ELM" is used here solely to describe compatibility with that platform. This extension requests no extra permissions, makes zero external network requests, and does not collect, transmit, sell, or share any user data — all processing runs locally in your browser, with preferences and custom LaTeX macros stored strictly locally in browser `localStorage`.

<details open>
<summary id="english"><strong>English</strong></summary>

## Overview

ELM Math Fixer is a small Chrome extension that improves KaTeX math rendering on the University of Edinburgh [ELM platform](https://elm.edina.ac.uk/). It is available on the [Chrome Web Store](https://chromewebstore.google.com/detail/elm-math-fixer/llkakngbkhmnfopiidofpnfacmiboddd).

For best results, use the included Math Rendering Fix prompt alongside the extension, although it is not required.

Extension version: 1.4.13.

Bundled KaTeX version: [0.19.1](https://github.com/KaTeX/KaTeX).

This project was developed with the assistance of multiple large language models.

## What It Fixes

ELM appears to parse Markdown before KaTeX, so formulas can be altered or split before the math renderer sees them. The extension repairs these known failure patterns locally in the browser:

- Rebuilds `$$...$$` display math split by Markdown, including swallowed `=` signs and damaged subscripts.
- Repairs shifted `$...$` boundaries that render prose as math or leave formulas unrendered.
- Renders valid formulas left as plain text or inline code while preserving nearby formatting and spacing.
- Corrects accidental doubled backslashes before LaTeX commands and paired set braces.

Repairs run only when the DOM matches a known failure pattern. Each repair uses pattern-specific structural checks and, where appropriate, KaTeX validation.

In short: if a formula ends up split, unrendered, or shown as plain text, the extension repairs it automatically.

It also adds a **Math Fixer** entry at the top of ELM's left Tools sidebar that opens an in-page settings workspace starting on **General** (repair mode, top-bar control style, and copy tools), alongside **LaTeX Macros** (table or `\newcommand` source), **Prompts**, and local **Developer** diagnostics (also reachable via `Alt+click` on the top-bar Fixer control).

The default top-bar switch toggles repairs **On** or **Off** (or switch to **Mode bar** in **General** for direct `Off | Lite | Raw | Auto` selection). In **Auto** mode (default), it repairs formulas right away with **Lite** while a reply streams, switches to **Raw** once finished using the page's own first-party chat history (read in memory only, never leaving your browser), and lets **Lite** step in to fix anything **Raw** cannot safely handle; you can also choose **Lite** (on-page only) or strict **Raw** mode directly.

## How to Use

**Chrome Web Store (stable):** Install the extension directly from the [Chrome Web Store](https://chromewebstore.google.com/detail/elm-math-fixer/llkakngbkhmnfopiidofpnfacmiboddd).

**Install locally (latest version):**

1. Download or clone this repository.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the `ELM-Math-Fixer` folder.
6. Open or refresh `https://elm.edina.ac.uk/`.

No setup is needed — the extension works automatically after you refresh ELM.

## Privacy

This extension runs only on `https://elm.edina.ac.uk/`, requests no extra permissions, makes zero external network requests, and does not collect, transmit, sell, or share any user data. All math rendering repairs and local diagnostics execute strictly inside your browser; your preferences (Fixer state, General settings including repair mode, top-bar control style, and copy tools, plus custom LaTeX macros) are saved only in your browser's local `localStorage` for `https://elm.edina.ac.uk/`. When **Auto** or **Raw** mode is active, it reads the first-party chat history described above in memory only, clears it when you switch chats, and never transmits it anywhere (**Lite** mode does not read chat history).

</details>

<details open>
<summary id="中文"><strong>中文</strong></summary>

> **免责声明：** 本项目为独立第三方开发者制作的非官方工具，与爱丁堡大学（University of Edinburgh）、EDINA 或 ELM 平台**没有任何开发、运营、维护、审核、授权或背书关系**。文中出现的"ELM"仅用于说明本插件与该平台的兼容性。本插件**不索取任何额外权限、不发起任何外部网络请求，也不会收集、传输、出售或分享任何用户数据**——所有公式修复与诊断均在你本地浏览器中运行，偏好设置与自定义 LaTeX 宏仅保存在你浏览器的本地 `localStorage` 中。

## 简介

ELM Math Fixer 是一个小型 Chrome 扩展，用于改善爱丁堡大学 [ELM 平台](https://elm.edina.ac.uk/)上的 KaTeX 数学公式渲染。本扩展可在 [Chrome 应用商店](https://chromewebstore.google.com/detail/elm-math-fixer/llkakngbkhmnfopiidofpnfacmiboddd) 安装。

为获得最佳效果，建议将插件与内置的 Math Rendering Fix 提示词配合使用，但这不是必需的。

插件版本：1.4.13。

内置 KaTeX 版本：[0.19.1](https://github.com/KaTeX/KaTeX)。

本项目借助了多个大语言模型的协助进行开发。

## 这个插件解决什么

ELM 平台看起来会先解析 Markdown，再交给 KaTeX，因此公式可能在进入数学渲染器之前就被修改或拆散。插件会在浏览器本地修复以下已知问题：

- 重建被 Markdown 拆散的 `$$...$$` 展示公式，包括被吞掉的等号和损坏的下标。
- 修复错位的 `$...$` 边界，避免正文被渲染成公式或公式残留为原始文本。
- 渲染残留为普通文本或行内代码的有效公式，同时保留附近的格式和间距。
- 修正 LaTeX 命令和成对集合花括号前误生成的双反斜杠。

插件只在 DOM 符合已知错误特征时执行修复。每类修复都有对应的结构检查，并在适用时使用 KaTeX 校验。

简而言之：公式被拆散、显示不出来或变成普通文字的情况，插件都会自动修复。

同时插件在 ELM 左侧工具栏顶部提供 **Math Fixer** 入口，打开内嵌设置工作区：首页 **General** 集中提供修复模式、顶栏控件形态及原 Copy Tools 复制选项配置，并保留 **LaTeX Macros**（表格与 `\newcommand` 源码视图）、**Prompts** 与本地 **Developer** 诊断面板（顶部 Fixer 控件上的 `Alt+click` 悬浮诊断弹窗同样保留）。

顶栏默认为简洁的 **开 / 关** 滑块开关，也可在 **General** 中切换为 `Off | Lite | Raw | Auto` 四档 **Mode bar**。默认 **Auto** 会在回复流式输出时先用 **Lite** 实时修复，结束后切换为基于第一方聊天记录原文的 **Raw** 重建（只读内存、不离开浏览器），并在 **Raw** 无法安全处理时由 **Lite** 做最终修补；你也可以按需固定使用 **Lite**（仅页面内修复）或严格 **Raw** 模式。

## 如何使用

**Chrome 应用商店（稳定版）：** 直接从 [Chrome 应用商店](https://chromewebstore.google.com/detail/elm-math-fixer/llkakngbkhmnfopiidofpnfacmiboddd) 安装。

**本地安装（最新版本）：**

1. 下载或克隆这个仓库。
2. 打开 `chrome://extensions`。
3. 打开右上角 **开发者模式**。
4. 点击 **加载已解压的扩展程序**。
5. 选择 `ELM-Math-Fixer` 文件夹。
6. 打开或刷新 `https://elm.edina.ac.uk/`。

安装后无需任何设置，刷新 ELM 页面即自动生效。

## 隐私

这个插件只在 `https://elm.edina.ac.uk/` 上运行，不索取额外浏览器权限、不发起任何外部网络请求，也不会收集、传输、出售或分享任何用户数据。所有公式修复与本地诊断均在你的浏览器内完成；开关状态、General 设置（修复模式、顶栏控件样式与复制工具偏好）及自定义 LaTeX 宏仅保存在你当前浏览器针对 `https://elm.edina.ac.uk/` 的本地 `localStorage` 中。处于 **Auto** 或 **Raw** 模式时，插件会读取上文所述的第一方聊天记录用于按原文渲染，原文与诊断统计只存内存、切换聊天即清空，不会传到任何地方（**Lite** 模式不会读取聊天记录）。

</details>
