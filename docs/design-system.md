# AI Learning Helper — 项目设计系统

> **当前界面基准（2026-11-22）**：暖色浅底、系统中文字体与现有品牌字体、单一暖橙主操作色。下文 v1.0 的暗色配色与尺寸为历史方案；发生冲突时，以 `frontend/src/index.css` 的当前 tokens 和本节为准。

当前页面层级遵循学习任务：

- 导航按资料、学习、练习、复盘分组，不使用编号暗示必经步骤；学习会话归入知识地图。
- 资料与地图已有内容优先展示，导入和生成表单按需展开；没有内容时展开创建入口。
- 阅读与学习正文获得主要空间。Reader 以容器实测宽度切换分栏，原文适配栏宽；窄屏堆叠，助教可收起。学习页目录与助教可独立开关。
- 结果页先展示诊断与强化入口，再展示未得满分的题目，正确题解析默认折叠；历史页优先提供薄弱概念的复习入口。
- 练习设置先展示本轮目标，题量与难度用于微调。界面使用学习者能理解的文案，隐藏 API、内部字段名和校验细节。
- 主按钮使用 `--accent: #b45309` 配白字，保持正常文字对比度至少 4.5:1；状态文字分别使用深绿、深黄、深红。
- 正文基准 15px，学习 Markdown 为 16px；窄屏不得通过挤窄正文保留固定宽度工具栏。

---

> 适用范围：课程知识学习、思维模型学习、题目练习、AI Tutor 辅助问答
> 技术栈：React 19 + Vite + react-router-dom 7 + 原生 CSS Variables（**不引入新 UI 库**）
> 维护原则：单一事实源 = `frontend/src/index.css` 的 `:root` tokens；本文档为其语义说明与扩展规范

---

## 0. 设计哲学（Design Principles）

产品气质：**学术 / 清晰 / 现代 / 克制**。一切决策回归以下五条原则：

1. **Content First** — UI 让位于内容（知识点、题目、对话）。装饰为零，留白为正。
2. **Calm by Default** — 不闪烁、不脉动、不渐变背景。常驻动效仅限加载指示。
3. **Predictable** — 同一动作在任何页面表现一致；颜色含义稳定（绿=对/通过，红=错/危险）。
4. **Readable** — 行高 1.5–1.75，正文 ≥ 15px，单行 ≤ 75 汉字/字符。
5. **Accessible** — WCAG AA 起步，关键文本对比度 ≥ 4.5:1；键盘可达；尊重 `prefers-reduced-motion`。

**禁止清单（Anti-patterns）**：
- ❌ 营销 SaaS 味：渐变 hero、巨型 CTA、testimonial 轮播、count-up 数字动画
- ❌ Claymorphism / Neumorphism 立体软糖风、emoji 当图标、彩虹配色
- ❌ 用 `scale` 做 hover（会引起布局抖动）；改用 color / border / background 过渡
- ❌ 删除 focus outline 而不提供替代；用 `:focus-visible` 加 2px ring

---

## 1. 推荐 UI 风格

**Scholar Slate（学术暗调·扁平克制）** —— 项目当前已在沿用，本系统将其正式化。

- **基因**：Flat Design（无阴影渐变）+ E-Ink/Paper（高对比、可阅读、零干扰）的暗色变体
- **关键词**：matte、high-contrast、distraction-free、typography-focused、icon-heavy（SVG only）
- **质感**：纯色填充、细边框（1px）、轻圆角（6–10px）、**无 box-shadow**（除下拉/弹层）
- **性能/可达性**：⚡ Excellent · ✓ WCAG AA+ · CSS 原生兼容 10/10
- **适用判断**：学术阅读 + 长时间专注学习 + 暗光环境 → 暗色降低屏幕刺激，indigo 作单一品牌色保证克制

> **可选 Light 模式**（用于未来阅读场景）：见 §10。当前以 Dark 为主。

---

## 2. 色彩系统

### 2.1 主色 / 辅助色 / 背景 / 边框（Dark 默认）

| 角色 | Token | Hex | 用途 |
|---|---|---|---|
| 背景（base） | `--bg` | `#0F172A` (slate-900) | 页面底色 |
| 面板（surface 1） | `--panel` | `#1E293B` (slate-800) | 卡片、侧栏、聊天窗 |
| 面板（surface 2） | `--panel-2` | `#273449` | hover/嵌套/选中行底色 |
| 主文本 | `--text` | `#E2E8F0` (slate-200) | 正文（对比度 14.8:1 ✓ AAA） |
| 次文本 | `--muted` | `#94A3B8` (slate-400) | 标签、meta、辅助说明（对比度 4.6:1 ✓ AA） |
| **主色（品牌）** | `--accent` | `#6366F1` (indigo-500) | 主按钮、激活态、链接强调 |
| 主色 hover | `--accent-hover` | `#818CF8` (indigo-400) | hover/focus、链接文本色 |
| 边框 | `--border` | `#334155` (slate-700) | 1px 分隔线、卡片描边 |

### 2.2 状态色

| 角色 | Token | Hex | 用途 |
|---|---|---|---|
| 成功/正确/通过 | `--success` | `#10B981` (emerald-500) | 正确选项、通过徽章 |
| 警告/中等难度 | `--warn` | `#F59E0B` (amber-500) | medium 难度 tag、警示 |
| 危险/错误 | `--danger` | `#EF4444` (red-500) | 错误选项、删除、错误提示 |
| 信息（可选） | `--info` | `#38BDF8` (sky-400) | calculation 类型、提示 |

**语义背景（半透明叠层）**：正确 `#10B98122`、错误 `#EF444422`（已在 `.option-row.correct/.wrong` 使用）。

### 2.3 学习模式 Tag 配色（保持现有约定，勿随意更换）

| 模式 | 文字色 | 边框色 |
|---|---|---|
| `calculation` | `#38BDF8` | `#0EA5E955` |
| `conceptual` | `#A3E635` | `#84CC1655` |
| `visual` | `#C084FC` | `#A855F755` |
| `coding` | `#818CF8` | `#6366F155` |
| `procedural` | `#FBBF24` | `#F59E0B55` |
| `case_based` | `#F472B6` | `#EC489955` |
| `argumentative` | `#FB923C` | `#F9731655` |
| `experimental` | `#2DD4BF` | `#14B8A655` |
| `memorization` | `#94A3B8` | `#64748B55` |

> **规则**：tag 配色仅用于"学习模式/难度"分类标识，**禁止**挪作主按钮或品牌色。每类文字色与边框色须满足 4.5:1 对比度。

### 2.4 色彩使用规则

- **主色 indigo 只用于**：主按钮背景、激活态边框/左竖条、链接、进度条填充、focus ring。
- **状态色不混用**：绿色专指"正确/通过"，红专指"错误/危险"，琥珀专指"警示/中等"。
- **不引入新色相**：所有颜色限定在 slate / indigo / emerald / amber / red / sky 内。
- **暗背景上的禁用组合**：`--muted` 文字不可放在 `--bg` 上做正文（仅 meta/标签）。

---

## 3. 字体与字号层级

### 3.1 字体栈（沿用现有 system-ui，不替换）

```css
font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
font-family-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
```

**为什么不换成 Lexend/Source Sans 3**：项目当前依赖系统字体（零网络成本、零 FOUT、中英文混排稳定）。`system-ui` 在 macOS/iOS/Windows 均有优质中文回落（PingFang / 微软雅黑），契合"克制、不引入外部依赖"的原则。如未来确需统一品牌字体，参考备选：**Lexend + Source Sans 3**（可达 AAA、专为可读性设计）。

### 3.2 字号层级（Type Scale）

| Token | px | 用途 | 行高 | 字重 |
|---|---|---|---|---|
| `--fs-display` | 24 | 页面标题 `.page-title` | 1.3 | 700 |
| `--fs-h3` | 16 | 卡片标题 `.card h3` | 1.4 | 600 |
| `--fs-body` | 14 | 正文、按钮、输入框（默认） | 1.5 | 400 |
| `--fs-small` | 13 | `.field label`、侧栏项 | 1.5 | 400 |
| `--fs-meta` | 12 | `.card .meta`、tag、score-pill | 1.4 | 400/600 |
| `--fs-micro` | 11 | `.learn-msg-role`、序号 | 1.3 | 700 |

**移动端**：`@media (max-width: 768px)` 时正文不低于 15px（避免 iOS Safari 自动放大）。

### 3.3 排版规则

- **行长**：阅读型段落（知识点讲解、AI 回答）单行 ≤ 75 字符；`.learn-content` 应设 `max-width: 70ch`。
- **段落间距**：`<p>` 之间 `margin: 2px 0`（聊天紧凑）；阅读型容器 `margin: 8px 0`。
- **链接**：默认 `--accent-hover`，hover 加下划线（已在 base 样式中）。

---

## 4. 组件规范

### 4.1 卡片（Card）

```
背景: var(--panel)    边框: 1px solid var(--border)    圆角: 10px
内边距: 18px 20px    外边距: 0 0 16px    无 box-shadow
hover 行为: 不变（卡片非可点击时）；可点击卡片 → border 变 var(--accent) + cursor-pointer
```

- **变体**：`.stat`（统计卡，padding 16px，value 22px/700）
- **空状态**：`.empty` 用 `border: 1px dashed`，padding 40px，居中 muted 文案
- **禁用**：投影 / 渐变 / 多层背景

### 4.2 按钮（Button）

| 变体 | 背景 | 文字 | 边框 | 用途 |
|---|---|---|---|---|
| Primary | `--accent` | `#fff` | none | 主操作（提交、下一步） |
| Primary hover | `--accent-hover` | — | — | `:hover:not(:disabled)` |
| Secondary | `--panel-2` | `--text` | `1px solid --border` | 次要操作（取消） |
| Secondary hover | `--border` | — | — | — |
| Danger | `--danger` | `#fff` | none | 删除、放弃 |
| Disabled | opacity 0.5 | — | — | `cursor: not-allowed` |

通用：`font-size: 14px`、`padding: 8px 16px`、`border-radius: 6px`、`transition: background 0.15s`、`cursor: pointer`。
小按钮（`.learn-quick-btn`）：`font-size: 12px`、`padding: 4px 10px`。

**规则**：
- 异步操作中必须 disable + 显示 loading（spinner 或文字"提交中…"）。
- 仅一个 Primary 按钮每屏/每卡片；其余用 Secondary。
- Focus ring：`:focus-visible { outline: 2px solid var(--accent-hover); outline-offset: 2px; }`

### 4.3 输入框（Input / Textarea / Select）

```
背景: var(--bg)    文字: var(--text)    边框: 1px solid var(--border)
圆角: 6px    padding: 8px 10px    font-size: 14px    width: 100%
focus: border-color: var(--accent)（保留可见 focus ring）
```

- `textarea`：`min-height: 100px; resize: vertical;`（聊天输入 `min-height: 60px; resize: none;`）
- `input[type=number]`：`width: 100px`
- **必须配 `<label for>`**，禁止 placeholder-only 标签
- placeholder 用 `--muted`，且不能替代 label

### 4.4 侧边栏（Sidebar）

```
宽度: 240px    背景: var(--panel)    右边框: 1px solid var(--border)
padding: 20px 0    flex-shrink: 0
```

- **标题**：`font-size: 16px`、左 padding 20px、底部 1px 分隔线、颜色 `--accent-hover`
- **导航项 `.nav-item`**：padding `10px 20px`、color `--muted`、hover → bg `--panel-2` + color `--text`
- **激活态 `.nav-item.active`**：bg `--panel-2`、color `--accent-hover`、**左 3px 实色竖条** + `padding-left: 17px`（补偿 3px）
- **底部 `.sidebar-footer`**：`margin-top: auto`、顶部 1px 分隔、font-size 13px
- 图标：8px gap、固定 24×24 viewBox（Lucide / Heroicons SVG，**不用 emoji**）

### 4.5 聊天窗口（AI Tutor Panel）

容器 `.learn-tutor`：
```
背景: var(--panel)    边框: 1px solid var(--border)    圆角: 10px
高度: calc(100vh - 220px); min-height: 500px
display: flex; flex-direction: column; min-height: 0
```

**Header**：padding `12px 16px`、底部 1px 分隔、列布局 gap 2px。
**消息区 `.learn-tutor-messages`**：`flex: 1; overflow-y: auto; padding: 12px 14px; gap: 10px`。
**消息气泡 `.learn-msg`**：padding `8px 10px`、圆角 8px、1px 边框、font-size 13px、line-height 1.5。
- 用户 `.learn-msg-user`：bg `--panel-2`、border `--accent`、`margin-left: 24px`（右靠）
- AI `.learn-msg-assistant`：bg `--bg`、`margin-right: 24px`（左靠）
- 角色标签 `.learn-msg-role`：font-size 11px、color `--muted`
- 引用条 `.learn-msg-cites`：`flex-wrap: wrap; gap: 4px`
**快捷按钮区 `.learn-tutor-quick`**：顶部 1px 分隔、flex-wrap、gap 6px。
**输入区 `.learn-tutor-input`**：顶部 1px 分隔、列布局 gap 6px、textarea `min-height: 60px; resize: none`。

**UX 规则**：
- AI 回复进行中显示 typing indicator（三点跳动），**仅在加载场景使用跳动**。
- 自动滚动到底部；用户上滚时暂停自动滚动（避免打断阅读）。
- 长回答支持分段流式渲染；保留 `prefers-reduced-motion` 时关闭流式光标。

---

## 5. 间距、圆角、阴影规范

### 5.1 间距（4 的倍数 base-4）

| Token | px | 用途 |
|---|---|---|
| `--sp-1` | 4 | tag 内、icon gap、紧凑间距 |
| `--sp-2` | 8 | 字段内 label-input、行内 gap |
| `--sp-3` | 12 | `.row/.col` gap、卡片间 |
| `--sp-4` | 16 | 卡片底 margin、按钮组 |
| `--sp-5` | 20 | 侧栏 padding、卡片左右 padding |
| `--sp-8` | 32 | `.main` padding 上下 |
| `--sp-10` | 40 | `.main` padding 左右、`.empty` padding |
| `--sp-12` | 48+ | 区块分隔 |

**主内容区**：`padding: 32px 40px; overflow-y: auto;`（沿用 `.main`）。

### 5.2 圆角

| Token | px | 用途 |
|---|---|---|
| `--r-sm` | 6 | 按钮、输入框、option-row、小元素 |
| `--r-md` | 8 | 聊天气泡 |
| `--r-lg` | 10 | 卡片、面板、聊天容器 |
| `--r-pill` | 999 | tag、进度条 |

### 5.3 阴影（克制使用）

**默认无阴影**。仅在以下场景使用，且为单层细阴影：
```css
--shadow-pop: 0 4px 12px rgba(0, 0, 0, 0.35);  /* 下拉菜单、Modal、Toast */
```
卡片、按钮、输入框**一律不加阴影**，靠 1px 边框 + 背景层级表达深度。

---

## 6. 学习系统专属 UX 规则

### 6.1 认知负荷控制

- **一屏一主任务**：学习会话页 = 主内容 + 步骤侧栏 + AI Tutor，三栏只在 ≥ 1100px 显示；窄屏堆叠。
- **渐进披露**：知识点按步骤展开（`.learn-sidebar` 步骤列表），不一次性铺完。
- **进度可见**：顶部 `.learn-progress-bar`（高 6px、pill、indigo→indigo-hover 渐变填充、`transition: width 0.25s`）。
- **chunking**：长知识点拆分到 H3 子标题，每块 ≤ 一屏。

### 6.2 题目与反馈

- **选项行 `.option-row`**：cursor pointer、hover 加深背景、`.selected` border 变 indigo、`.correct` 绿边 + 绿底、`.wrong` 红边 + 红底。
- **提交后**：禁用所有选项（防误改），正确答案固定高亮，错误项附简短解析。
- **分数徽章 `.score-pill`**：pass（绿底绿字）/ fail（红底红字），font-weight 600。
- **不使用**闪烁/震动表达对错（避免 motion 焦虑）。

### 6.3 AI Tutor 交互

- 快捷按钮（`.learn-quick-btn`）置于输入框上方，提供"再解释一遍 / 举例 / 测验我"等脚手架。
- 引用（`.learn-msg-cites`）必须可点击跳转到对应材料锚点。
- AI 回答中代码块用 `.mono` 等宽字体 + `--bg` 背景 + 1px 边框。

### 6.4 可达性（强制）

| 项 | 要求 |
|---|---|
| 对比度 | 正文 ≥ 4.5:1，大字（≥ 18.66px 或 14px+bold）≥ 3:1 |
| 触控目标 | 移动端 ≥ 44×44px（快捷按钮当前偏小，移动端需放大） |
| Focus | 所有交互元素 `:focus-visible` 显示 2px indigo ring + 2px offset |
| 键盘 | Tab 顺序 = 视觉顺序；ESC 关闭弹层；Enter 提交表单 |
| 表单 | `<label for>` 配对；错误信息 `aria-describedby` 关联 |
| 图标 | 仅 SVG（Lucide/Heroicons），`aria-hidden="true"` 装饰；语义图标加 `aria-label` |
| 动效 | `@media (prefers-reduced-motion: reduce)` 关闭过渡与流式光标 |

### 6.5 动效规则

| 场景 | 时长 | 缓动 |
|---|---|---|
| hover / 颜色过渡 | 150ms | `ease-out` |
| 进度条 width | 250ms | `ease-out` |
| Modal / Dropdown 进入 | 200ms | `ease-out` |
| 退出 | 150ms | `ease-in` |
| 加载 spinner / typing 三点 | 持续 | linear（唯一允许的常驻动效） |

> 禁止 > 500ms 的 UI 过渡；禁止 `animate-bounce` 装饰；禁止数字 count-up。

### 6.6 响应式断点（沿用现有）

| 断点 | 行为 |
|---|---|
| `< 1100px` | 学习三栏 → 主内容 + AI Tutor 双栏（步骤侧栏折叠为顶部横向滚动） |
| `< 768px` | `.learn-main` 单列；侧栏可抽屉式；触控目标放大；正文 ≥ 15px |

### 6.7 加载与错误

- **加载**：骨架屏（skeleton）优于 spinner；列表/卡片首屏使用 `animate-pulse` 占位（暗色用 `--panel-2`）。
- **空状态**：`.empty`（虚线边框 + muted 文案 + 引导操作按钮）。
- **错误**：红边表单 + 红色文字提示紧邻字段；网络错误用 Toast（顶部居中，`--danger` 边框，3s 自动消失）。
- **永远不要**让 UI 在异步期间冻结而无反馈。

---

## 7. 图标规范

- **库**：Lucide React 或 Heroicons（任选其一，全项目统一）。
- **尺寸**：导航/按钮 20px、tag/小元素 16px、装饰 24px，固定 viewBox 24×24。
- **颜色**：`stroke: currentColor`，跟随父元素文本色。
- **禁用 emoji 作 UI 图标**（✅ 用 SVG；❌ 用 🎨🚀⚙️）。

---

## 8. z-index 层级

| Token | 值 | 用途 |
|---|---|---|
| `--z-base` | 0 | 默认内容流 |
| `--z-sticky` | 10 | 粘性 header / 学习页进度条 |
| `--z-dropdown` | 20 | 下拉菜单 |
| `--z-overlay` | 30 | Modal 遮罩 |
| `--z-toast` | 50 | Toast 通知 |

> 不使用随意 magic number；所有 z-index 必须从该尺度取值。

---

## 9. 落地清单（实施 Checklist）

新增组件 / 页面时核对：

- [ ] 仅使用 §2 色板中的颜色，未引入新色相
- [ ] 主色 indigo 仅用于品牌/激活/链接/focus
- [ ] 字号取自 §3.2 scale；正文 ≥ 14px（移动端 ≥ 15px）
- [ ] 圆角取自 §5.2；无未授权阴影
- [ ] 按钮遵循 §4.2 变体；每屏仅一个 Primary
- [ ] 表单有 `<label for>`；非 placeholder-only
- [ ] 所有交互元素 `cursor: pointer` + `:focus-visible` ring
- [ ] hover 仅 color/border/background 变化，不用 `scale`
- [ ] 无 emoji 图标；SVG 来自统一库
- [ ] 异步操作有 loading + 最终反馈
- [ ] `prefers-reduced-motion` 下关闭非必要动效
- [ ] 移动端触控目标 ≥ 44px；窄屏断点验证

---

## 10. 附录：可选 Light 模式（Paper Academic）

> 当前不实施，留作未来"长时间阅读"场景选项。若启用，遵循 E-Ink/Paper 风格：高对比、零渐变、衬线阅读字体（Georgia / Source Serif）。

| 角色 | Hex |
|---|---|
| `--bg` | `#FDFBF7`（paper white） |
| `--panel` | `#FFFFFF` |
| `--panel-2` | `#F5F5F5` |
| `--text` | `#1A1A1A`（ink） |
| `--muted` | `#4A4A4A` |
| `--accent` | `#4F46E5`（indigo-600，保证 AA） |
| `--border` | `#E0E0E0` |
| `--success / --warn / --danger` | 同 Dark |

切换机制：通过 `data-theme="light"` 在 `<html>` 上切换，CSS 用 `[data-theme="light"]` 覆写 tokens。**不在 v1 实现**。

---

**版本**：v1.0 · 2026-06-16
**事实源**：`frontend/src/index.css:1`（tokens）+ 本文档（语义）
**下次评审触发**：新增页面类型、引入 UI 库、或用户研究反馈时
