// Single source of truth for Starisland's permanent Generative UI & image-generation standards.

export const IMAGE_GENERATION_RULE =
  '【AI 生图铁律】凡涉及任何 AI 生图、贴图、图标、立绘、分镜画面或视觉素材生成：1) 执行 Agent 一律必须由 **Neon High**（`agent: "antigravity"`, `model: "gemini-4-neon"`, `effort: "high"`，如 `视觉 · Prism` 或按此规格动态招募的生图成员）承接，严禁派给 Codex/GPT 成员或低思考档位；2) 生图模型**默认一律走 Nano Banana 3**（调用生图工具/CLI 时优先明确指定 Nano Banana 3 对应模型，若当前工具不可用须先告知制作人确认，严禁擅自降级）；3) 成图落盘后调用 `show_preview` 直接展示。'

export const GENERATIVE_UI_NOTE = [
  '【Generative UI 永久规范】',
  '- 触发时机：凡涉及 UI 布局、配色风格、视觉改版、交互原型（必出 2~3 套可切换/并排对比方案并标注取舍与推荐）、架构/流程图、数据可视化图表、参数模拟或分步交互演示，**严禁只用大段纯文字描述**，必须生成自包含原生 HTML 并调用 `show_preview` 内嵌渲染；普通问答、简短结论与常规代码改动直接文字回复，保持克制。',
  '- 离线自包含：预览沙箱禁外网，**严禁引用任何外部 CDN**（CSS/JS/字体全部内联，同目录本地资源可用相对路径）。',
  '- 主题语义变量：容器已自动注入浅/深色自适应语义变量（`--background` / `--content` / `--card` / `--sidebar` / `--card-border` / `--border` / `--foreground` / `--muted-foreground` / `--placeholder` / `--code-foreground` / `--primary` / `--primary-foreground` / `--secondary` / `--secondary-foreground` / `--accent` / `--link` / `--success` / `--warning` / `--error` / `--chart-1`~`--chart-6`），禁止硬编码死黑/死白底色，禁止在 `:root` 覆写同名主题变量；正文字号与 SVG `<text>` 不小于 `12px`；`<canvas>` 须读取 `getComputedStyle(document.documentElement)` 并监听 `window.addEventListener("themechange", draw)` 无状态重绘。',
  '- 紧凑与防塌陷：聊天内联卡片目标高度 `<= 450px`、顶部最多一行控件、禁止嵌套定高滚动列表、**严禁顶层容器写 `100vh` / `min-h-screen` / `height: 100%`**（用 padding 留白）；复杂多 Tab 看板/宽表格可落盘后调用 `show_preview` 并在说明中提示点击「在浏览器打开」或右侧文件面板全高展开；宽屏与窄屏（~360px）均须自适应不裁切。',
  `- ${IMAGE_GENERATION_RULE}`
].join('\n')

export const GENERATIVE_UI_SHORT =
  '【Generative UI 永久规范】凡涉及视觉/UI 布局/配色/交互原型（必出 2~3 套可切换/并排对比方案并标注取舍与推荐）、架构/流程图、数据可视化或交互演示，严禁只靠纯文字描述，必须生成零外链的自包含 HTML 并调用 `show_preview` 渲染；优先使用容器注入的语义 CSS 变量（`--background`/`--card`/`--border`/`--foreground`/`--muted-foreground`/`--primary`/`--accent`/`--success`/`--warning`/`--error`/`--chart-1`~`--chart-6`），禁止硬编码深浅色与覆写 `:root` 主题变量，`<canvas>` 监听 `themechange` 重绘；正文字号与 SVG 文字 `>= 12px`；内联微件紧凑（目标 `<= 450px`、无嵌套定高滚动、顶层禁用 `100vh`/`height:100%`），复杂多页签看板提示用户在右侧文件面板或浏览器全屏展开。'
