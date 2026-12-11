// Single source of truth for Starisland's permanent Generative UI & image-generation standards.

export const IMAGE_GENERATION_RULE =
  '【AI 生图铁律】凡涉及任何 AI 生图、贴图、图标、立绘、分镜画面或视觉素材生成：1) 执行 Agent 一律必须由 **Neon High**（`agent: "antigravity"`, `model: "gemini-4-neon"`, `effort: "high"`，如 `视觉 · Prism` 或按此规格动态招募的生图成员）承接，严禁派给 Codex/GPT 成员或低思考档位；2) 生图模型**默认一律走 Nano Banana 3**（调用生图工具/CLI 时优先明确指定 Nano Banana 3 对应模型，若当前工具不可用须先告知制作人确认，严禁擅自降级）；3) 成图落盘后调用 `show_preview` 直接展示。'

export const VISUAL_PROTOTYPE_RULE =
  '【视觉原型反黑白纯文字铁律】凡制作 HTML 视觉原型、UI 改版、游戏界面、风格比稿或视觉参考，**严禁做成黑白灰纯文字线框稿**！必须满足：1) **独立完整配色与质感**：为每套视觉方案在局部容器内自由定义专属色板（主色/辅助色/强调色/表面色/渐变/光影/圆角与材质，允许在方案画布内自由使用 `#hex`/`rgba`/`linear-gradient`/`radial-gradient`，严禁为迁就宿主变量而把视觉稿做成无色灰白块）；2) **必须图形化与高保真组件化**：每个方案必须具备真实的视觉信息密度——包含定制内联 `<svg>` 图标/插画/徽章/可视化微图、真实项目图片素材（相对路径或 data URI）或真实可交互的界面控件（标签页、进度条、状态标签、悬浮/选中动效、分栏层次），严禁只用纯文字加灰框糊弄；3) **按需比稿不拖慢**：全新界面/重大方向选型出 2~3 套气质截然不同的可切换方案（标注取舍与推荐），局部微调出 1 套高保真可交互稿即可。'

export const GENERATIVE_UI_NOTE = [
  '【Generative UI 永久规范（分场景执行）】',
  '- 触发时机：凡涉及视觉原型/UI 改版/风格参考、架构/流程图、数据可视化图表、参数模拟或交互演示，**严禁只用大段纯文字描述**，必须生成零外链（禁外部 CDN，CSS/JS 全部内联，本地素材可用相对路径）的自包含 HTML 并调用 `show_preview` 呈现；普通问答与常规代码改动直接文字回复。',
  `- ${VISUAL_PROTOTYPE_RULE}`,
  '- **A 类（视觉原型 / UI 界面 / 风格参考）**：大胆使用专属色彩系统、渐变、光影、真实排版层级、定制 SVG 图形/图标与真实素材图，追求接近成品的高保真观感（仅在对比器外框保持清晰可读即可，**绝不禁止 `#hex` 或自定义色板**）。',
  '- **B 类（轻量数据图表 / 架构流程图 / 参数微件）**：用真正的 SVG/Canvas 节点连线与彩色数据系列呈现（活用 `--chart-1`~`--chart-6`、`--primary`、`--accent`、`--success`、`--warning`、`--error` 等多彩语义色，外层表面用 `--background`/`--card`/`--border`/`--foreground`/`--muted-foreground` 自动适配宿主深浅色，`<canvas>` 监听 `themechange` 重绘），同样禁止退化成纯黑白文字列表。',
  '- **版式防塌陷硬规**：正文字号与 SVG `<text>` 不小于 `12px`；**严禁顶层容器写 `100vh` / `min-h-screen` / `height: 100%`**（用 padding 撑开高度防止 iframe 塌陷）；聊天内联微件保持紧凑无嵌套定高滚动，复杂多页签高保真原型提示用户点击「在浏览器打开」或右侧文件面板全屏预览；兼顾宽屏与窄屏自适应。',
  `- ${IMAGE_GENERATION_RULE}`
].join('\n')

export const GENERATIVE_UI_SHORT =
  '【Generative UI 与视觉反黑白铁律】凡涉及视觉原型/UI/风格参考、流程图或数据可视化，必须生成零外链自包含 HTML 并调 `show_preview`：1) **视觉原型/UI 参考严禁黑白纯文字排布**，必须在方案画布内自由使用专属 `#hex` 色板、渐变、光影、高保真控件以及定制 `<svg>` 图标/插画或真实图片（大方向选型出 2~3 套差异化方案，局部微调出 1 套高保真稿即可）；2) **轻量图表/架构微件**用彩色 SVG/Canvas 与 `--chart-1`~`--chart-6`/状态色适配宿主深浅色；3) 字号 `>= 12px`，顶层禁用 `100vh`/`height:100%` 防塌陷。'
