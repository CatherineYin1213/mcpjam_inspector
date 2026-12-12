# Graphite 皮肤：设计文档

2026-12-11 · 状态：已实现，等待本地 review

视觉规格来源：UI 参考手册的“Dark mode”页
（https://claude.ai/artifact/Rcyo7xG3CMkFV7ydcUxqq7#dt），下文简称“手册”。
手册的色值取自一个暗色开发者控制台的截图像素；产品里不用那家的名字，皮肤叫 Graphite。
颜色、字体、组件形状以手册为准，本文只写怎么落到代码里。

## 1. 为什么做

Pixel 只有浅色，选深色时看到的是 Default 深色。手册另有一页 Dark mode，
2026-12-11 决定把它做成**单独的深色皮肤**，不并进 Pixel：手册建议它作为新的暗色 preset，
默认 Jam 主题不动；它和 Pixel 是两套设计语言（等宽小标题、下划线 tab、白色主按钮，
没有像素字和硬投影）。

## 2. 目标和非目标

**目标**

- Settings › Appearance › Skin 多一个 Graphite，深色模式下整个应用按手册显示：
  侧栏、顶栏、Playground（工具面板、Chat / Trace / Raw、面板头、空状态、输入框、Trace）、
  Evaluate、Swarms、Connect、Settings、弹窗和菜单。
- 模拟 host 的聊天内容保持 host 的样子，和 Pixel 的处理一样。

**非目标**

- 不做 Graphite 浅色版：选了 Graphite 又选浅色时，用 Default 浅色，卡片上写明。
- 不改布局和 DOM 结构，不改 Default 和 Pixel 的样子。

## 3. 做法

沿用 Pixel 的机制（见 `pixel-theme-design.md` 第 4、5 节），没有新机制：

| 文件                                           | 内容                                                          |
| ---------------------------------------------- | ------------------------------------------------------------- |
| `design-system/src/themes/graphite.css`        | token，只在 `:root[data-theme-preset="graphite"].dark` 下生效 |
| `design-system/src/themes/graphite-shapes.css` | 形状和状态，一个 `@scope`，按 `data-slot` 等已有标记          |
| `design-system/src/themes/host-areas.css`      | 宿主区的三段规则，从 `pixel.css` 挪出来，两个皮肤共用         |
| `client/src/types/preferences/theme.ts`        | 加 `graphite` 选项                                            |
| `SkinPicker.tsx` / `ThemePreview.tsx`          | 卡片说明、预览色                                              |

组件里没有 `preset === "graphite"` 判断。新加的标记只有一个：工具面板顶上
Tools / Events / Sessions 按钮的 `data-slot="rail-tab"`。

**深色元素要拿回 Graphite**（_我的决定_）：`.dark` 会在元素上重新声明全部 Default 深色
token。Playground 的 Trace 区包了一层 `.dark`，不处理就会露出 Default 深色。所以
Graphite 的 token 也写在根下所有非宿主区的 `.dark` 元素上。Settings 里 Dark 卡片要显示
Default 深色，给它加了 `theme-preview-dark` 排除。

**宿主区**：深色宿主区自带 `.dark`，显示 Default 深色；浅色宿主区（在 Playground 里把聊天
切成浅色）沿用 Pixel 的重置，显示 Default 浅色。宿主区里的 MCPJam 界面
（`data-mcpjam-chrome`）在深色宿主区里用 Graphite，在浅色宿主区里不用。

## 4. Token

| 角色                                 | 值                                              | 手册出处              |
| ------------------------------------ | ----------------------------------------------- | --------------------- |
| `--sidebar`                          | `#000000`                                       | 侧栏                  |
| `--background`                       | `#070707`                                       | 主区、页头            |
| `--card`                             | `#0c0c0c`                                       | 面板主体、输入框      |
| `--muted` / `--secondary`            | `#151515`                                       | 表头、面板头          |
| `--chrome-control`                   | `#121212`                                       | 搜索框、工作区选择器  |
| `--chrome-hover`                     | `#1c1c1c`                                       | 侧栏悬停              |
| `--accent`                           | `#222222`                                       | 选中 client、计数 tab |
| `--sidebar-accent`                   | `#2a2a2a`                                       | 侧栏激活              |
| `--border` / `--divider`             | `#1f1f1f`                                       | 所有分隔线            |
| `--input`                            | `#262626`                                       | 输入框描边            |
| `--foreground`                       | `#f9f9f9`                                       | 标题、值              |
| `--muted-foreground`                 | `#8e8e8e`                                       | 表头、说明、占位符    |
| `--sidebar-foreground`               | `#9c9c9c`                                       | 导航文字              |
| `--primary` / `--primary-foreground` | `#f9f9f9` / `#070707`                           | 白底黑字主按钮        |
| `--ring`                             | `#3a3a3a`                                       | 聚焦描边              |
| `--radius`                           | `6px`                                           | 按钮、输入框、导航项  |
| Trace 条                             | 用户 `#e5e5e5`、agent `#3d3d3d`、tool `#d97757` | Trace                 |

正文和小字在所有底色上都不低于 4.5:1，`graphite-theme.test.ts` 会检查。

## 5. 和手册不同的地方（_我的决定_）

- **键盘焦点**：手册只画了输入框聚焦（描边变 `#3a3a3a`，外加 3px 白色 7% 光圈），
  照做了。按钮、tab、导航项的键盘焦点用 2px 白色环、偏移 2px，按手册“质感细节”页的结论。
- **Chat / Trace / Raw 的白线**不滑动，直接出现在选中项下：滑动要加一个元素，算改 DOM。
- **Swarms 结果卡右上角的两个圆**原来是主色，在 Graphite 里会是两块白，改成 `#2a2a2a`。
- **正文链接**：主色是白色，`text-primary` 的链接加下划线，免得和正文分不开。
- **面板头的绿色连接点**没做：现在的面板头没有这个状态，要加得改组件。

## 6. 怎么验证

- `design-system` 的 `graphite-theme.test.ts`：只在深色生效、各处 token 一致、
  手册色值、对比度、浅色宿主区重置和 Pixel 一致。
- client 的 `skin-picker.test.tsx`、`PlaygroundLeftRail.test.tsx`。
- 截图：Connect、Playground（空、Trace、对比三栏、聊天切浅色）、Evaluate、Swarms、
  Settings，Graphite 深色和 Default 深色并排看。
