# Pixel 皮肤：设计文档

2026-12-09 · 状态：已确认，全部已实现（2026-12-10）

视觉规格来源：UI 参考手册的“Pixel 浅色版”页
（https://claude.ai/artifact/Rcyo7xG3CMkFV7ydcUxqq7#px），下文简称“手册”。
颜色、字体、组件形状以手册为准，本文只写怎么落到代码里。

**两者冲突时怎么办**（*我的决定*）：视觉上以手册为准。手册里需要改布局或 DOM 结构的项
不做，除非本文明确列出。目前不做的有：面板头把模型名和“1 server”并成一行、8px 方块光标。

## 1. 为什么做

MCPJam 研究 fork（hanxu12/inspector）要给 COLING 2027 system demo 出论文截图和
演示视频，截止 2026-12-18。团队 12/6 定的方向是“保留现有主题，在 Settings 里加主题”。
Pixel 是手册里五套控制台方案中的 E，这次先做它。

## 2. 目标、非目标、反目标

**目标**

- Settings 里多一个“皮肤”选项，可以在 Default 和 Pixel 之间切换，选择保存在本机。
- 选了 Pixel 后，整个应用都是 Pixel 风格：Playground、Evaluate、Evals、Swarms、
  Home、Settings 及侧栏、顶栏、弹窗、下拉菜单、toast，没有哪个页面还留着默认主题的样子。
  唯一例外是模拟 host 的聊天消息，它们保持 host 的样子（5.6）。
- 悬停、按下、键盘焦点、选中这些状态也按手册做成 Pixel 风格。

**非目标**

- 不改功能和布局，不加新页面。
- 不做 Pixel 暗色版（手册只设计了浅色）。
- 不改默认 Jam 主题的样子。
- Dark mode、Ledger 两套方案这次不做；这套机制做完以后加它们只需各写一个文件。

**反目标**（技术上能跑，但这样就算失败）

- 没选 Pixel 的用户看到任何变化（第 7 节的“组件行为改进”除外，那部分是有意为所有皮肤做的）。
- 组件代码里出现 `preset === "pixel"` 这类判断。
- 选了 Pixel 后某个页面一半是 Pixel、一半是默认主题，截图一眼能看出拼接。
- 正文或小字对比度低于 4.5:1。

## 3. 约束

- AGENTS.md：颜色走 role token；组件不写死颜色（chat-ui 的 trace 配色除外）；
  单文件不超过 800 行；不新增根目录文件；只格式化改动的行。
- 改 `tokens.css` 必须跑 `design:sync` / `design:check` / `design:lint`。
  本方案**不改** `tokens.css`，Pixel 的值全部写在 preset 里，默认 token 不动。
- 手写代码少于 800 行（`npm run slop:size`），超过就加 `large-pr` 标签。
- PR 只提到 `hanxu12/inspector`，分支只推 `origin`（FangzhiLi/inspector）。
- UI 改动要按 frontend-design skill 做，并用 run-inspector 截图验证。

## 4. 考虑过的方案

| 方案 | 做法 | 结论 |
|---|---|---|
| **A. preset token + Pixel 专属样式表** | `index.css` 加一组 `pixel` token；另写 `themes/pixel.css`（token）和 `themes/pixel-shapes.css`（形状），只在 `[data-theme-preset="pixel"]` 下生效，按 `data-slot` / `data-state` 等标记给共用组件加 Pixel 形状和状态样式 | **选这个** |
| B. 组件内按皮肤分支 | 每个组件读当前皮肤，写 `preset === "pixel" ? … : …` | 改几十个文件，每加一套皮肤都要再改一遍，还违反“组件只用 role token” |
| C. 只换颜色 | 只加 preset token | 最快，但没有像素字、硬投影这些 Pixel 的辨识度 |

选 A 的理由：所有页面用的都是 design-system 里的共用组件，样式写在一处，选了 Pixel
就全局生效，不选时一个像素都不变。A 只能改样式，不能改结构，所以下面两类改动另外处理：

- 组件缺少可以挂样式的标记，比如 Button 没有把 variant 写到 DOM 上：在组件上补标记，不写样式。
- 需要新的 DOM 或行为，比如侧栏里跟着鼠标滑动的悬停底、Sessions 列表的骨架加载：
  直接改组件，颜色用 role token，所有皮肤一起受益（第 7 节）。

## 5. 已定的设计

### 5.1 切换机制（沿用现有）

- 皮肤值存在 `localStorage.themePreset`，`updateThemePreset()` 把它写到
  `<html data-theme-preset="…">`。Pixel 只挂在 `:root` 上，不写
  `.app-theme-scope[data-theme-preset="pixel"]`，原因见 5.6。
- `THEME_PRESET_OPTIONS`（`client/src/types/preferences/theme.ts`）加一项
  `{ label: "Pixel", value: "pixel" }`。不写 `primary`：代码里没有地方读它，
  而且 client 的 TS 里不允许出现颜色字面量（pre-commit 的 slop 检查会拦）。
- 原来改了皮肤要刷新页面才生效（`updateThemePreset` 只在启动时调用）。现在
  `PreferencesStoreProvider` 订阅 `themePreset`，一变就写到 `<html>` 上。

### 5.2 Settings 里的选择器

- Appearance 页、Theme 组下面加一组“Skin”单选卡片，样式和现有 Light / Dark / System
  卡片一致，调用已有的 `setThemePreset`（现在没有任何界面调用它）。
- 选择器只列 Default 和 Pixel（*我的决定*）：Brutalist / Soft Pop / Tangerine 没有在
  各页面验证过，demo 期间不放出来，但已经存了这些值的用户不受影响。
  列表是 `theme.ts` 里的 `SETTINGS_THEME_PRESETS`。
- 每张卡片用和 Light / Dark 卡片一样的小骨架图预览。Pixel 卡片靠 `.theme-preview-pixel`
  这个类拿到 Pixel 的 token，它和 Pixel token 写在同一个选择器里。

### 5.3 暗色模式下选了 Pixel（*我的决定*）

Pixel 只有浅色。所有 Pixel 选择器都带 `:not(.dark)`，所以暗色模式下自动回到 Default 暗色。
Pixel 卡片下加一行说明：“Light mode only. Dark mode uses Default.”
注意：preset 选择器 `:root[data-theme-preset]` 比 `.dark` 优先级高，
不加 `:not(.dark)` 的话暗色模式会显示成 Pixel 浅色，必须加。

### 5.4 Token（写在 `design-system/src/themes/pixel.css`，由 `index.css` 引入）

| token | Pixel 值 | 用途 |
|---|---|---|
| `--background` | `#fbfbf8` | 主区、页头 |
| `--card` / `--popover` | `#ffffff` | 面板、输入框、选择器、弹层 |
| `--sidebar` / `--secondary` | `#f4f2ea` | 侧栏、表头、面板头 |
| `--muted` | `#f4f2ea` | 分段控件底、Trace 表头 |
| `--accent` / `--sidebar-accent` | `#fff1d6` | 选中（侧栏激活、选中行、选中 chip） |
| `--chrome-hover` / `--chrome-control-hover` / `--chrome-button-hover` | `#ebe7da` | 悬停 |
| `--chrome-control` / `--chrome-button` | `#ffffff` | 顶栏和侧栏里的控件底 |
| `--border` / `--divider` / `--sidebar-border` | `#e6e2d5` | 所有分隔线 |
| `--input` / `--chrome-control-border` | `#dcd7c7` | 输入框、选择器描边 |
| `--foreground` 及各 `*-foreground` | `#1a1a17` | 标题、正文、值 |
| `--muted-foreground` | `#69675e` | 说明、表头、占位符。比手册的 `#6e6c63` 深一级：后者在悬停底 `#ebe7da` 上只有 4.26:1 |
| `--primary` / `--primary-foreground` | `#ff5229` / `#1a1a17` | 主按钮、发送 |
| `--primary-strong` / `--primary-strong-foreground` | `#c4301a` / `#ffffff` | 链接和白底上的橙色字。手册的 `#e5391b` 当字色只有 4.26:1，`#c4301a` 是 5.35:1 |
| `--ring` | `#ff5229` | 焦点 |
| `--radius` | `2px` | 全局圆角基准。Tailwind 由它派生 `rounded-sm` / `rounded-md` = 0、`rounded-lg` = 2px、`rounded-xl` = 6px（`index.css` 的 `@theme inline`），所以还要靠形状规则统一成 2px（5.5） |
| `--shadow-*` | 全部为 `none` | Pixel 没有柔和阴影，只有硬投影（5.5） |

手册没规定的 token（success、warning、info、chart、json、code、diagram 等）不写，沿用 Default。
success、warning、destructive 当填充色够用，当小字只有 2 到 4:1，所以文字另外用深一级的颜色（5.5）。
`--chrome-*` 必须写：现有 preset 都没写，所以 Brutalist 的侧栏悬停至今还是 Jam 的颜色。
`design-system/src/__tests__/pixel-theme.test.ts` 检查这些值，以及正文、次级字、主按钮的对比度都 ≥ 4.5:1。

### 5.5 形状和状态（写在 `design-system/src/themes/pixel-shapes.css`，由 `index.css` 引入）

**作用范围**：所有规则写在一个 `@scope` 里：

- 从浅色页面的根开始，遇到模拟 host 的区域（`.app-theme-scope`）和暗色区域停下；
- 在 `[data-mcpjam-chrome]`（host 区域里 MCPJam 自己的界面）重新开始；
- Settings 里的两张皮肤预览各自保持自己的形状，跟当前用哪套皮肤无关。

这些规则不在任何 CSS layer 里，所以能盖过 Tailwind 的工具类。带 `!important` 的工具类盖不过，
要改它读的变量（例：侧栏激活项用 `--background`）。`@scope` 里的普通选择器不匹配作用域的根元素，
根元素自己要写成 `:scope[data-slot="…"]`。

- **字体**：正文 Inter、等宽 JetBrains Mono、像素字 Silkscreen，都由 `@fontsource` 在
  `client/src/main.tsx` 引入，不依赖 Google Fonts。Silkscreen 只用在 10px 左右的大写短标签
  （侧栏分组名、表头、小标题、New 角标、头像字母）和两处 MCPJam 字标（侧栏、Playground 欢迎页）。
- **主按钮**：`#ff5229` 底、`#1a1a17` 字、`2px 2px 0` 硬投影；悬停 `#f24a22`；
  按下移动 2px 并去掉投影；不可用时是灰色描边。发送按钮例外：输入框为空时也保持橙色，同手册。
- **次级、ghost、outline 按钮**：悬停底 `#ebe7da`，没有投影。
- **圆角统一 2px**。加载圈和单选框保持圆形：方的加载圈看不出在转，单选框靠圆形和复选框区分。
  状态小圆点改成方点。
- **橙色小字**：`text-primary` 在暖白底上只有 3.12:1，映射到 `--primary-strong`；图标仍用亮橙。
- **状态小字**：成功 `#1a6b3a`、警告 `#855000`、失败 `#b3261e`，条、点、图标仍用原来的亮色。
  `text-muted-foreground/50` 这类更浅的次级字和占位符一律用 `--muted-foreground`。
- **自带底色的按钮不动**：调用方自己写了 `bg-…` 或 `hover:bg-…` 的按钮（删除、Change photo 等）
  保持自己的样子，规则只认 variant 原来的 class。
- **焦点**：输入框描边 `#ff5229` 加 3px 的 16% 橙色光圈；按钮是 2px 橙色外框。
- **选中**：`#fff1d6` 底；侧栏项、工具行、运行记录行和 Trace 行再加一条 2px `#ff5229` 左边。
- **分段控件**：选中段白底加 2px 橙色下划线。Chat / Trace / Raw 靠左，每格 112px；对比窗格里三格平分窗格宽度。
  工具面板的计数 tab 选中时用 `#fff1d6`。
- **弹层**（弹窗、菜单、下拉、toast）：`#dcd7c7` 边，`3px 3px 0` 的 12% 黑硬投影。
- **顶栏色阶**：顶栏下沿 4px 五格色阶，横跨侧栏，全页只出现一次。
- **Trace**：用户 `#ffaf01`、agent `#ff8204`、tool `#329c91`，条是 10px 高的直角；
  Latency 列去掉每行的时钟图标。
- **输入光标**：`caret-color: #ff5229`。浏览器做不出方块光标，不做。

### 5.6 模拟 host 的区域保持 host 的样子（2026-12-09 已定）

Playground 聊天区、多模型对比卡片、eval 用例编辑器里的聊天、`host-styled-shell` 都在模拟某个 host
（Claude、ChatGPT 等）。它们带 `.app-theme-scope`，并通过 `getScenarioShellStyle` 把 host 的
token 写成内联样式。代码里所有用到 `.app-theme-scope` 的地方都是这类区域。

规则：**host 的内容保持 host 的样子；嵌在里面的 MCPJam 自己的界面是 Pixel。**

| 区域里的部分 | 样子 |
|---|---|
| 聊天消息、里面渲染的 MCP App 小组件 | host 的样子，Pixel 不碰 |
| 左右侧栏、工具条、Chat / Trace / Raw 切换条、Trace 和 Raw 视图、欢迎页、输入框和发送按钮、对比卡片的面板头和空状态 | Pixel |

输入框最初划给 host，实现时改成 Pixel（*我的决定*）：手册的 Pixel 稿里输入框就是 Pixel 样式，
而且它是 MCPJam 的输入框，不是 host 的。想改回去，删掉输入框外层的 `data-mcpjam-chrome` 就行。

浅色页面里选了暗色的 host 时，那一块（含里面的面板头和输入框）整个用 Default 暗色，因为 Pixel 没有暗色版。

做法：

- Pixel token 块只写 `:root[data-theme-preset="pixel"]:not(.dark)`。`.app-theme-scope`
  已有一个默认 token 块（`design-system/src/index.css` 约 302 行），会在区域内把颜色重置回默认，
  再叠上 host 的内联样式。但这个块不管 `--radius`、`--chrome-*`、`--sidebar-*`、`--divider`、
  `--primary-strong`、`--shadow-*`，它们会从 `:root` 把 Pixel 的值继承进来。所以 `pixel.css`
  里还有一个重置块 `:root[data-theme-preset="pixel"]:not(.dark) .app-theme-scope`，把这些值设回
  Default。测试会检查重置块的变量正好是“Pixel 改了、scope 块没管”的那些，值和 Default 一致。
  不用改 `getScenarioShellStyle`，也不用去掉 `PlaygroundMain.tsx` 里 thread shell 上的 `data-theme-preset`。
- 形状规则靠 `@scope` 的下边界停在 `.app-theme-scope`（5.5）。
- 嵌在区域里的 MCPJam 界面（上表第二行），在它们的根元素上补标记 `data-mcpjam-chrome`。
  `pixel.css` 在这些元素上重新声明 Pixel token，形状规则也对它们生效。
  CSS 变量从最近的祖先继承，所以子元素上重新声明的值会盖过外层 host 的内联值。
- Playground 整个 tab 外面就有一层带 host 内联 token 的壳，工作区再用 `data-mcpjam-chrome`
  包回 Pixel。里面的聊天区因此拿不到 host 的字体和投影，所以这层壳把它们另存成
  `--host-*`，重置块优先用 `--host-*`，没有才用 Default。
- 对比卡片本身是 host 区域，但外框是我们的，所以外框的两条规则单独写在 `@scope` 外面。
- Pixel 下截图时，聊天区显示的是 Settings 里当前选的 host 的样子。论文截图要统一选同一个 host。

### 5.7 组件标记（只加属性，不加样式，不改 Default 外观）

- `Button` 加 `data-button-variant`。不用 `data-variant`：别的基础组件已经用了这个名字；
  也不能靠 `data-slot="button"`，包在 tooltip 或菜单里时它会被换掉。
- 其余是 `data-slot`（`app-header`、`app-logo`、`chat-composer`、`tool-row`、`run-row`、
  `trace-row`、`compare-pane-*`、`section-label` 等）和选中状态的 `data-state`。
  完整清单就是 `pixel-shapes.css` 里的选择器。
- 唯一多出来的内容：对比卡片空状态加了一行 “No messages yet”，在 Default 里只给读屏软件，
  Pixel 里显示出来。

## 6. 逐页排查（让“整个应用都是 Pixel”成立）

5.4 和 5.5 写完后，大部分页面会自动变成 Pixel。剩下的问题来自写死的 Tailwind 颜色
（`bg-blue-500` 这种）。目前统计：evaluate 6 处、evals 27 处、swarms 33 处、
ui-playground 12 处、chat-v2 225 处（大部分是允许单独存在的 trace / 聊天配色）。

处理原则，按顺序：

1. 写死的颜色本身就是语义色（成功绿、失败红），在 Pixel 下也不违和：保留。
2. 有对应的 role token，并且 Default 下的值几乎一样（比如 `--success`、`--info`）：换成 token。
   换之前截 Default 的图对比，确认没有可见差别。
3. 换成 token 会改变 Default 的样子：不动组件，在 `pixel.css` 里覆盖。

排查范围和截图矩阵：Home、Playground（Chat / Trace / Raw）、Evaluate（列表、运行结果）、
Evals、Swarms、Settings、侧栏展开和折叠、一个弹窗、一个下拉菜单、一个 toast。
每页截 Default 浅色、Pixel 浅色、Pixel + 暗色模式（应和 Default 暗色一样）三张。

实际范围按 demo 收窄到 Connect、Playground、Evaluate、Swarms 和 Settings。其他页面用的是同一批
共用组件，也会变成 Pixel，但没有逐页看过。

## 7. 组件行为改进（所有皮肤都受益，可以砍）

- **侧栏滑动悬停底**（`sidebar/sidebar-hover-pad.tsx`）：侧栏里共用一块底，跟着鼠标在项之间滑动，
  200ms，途中缩到 0.955 再弹回；第一次移进来时原地出现。悬停项右侧淡入路由名，读屏软件读不到它。
  开了“减少动态效果”时直接跳过去。颜色仍是各皮肤原来的悬停色，Pixel 下是 `--chrome-hover`。
- **Sessions 骨架加载**（`chat-v2/history/SessionListReveal.tsx`）：第一次加载时保留 Sessions 标题，
  下面是 5 行和真实行对齐的骨架，代替居中的加载圈；数据到了以后 150ms 淡入。
  Pixel 下是直角、分 10 步走格的高光。

这两项会改变 Default 的样子，需要团队点头。每一项都能单独去掉，不影响 Pixel 本身。

## 8. 以后再说

- `theme.ts` 里 `generated:themePresets` 那段在本仓库找不到生成脚本，先手动改标记之间的内容；
  如果后端仓库有生成脚本，改成用脚本生成。
- 和手册仍有的差别：host 图标不是像素画；面板头没有把模型名和“1 server”并成一行；
  没有 8px 方块光标；欢迎页手册里没画，这里按同一套规则推出来。
