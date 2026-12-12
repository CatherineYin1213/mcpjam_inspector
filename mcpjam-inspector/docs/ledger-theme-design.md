# Ledger 皮肤：设计文档

2026-12-11 · 状态：已实现，等待本地 review

视觉规格来源：UI 参考手册的“Ledger 浅色版”页
（https://claude.ai/artifact/Rcyo7xG3CMkFV7ydcUxqq7#ld），下文简称“手册”。
颜色、字体、组件形状以手册为准，本文只写怎么落到代码里。

## 1. 为什么做

手册给浅色模式准备了两套设计：Pixel（暖色、像素字）和 Ledger（冷白底、单一紫色强调、
Manrope 字体）。Pixel 已经合并，2026-12-11 决定把 Ledger 也做成**单独的浅色皮肤**，
和 Pixel、Graphite 并列，默认 Jam 主题不动。

## 2. 目标和非目标

**目标**

- Settings › Appearance › Skin 多一个 Ledger，浅色模式下整个应用按手册显示：
  侧栏、顶栏、Playground（工具面板、Chat / Trace / Raw、面板头、空状态、输入框、Trace）、
  Evaluate、Swarms、Connect、Settings、弹窗和菜单。
- 模拟 host 的聊天内容保持 host 的样子，和 Pixel 的处理一样。

**非目标**

- 不做 Ledger 深色版：选了 Ledger 又选深色时，用 Default 深色，卡片上写明。
- 不改布局和 DOM 结构，不改 Default、Pixel 的样子。

## 3. 做法

和 Pixel、Graphite 同一套机制（见 `pixel-theme-design.md` 第 4、5 节），没有新机制：

| 文件                                         | 内容                                                              |
| -------------------------------------------- | ----------------------------------------------------------------- |
| `design-system/src/themes/ledger.css`        | token，只在 `:root[data-theme-preset="ledger"]:not(.dark)` 下生效 |
| `design-system/src/themes/ledger-shapes.css` | 形状和状态，一个 `@scope`，按 `data-slot` 等已有标记              |
| `design-system/src/themes/host-areas.css`    | 宿主区规则加上 Ledger 的选择器，三个皮肤共用                      |
| `client/src/types/preferences/theme.ts`      | 加 `ledger` 选项                                                  |
| `SkinPicker.tsx` / `ThemePreview.tsx`        | 卡片说明、预览色                                                  |
| `client/src/main.tsx`、`package.json`        | 加载 `@fontsource/manrope`（400/500/600/700）                     |

组件里没有 `preset === "ledger"` 判断，也没有加新标记。三个皮肤的 `@scope` 互相在
对方的 Settings 预览卡片处停下。

**宿主区**：浅色宿主区沿用 Pixel 的重置，显示 Default 浅色；深色宿主区显示 Default 深色。
宿主区里的 MCPJam 界面（`data-mcpjam-chrome`）在浅色宿主区里用 Ledger，在深色宿主区里不用。

## 4. Token

| 角色                                 | 值                                              | 手册出处                |
| ------------------------------------ | ----------------------------------------------- | ----------------------- |
| `--sidebar`                          | `#f6f6f9`                                       | 侧栏                    |
| `--background`                       | `#fcfcfe`                                       | 主区                    |
| `--card` / `--popover`               | `#ffffff`                                       | 面板、输入框、菜单      |
| `--muted`                            | `#f7f7fa`                                       | 面板头、表头            |
| `--accent` / `--sidebar-accent`      | `#efe9fd`                                       | 计数 tab、侧栏激活      |
| `--sidebar-accent-foreground`        | `#5b17d0`                                       | 侧栏激活文字            |
| `--chrome-hover`                     | `#ececf2`                                       | 侧栏悬停                |
| `--border` / `--divider`             | `#e5e5eb`                                       | 分隔线                  |
| `--input`                            | `#dcdce4`                                       | 输入框、选择器描边      |
| `--foreground`                       | `#0f0f12`                                       | 标题、正文              |
| `--muted-foreground`                 | `#686a73`                                       | 小标题、说明            |
| `--primary` / `--primary-foreground` | `#7624f5` / `#ffffff`                           | 紫底白字主按钮（6.3:1） |
| `--ring`                             | `#7624f5`                                       | 聚焦                    |
| `--radius`                           | `8px`                                           | 按钮、输入框、导航项    |
| 字体                                 | Manrope，等宽 JetBrains Mono                    | 全页                    |
| Trace 条                             | 用户 `#d9cdfc`、agent `#7624f5`、tool `#0f0f12` | Trace                   |

正文、小字和状态文字在所有底色上都不低于 4.5:1，`ledger-theme.test.ts` 会检查。

## 5. 和手册不同的地方（_我的决定_）

- **`--accent-foreground` 用黑字 `#0f0f12`，不用紫色**：Settings 等页面拿
  `text-accent-foreground` 当正文颜色，设成紫色会让整页文字变紫。要紫字的地方
  （tab 悬停、计数 tab、选中的 client chip、New 徽章）在 `ledger-shapes.css` 里直接写
  `#5b17d0`。Pixel、Graphite 的 `--accent-foreground` 也是正文色。
- **侧栏激活行**：`nav-main` 给激活行加了 `bg-background!` 和 `text-foreground!`，
  所以在这一行上改写 `--background` 和 `--foreground`，不去和 `!important` 硬拼。
- **悬停底块和紫线不滑动**：手册里浅紫底块跟着鼠标滑、紫线切换时滑过去，要加一个
  跟随元素，算改 DOM。现在是在各个 tab 上淡入淡出。
- **Swarms 结果卡右上角的两个圆**原来是主色，在 Ledger 里会是两块紫色压在文字上，
  改成 `--accent` 浅紫。
- **面板头的绿色连接点**没做：现在的面板头没有这个状态，要加得改组件。
- **client 图标上叠的小圆圈**没去掉：属于组件结构。
- **键盘焦点**：按钮、tab、导航项用 2px 紫色环，偏移 2px；输入框聚焦是紫色描边加
  3px 14% 紫光圈，按手册。

顺带修了一个 Graphite 也有的问题：Chat / Trace / Raw 的选中线原本用 `-11px` 外边距
对齐页头底线，只对 `py-2.5` 的页头准；Playground 页头是 `py-1.5`，线落在底线下 4px，
对比三栏里还被下面的内容盖住。现在把包它的那层底部内边距清零、外边距改成 `-1px`，
不管外层内边距多少都落在底线上。

## 6. 怎么验证

- `design-system` 的 `ledger-theme.test.ts`：只在浅色生效、各处 token 一致、
  其他皮肤在 Ledger 卡片处停下、手册色值、对比度、宿主区和 Pixel 一致、tab 线对齐、
  侧栏激活行文字。
- client 的 `skin-picker.test.tsx`。
- 截图：Connect、Playground（工具、聊天、Trace、对比三栏）、Evaluate、Swarms、Settings，
  Ledger 浅色和 Default 浅色并排看；Default 浅色、Default 深色、Pixel 和改动前逐像素比对。
