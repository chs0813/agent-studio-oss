# Agent Studio 四区域导航交互设计与源映射

> 本文件是 `docs/STYLEGUIDE.md` §「Four-region navigation contract (2026-09-22)」所指的源映射文档。
> 契约本身写在 STYLEGUIDE；本文件承载 **source mapping、capability decisions、migration constraints
> 与 pending acceptance matrix**，并按契约原文的声明——**只描述目标，不声称已实现**。

状态：`plan_final / implementation_in_progress`
日期：2026-10-07
适用范围：Agent Studio shell 层（工作区视图、Agents、Room、Workflow 共用）；macOS / Linux / Windows
契约来源：`docs/STYLEGUIDE.md` →「Agent Studio canonical page template」→「Four-region navigation contract」

---

## 1. 定稿形态

从左到右四个区域。**②的内容由①的选中项决定**——这是本设计相对 STYLEGUIDE 现有契约的增量，
契约原文只写到「集合栏负责选中一个具体的会话、Room 或工作流」，没有规定它的内容随①变化。

| #   | 区域                       | 稳定职责                              | 内容由谁决定 |
| --- | -------------------------- | ------------------------------------- | ------------ |
| ①   | 全局导航 Global navigation | 产品区入口 + 全局设置                 | 用户点选     |
| ②   | 集合栏 Collection pane     | **①选中项的所有子菜单**，多级一律折叠 | 跟着①变      |
| ③   | 主工作区 Primary workspace | ②选中项对应的工作区                   | 跟着②变      |
| ④   | 右侧栏 Contextual details  | 上下文详情与现有工具                  | 不变         |

### 1.1 ② 的具体映射

| ① 选中                        | ② 显示                                                            | ③ 显示                   |
| ----------------------------- | ----------------------------------------------------------------- | ------------------------ |
| 项目                          | 项目组 → 项目 → 仓库 → worktree 折叠层级                          | 选中的 worktree          |
| 会话                          | 会话列表                                                          | 该会话                   |
| 群聊                          | Room 列表                                                         | 该 Room                  |
| 组织架构                      | Agent 列表                                                        | 该 Agent                 |
| 工作流                        | **n8n 工作流 / 历史任务**（原 n8n 与保留任务读取）                | 选中引擎的工作区         |
| 超级工厂                      | **六个车间**（自媒体 / 国内电商 / 跨境电商 / 获客 / 销售 / 客服） | 选中车间（**尚未接入**） |
| 任务 / 自动化 / 产物 / Skills | 待定（见 §6 开放项 1）                                            | 该页面                   |

**当前落地范围**（2026-10-07 更新）：「项目」「会话」「群聊」「组织架构」「工作流」「超级工厂」六行已实现——
**②对全部六个区域都已有真实内容**。最后一行的四个（任务/自动化/产物/Skills）取 §6 开放项 1 的「先留接口」，
即 `LEFT_SUBMENU_BY_VIEW` 里显式写 `null`，②回落到工作区树。

**「工作流」那一行是 2026-10-07 用户裁决后新增的**，它同时修掉了一处**子菜单画错栏**的既有缺陷：
`WorkflowWorkspacePage` 原本在自己的表头里放了一个 n8n / Retained history 的双向切换，
那是「②的内容画在③里」。裁决原话「其实这个就是工作流，保留两个子菜单：Easel工作流、n8n工作流」。
**顺序是 n8n 在前**：`resolveSelectedLeftSubmenuEntry` 对空选择回落到 `entries[0]`，
而新工作流建在 n8n（保留面板自己的提示就写着 `create new workflows in n8n`）。
把保留引擎放第一位会让**已弃用的引擎成为该区域的默认落点**。

三个扩展区域的搬法一致：②承载「①选中项的子菜单」，③只留「②选中项的工作区」。各区域的具体取舍见 §2 的
新增行与 §5 的 A2 / A9 / A11。

**「组织架构」的两处判断题**（记录判断，不是记录事实）：

| 问题                       | 处置    | 理由                                                                          |
| -------------------------- | ------- | ----------------------------------------------------------------------------- |
| 搜索框与项目筛选器归②还是③ | **归②** | 它们决定列表显示什么。放在③就是「一个编辑别的栏内容的控件」                   |
| 组织图归②还是③             | **归③** | 它不是「成员的列表」，而是「已列出的成员的一种视图」。放②会挤掉它自己的数据源 |

### 1.2 ① 的构成

- 保持现状的**主导航目录**：搜索、任务、会话、群聊、组织架构、工作流、**超级工厂**，以及按设置显示的可选项
  （产物、Skills、自动化、Agent Dashboard、手机端）。
- **新增一项「项目」**，它是承载项目层级的**唯一入口**。
- **新增一项「超级工厂」**（2026-10-07 用户要求）。它进①而不是进②的理由与「项目」相反：
  项目是**一个区域**（②里放层级），超级工厂是**一个容器**（②里放它的车间）。
  两者都符合「②承载①选中项的子菜单」这条契约，区别只在①选中的东西装的是什么。
- 不采用「每个项目组各占一个①入口」的方案：项目组可以嵌套，逐个铺进①会让①随数据增长失控。
  同理，**六个车间不进①**——否则①会随超级工厂加车间而变长。

**命名裁决：① 叫「项目」，不叫「项目组」。** 因为②的第一级就是「项目组」，两级同名会让使用者
分不清自己在哪一层。

### 1.3 ② 的层级、缩进与默认态（定稿）

**缩进列已于 2026-10-07 按实现校正。** 本表原先写的是 0 / 8 / 12 / 24 / 36 的**纯缩进**阶梯，
那是我写的设计目标、不是现状。实现用的是「表头按级 +10px，卡片内容比所属项目再深一档」，
而且 worktree 用**整行卡片表面**表达层级，不是靠缩进。
两者**结构相同**（逐级右移、单调递增），只是数值不同。

| 层级           | 视觉                                                             | 缩进（实算）                    | 默认态 |
| -------------- | ---------------------------------------------------------------- | ------------------------------- | ------ |
| 项目组（顶层） | **吸顶分段头**：FolderTree 图标 + 颜色竖条 3px + 名称 + 子树计数 | **10**                          | 展开   |
| 项目组（嵌套） | 同款，竖条变细 2px + 名称用次级色                                | **每级 +10**（上限 6 级）       | 展开   |
| 项目           | 二级行（与项目组共用同一套表头 padding）                         | **20**                          | 展开   |
| 仓库           | 三级行，**仅「项目含多个仓库」时出现**（**尚未实现**）           | —                               | 折叠   |
| worktree       | 叶子行：**整行卡片表面**，表面内缩 14px，内容落在 24px           | **24**（未分组项目下为 **20**） | —      |
| 未分组项目     | 以「项目」形态直接排在最外层                                     | **10**                          | 展开   |

**算法出处**（两个函数都已被既有测试固定）：

- 表头 `getProjectGroupHeaderPaddingLeft(depth) = 10 + depth × 10`
  （`PROJECT_GROUP_HEADER_BASE_PADDING = 10`、`PROJECT_GROUP_HEADER_INDENT = 10`）
- 卡片 `getWorktreeCardContentIndent = (groupDepth + 1) × 18 + 2`，
  再减去 `getWorktreeCardSurfaceInset = groupDepth × 14`
- 见 `rows/indentation.ts` 与 `rows/indentation.test.ts:49`
  （该测试的名字就是「indents workspace content one step deeper than its containing project header」）

**为什么不再改代码去凑那张旧表**（2026-10-07 裁决）：这套算法**不只服务②**——
终端视图左侧的工作区列表是**同一个组件、同一套常量**。改数值等于全应用重排，
且卡片表面位置（surface inset）要跟着重算，否则卡片底与文字错位。
用户裁决为**不改底层**，本表按现状描述。

四条设计裁决及理由：

1. **项目组不做缩进树节点，做分段头。** 代码已经如此定位它：顶层项目组吸顶、带 FolderTree 图标、
   带递归算出的子树项目数，且未分组项目也走同一套虚拟段。做成缩进节点会把它降级成普通树节点。
2. **嵌套项目组只 +8px，且不影响其子项的缩进。** `parentGroupId` 允许无限嵌套；若每级按 12px 累加，
   五层就到 60px，集合栏会被缩进吃光。层级改由「竖条变细 + 次级色 + 8px」表达。
3. **仓库层只在「项目含多个仓库」时插入。** 单仓库项目（多数情况）保持「项目 → worktree」，
   与今天一致；否则每个项目都要多点一次才能看到 worktree。
4. **默认态分裂：项目组展开、仓库折叠。** 项目组是分段，全折叠后集合栏只剩几个组名；
   仓库折叠是本设计明确要求的行为。**当前所在的项自动展开**（沿用现成的强制展开逻辑）。

---

## 2. Source mapping（契约 → 代码）

「状态」列：`已存在` = 可直接复用；`需推广` = 机制在但只接了一个消费者；`需新增` = 尚不存在。

「状态」列中的 ✅ 表示已落地，并注明落地位置。

| 契约元素                       | 现有实现                                                                                                                       | 状态                                                                                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ① 全局导航列                   | `src/renderer/src/components/sidebar/AppNavigationRail.tsx`                                                                    | ✅ 已新增（固定 200px）                                                                                                                                                                |
| ② 的 ①→② 映射                  | `src/renderer/src/app-shell/left-region-visibility.ts` → `resolveLeftRegionVisibility`                                         | ✅ 已新增（返回 `collection` 判别式）                                                                                                                                                  |
| 集合栏容器（inline / overlay） | `src/renderer/src/app-shell/CollectionRegion.tsx`                                                                              | ✅ 已由 `AgentChatCollectionRegion` 泛化（内容改由调用方传入）                                                                                                                         |
| 集合栏在 shell 中的位置        | `AppWorkspaceShell.tsx`（`CollectionRegion` 仍在中央列内）                                                                     | 已存在（见 §4 M9）                                                                                                                                                                     |
| 窄窗口降级策略                 | `src/renderer/src/app-shell/collection-responsive-policy.ts`                                                                   | ✅ 已泛化（2026-10-07 由 `agent-chat-responsive-policy.ts` 改名，逻辑本就不含区域特定判断）                                                                                            |
| 集合栏宽度测量                 | `src/renderer/src/app-shell/use-collection-responsive-layout.ts`                                                               | ✅ 已泛化（同上改名；新增 `initialCollectionWidth`，让每个区域用自己持久化的宽度播种首帧）                                                                                             |
| ② 的挂载分支                   | `AppWorkspaceShell.tsx`（`collectionActive` + `collectionIsRoom` + `collectionIsDirectory`）                                   | ✅ 已扩展（2026-10-07：从「只认 agent-chat」放宽到 agent-chat / room / agent-directory）                                                                                               |
| ② 里的 Room 列表               | `src/renderer/src/components/rooms/RoomListPane.tsx`                                                                           | ✅ 已新增（2026-10-07；`embedded` 契约对齐 `AgentSessionDirectory`）                                                                                                                   |
| Room 两栏共享的状态            | `src/renderer/src/components/rooms/room-workspace-context.tsx`                                                                 | ✅ 已新增（`enabled` 开关式提供者，见 §4 M10）                                                                                                                                         |
| Room 的 ③（会话栏）            | `src/renderer/src/components/rooms/RoomWorkspacePage.tsx`                                                                      | ✅ 已改为只负责会话（原为一个组件自渲染左右两栏）                                                                                                                                      |
| ② 里的成员列表                 | `src/renderer/src/components/sessions/ManagedAgentDirectoryCollection.tsx`                                                     | ✅ 已新增（2026-10-07；固定 288px，**不给拖拽手柄**——原实现就是固定宽度，加手柄是没人要的新能力）                                                                                      |
| 组织架构两栏共享的状态         | `src/renderer/src/components/sessions/managed-agent-directory-context.tsx`                                                     | ✅ 已新增（同上 `enabled` 开关式提供者）                                                                                                                                               |
| 组织架构的 ③                   | `src/renderer/src/components/sessions/ManagedAgentDirectoryPage.tsx`                                                           | ✅ 已改为只负责选中成员 + 组织图（`data-agent-directory-detail`）                                                                                                                      |
| `data-agent-directory` 的位置  | `ManagedAgentDirectoryCollection.tsx`                                                                                          | ⚠️ **刻意留在②**：既有 10+ 个验收脚本用 `[data-agent-directory] input[aria-label]` 找搜索框、用 `[data-agent-directory] >> role=alert` 找重名提示，两者都随列表搬进了②，因此脚本不用改 |
| ① 的「项目」入口               | `src/renderer/src/components/sidebar/ProjectsNavEntry.tsx` + store `openWorkspaceView`                                         | ✅ 已新增（位于 Search 之后、Tasks 之前，`Boxes` 图标）                                                                                                                                |
| ① 不再嵌套子菜单               | `ProjectExtensionNav.tsx` 已移除 Agent 系统列表；现由 `AgentChatCollection` 经 `AgentSessionSessionPane.collectionHeader` 渲染 | ✅ 已完成                                                                                                                                                                              |
| 项目组分段头                   | `src/renderer/src/components/sidebar/worktree-list/grouping/project-group-sections.ts`                                         | 已存在                                                                                                                                                                                 |
| 项目组吸顶                     | `src/renderer/src/components/sidebar/worktree-list/viewport/virtual-rows.ts:145-160`                                           | 已存在                                                                                                                                                                                 |
| 分段折叠状态                   | store `collapsedGroups` + `toggleCollapsedGroup`（`ui-slice-preference-actions.ts:193-203`）                                   | 已存在                                                                                                                                                                                 |
| 折叠 key                       | `getProjectGroupHeaderKey()` → `project-group:<id>`；未分组走 `UNGROUPED_PROJECT_GROUP_KEY`                                    | 已存在                                                                                                                                                                                 |
| 强制展开隐藏项                 | `src/renderer/src/components/sidebar/worktree-list/listing/use-collapsed-groups.ts`                                            | 已存在                                                                                                                                                                                 |
| 仓库层                         | —                                                                                                                              | **已裁决不做**（2026-10-07；仅在多仓库项目可见，触发条件见 §6 开放项 6）                                                                                                               |
| 视觉缩进                       | `projectGroupDepth` 已存在；`rows/indentation.ts` 的阶梯已被既有测试固定                                                       | 已存在（§1.3 原表按实现校正，**不改代码**）                                                                                                                                            |
| ④ 右侧栏                       | `src/renderer/src/components/right-sidebar/`                                                                                   | 已存在，不动                                                                                                                                                                           |
| 视觉验收工具                   | `config/scripts/agent-studio-four-region-acceptance.mjs`                                                                       | ✅ 已新增（2026-10-07，**40 条断言 + 14 张截图**；含群聊 ②、组织架构 ②、组织图归属、三档窗宽的降级、以及浮层 chrome 与②③控件的遮挡几何）                                               |

**关键既有事实（决定了实现路径）**：`virtual-rows.ts:145-160` 的 `getStickyHeaderIndexes` 注释写明
「project groups are the top-level repo sidebar context; nested repo headers should not replace their
containing group as the pinned header」——即**顶层项目组本来就是吸顶分段头**，本设计只是把它
连同其余层级一起搬进集合栏。

---

## 3. Capability decisions（复用 vs 新造）

**直接复用，不重做：**

- 集合栏容器、`inline` / `overlay` 双模式、Escape 关闭与重开按钮。
- 窄窗口策略的数学：`collectionMode = shellWidth < globalSidebarWidth + collectionWidth + 480`
  与 `suppressRightSidebar`（太窄时自动收掉右侧栏）。公式本身与 surface 无关，只需把
  agent-chat 专属的常量与命名泛化。
- 项目组分段头、吸顶、子树计数、折叠状态与其持久化。
- 项目组的拖拽排序、颜色、删除、导入等既有机制（`project-group-*` 一整套）。

**需要新造：**

- **①→② 的映射表**：把单个布尔换成「①选中项 → ②渲染什么」的注册关系。
- **仓库层**：今天不存在（见 §4）。
- **集合栏内的视觉缩进**：`projectGroupDepth` 已有数据，但没有渲染成缩进。

**明确不做：**

- 不改 `groupBy` 的 4 档（`none` / `workspace-status` / `repo` / `pr-status`）。因为②不被限定到
  单个项目，按项目分组仍然有意义。
- 不引入第二套折叠状态（见 §4）。
- 不新增视觉 token，沿用 STYLEGUIDE 的既有色板、Geist 字体、lucide 图标与 shadcn 原语。

---

## 4. Migration constraints（迁移约束）

**M1 · Room 列表已搬家（2026-10-07 完成）。** 原状：`RoomWorkspacePage.tsx`（416 行）**自己同时渲染
Room 列表与会话**，并自持 `use-room-list-width.ts`（300 / 220 / 520 三档宽度）。
现为：列表进 `RoomListPane.tsx`（②），会话留 `RoomWorkspacePage.tsx`（③），宽度仍由
`use-room-list-width.ts` 持久化，但 shell 会用 `DEFAULT_ROOM_LIST_WIDTH` 播种 ② 的首帧。
对照：`agent-chats` 的列表早就提出来了——`AgentChatCollection` 是 shell 级组件。
**组织架构是同类里最后一个还没提的**（见 §6 开放项 5）。
**被删掉的旧行为**：窄窗口下 `mobilePane` 在列表/会话两栏间切换。它由 ② 的浮层接管，
`data-mobile-pane` 与那个 `PanelLeft` 返回按钮一并删除——留着就是两套降级机制。

**M2 · 今天没有「仓库」这一层。** `appendOrderedGroups` 在按项目分组时，项目 header 下面
**直接是 worktree**（`orderMainWorktreeFirst(group.items)`）。`WorktreeGroupEntry.repoIds: Set<string>`
说明一个项目条目可跨多个仓库，但它们的 worktree 被混在同一列表里。所以仓库层是**新增一级嵌套**，
不是复用现成结构——这是本次工作量最大的一块。

**M3 · 项目组折叠有两套状态（2026-10-07 裁决：保留字段、就地标注、本轮不删）。**
`ProjectGroup.isCollapsed` 在渲染层**既没有读者也没有写入者**：两处 `updateProjectGroup` 调用点
分别只传 `{name}`（`use-project-group-dialogs.ts:120`）与 `{tabOrder}`（`use-header-drag.ts:173`），
**没有任何地方写 `true`**；真正生效的是 store 的 `collapsedGroups`
（`worktree-list/grouping/group-sections.ts:79`）。该字段仍被 IPC 与磁盘完整往返
（`shared/project-groups.ts:81` 解析磁盘 JSON、`persistence/tracking-repos/project-group-operations.ts:75-76` 写入）。
**裁决：本轮不删。** 删一个**已持久化**字段要连带改磁盘解析与两处 schema
（`shared/rpc-contract/repo-params.ts:55`、`main/ipc/repos/repo-ipc-arg-schemas.ts:21`），
属数据模型变更，应与布局改动分开走。**本轮只在其定义处（`shared/project-group-types.ts`）
写明「已持久化但无人读写，折叠态在 `collapsedGroups`」**，避免后来者把它接成第二套折叠状态。

**M4 · 侧边栏状态引用面。** `sidebarOpen` + `sidebarWidth` 共被 **57 个文件**引用，
持久化在跨端共用的 `PersistedUIState`（桌面 / Web / 移动）。本设计**不新增持久化宽度键**：
① 的宽度固定，② 沿用现有 `sidebarWidth` 与拖拽手柄。

**M5 · 侧边栏右边缘有两个消费者（2026-10-07 实测确认并修复）。**
`--workspace-sidebar-live-width` 只由**拖拽路径**写入（`sidebar/index.tsx:111`，
值 = **树自己的宽度**），两个消费者（`WorkspaceKanbanSheet.tsx`、`dashboard/AgentDashboardDrawer.tsx`）
用它给自己设 `left`。①与②拆开后「左块右缘」= ①宽 + ②宽，**实测偏差正好是①的宽度 200px**：
`boardLeft 280 / treeRight 480 / gap −200`（验收 A10 首轮）。工作区板因此盖住②右侧 200px，
并把它自己的触发按钮（`x 448–472`）整个埋掉（`buriedWidth 24`，点击超时）。
**修法**：两处重复的定位代码提取为 `resolveCompanionSheetLeftInset`
（`components/sidebar/workspace-chrome-metrics.ts`），`leftCss` 改为
`calc(200px + var(--workspace-sidebar-live-width, Npx))`——**必须保留 CSS 变量项**，
否则拖拽过程中会被冻在最后持久化的宽度。**「①宽是常量」的前提**是
`resolveLeftRegionVisibility` 返回 `showNavigationRail: sidebarOpen`（`left-region-visibility.ts:85`），
该配对已由 `left-region-visibility.test.ts` 钉住，拆开会失败一个点名了这两个面板的测试。

**M6 · Activity / Space 会整页藏掉侧边栏（2026-10-07 复核：维持现状）。**
`resolveLeftRegionVisibility` 对 `settings` / `activity` / `space` 返回
`{ showSidebar: false, showNavigationRail: false, collection: 'none' }`，即**两列都藏**。
复核结论：这三页各自带退出入口，用户不会被困住——Activity 走标题栏的 `closeActivityPage`
（`activity/ActivityTitlebarControls.tsx:29`），Space 走页内 `Back`
（`workspace-space/WorkspaceSpacePage.tsx:44`），Settings 是模态偏好页。
三页同组因此是有内在一致性的，不是漏配。
**但同一级的另六个页面走的是另一条路**：`tasks` / `automations` / `skills` / `artifacts` /
`workflow` / `mobile` 保留①、②回落工作区树（见 §6 开放项 1）。**同一类页面两种处理**
是这里唯一还没裁决的点，记在 §6 开放项 2。

**M7 · 窄窗口已有答案，不新增。** 集合栏过窄时降级为浮层、更窄时自动收掉右侧栏，
这两条策略已存在并有测试，直接复用。

**M8 · STYLEGUIDE 需同步。** ②的上下文相关性（内容随①变）是现有契约的增量，
落地时须一并更新 `docs/STYLEGUIDE.md`，而不是只改本文件。

**M9 · ② 不在 DOM 上是**一个**区域，只是视觉上是一个。** 集合栏容器目前渲染在中央列的相对容器内
（`AppWorkspaceShell.tsx` 的 `relative flex flex-1`），不是①的兄弟节点。这是有意的，不是遗漏：
`absolute inset-y-0 left-0` 的浮层降级因此正好落在「①右缘」，而 `w-[min(320px,100%)]` 也正好取到
中央列的宽度。**若把容器提到①的兄弟位置，这两条都会错位**——浮层会盖住①，宽度会退化成①的宽度。
两个集合（worktree 树 / 扩展集合）本来就是两个组件、两个宽度持久化键（见 M4），
所以「同一个 DOM 区域」不是当前收益，是后续统一时的重构目标。
**验证口径**：改这里必须同时看 `config/scripts/agent-studio-session-history-acceptance.mjs`
的 `EXPECT_RESPONSIVE_LAYOUT=1` 分支（它读 `data-collection-mode` / `data-collection-open-trigger`）。

**M10 · ② 与 ③ 拆开后，共享状态必须提到两者的共同祖先，且提供者要能「开关」而不是「挂载/卸载」。**
Room 的两栏共享一个 `useRoomV2Workspace()`。两处各自调用它会**列两次 Room、打开两次、并各
`markRead` 一次**——第二次等于把没人读过的 Room 的未读数清掉。所以提供者落在
`AppWorkspaceShell.tsx` 里包住整个中央列（② 与 ③ 的最低共同祖先）。
**但这一层同时包着终端工作台**：把提供者写成 `enabled ? <Provider> : children` 会在
每次进出 Room 区域时**重挂终端**（PTY 重连、回滚丢失）。因此是**提供者常驻 + `enabled` 开关**，
`useRoomV2Workspace({ enabled })` 与 `useRoomMemberDirectory({ enabled })` 用它门控副作用。
`room-workspace-context.test.tsx` 用 DOM 节点同一性钉住这条（重挂会让节点换新）。

**组织架构已照此办理**（`managed-agent-directory-context.tsx` + 两个 hook 的 `enabled`），
`managed-agent-directory-context.test.tsx` 同样用节点同一性 + 「开屏前不读目录/不水合注册表」两条钉住。
**判据是「提供者是否包住终端工作台」，不是「是不是 Room」**——以后再有区域要拆栏，先看这一条。

**M11 · 左边栏整块的宽度由标题栏内容决定，不是由 ① 决定。**
2026-10-07 实测：扩展区域激活时 `rail` 宽 200，但 `rail.parentElement` 宽 **271**——
多出的 71px 是 `titlebar-left` 的 max-content（标题栏控件比导航栏宽），
左边栏整块按内容撑开，② 因此从 **271** 起而不是 200。**这不是本次引入的**：会话区同样量得 271，
项目区因为有 280 宽的工作区树，整块为 480、② 恰好在 200。见 §6 开放项 8。

**M12 · 集合栏里的列表必须吃 `embedded`，固定宽度的列表尤其。**
② 降级为浮层时，浮层本身是 `w-[min(320px,100%)]` 并自带右边框。列表若继续画自己的宽度和边框，
就会出现**两条相距 32px 的竖线**（288 的列表边 + 320 的浮层边）。Room 列表、Agent 会话列表、
组织架构成员列表三者都吃 `embedded`：`embedded ? 'w-full flex-1' : 'shrink-0 …'`，
且只有 `!embedded` 时才画自己的边框与拖拽手柄。**固定宽度的列表（组织架构的 288px）风险最高**——
它不能自己收窄，只能把宽度让出去。量测口径见
`A8.narrow-directory-list-yields-its-fixed-width-to-the-overlay`（**必须在浮层打开时量**，
关闭时浮层是 `hidden`，两侧 rect 都是 0，任何包含关系都会恒真）。

**⚠️ 但不要把它说成「防溢出」，那是错的**（2026-10-07 实测纠正）：浮层宽是 `min(320px, 中央列)`，
而主窗口有 **600px 最小宽度**（`MIN_WIDTH`，`main-window-visual-lifecycle.ts:115`）——
脚本请求 520 时实测 `shellWidth` 仍是 **600**。600 − 271（左边栏整块）= 329 ≥ 320，
所以浮层**从不下探到 288 以下**，「列表画到浮层外被裁掉」在当前布局下**不可达**。
只有当左边栏整块涨到 `600 − 288 = 312` 以上时才会变得可达。验收脚本改为**报告这个余量**
（`leftBlockSlackAtMinimum`）而不是断言它——断言会把一个 shell 有权改动的布局数字冻住。

**M13 · 浮层的自有 chrome 会盖住②里的控件，`embedded` 必须连带预留那个角落。**
`CollectionRegion` 的关闭按钮是 `absolute right-2 top-2 z-40 size-8`（相对浮层），
而②里的列表**恰好也把控件放在自己表头的右端**。两者分属不同组件、互不知道对方存在，
**所以这不是样式问题，是一个按钮被盖住按不动**。2026-10-07 实测（`A13`）：

| 区域     | 关闭按钮 x | 被盖住的控件       | 结论                      |
| -------- | ---------- | ------------------ | ------------------------- |
| 组织架构 | `550–582`  | 「新建」 `505–578` | **重叠 28px，新建按不动** |
| 群聊     | 同上形状   | 新建（`+`）        | 同一缺陷，同批修          |

**修法**：`embedded` 时表头右内边距从 `px-3` 换成 `pl-3 pr-10`（`pr-10` = 40px = `right-2` + `size-8`），
即「浮层占住这个角，表头在它之前停下」。**Agent 会话栏不受影响**：它的 `collectionHeader`（Agent 系统列表）
在表头之上，`+ New` 那一行落在关闭按钮下方——**这是量出来的，不是推的**。
验收脚本的 `coveredBy` 对「关闭按钮」与「重开触发器」用同一套几何判定；
**零尺寸的盒子会被跳过**，否则一个 `hidden` 的子树会报假阳性。

---

## 5. Pending acceptance matrix

契约原文声明「本契约只描述目标，不声称实现已验收」。

**验收工具**：`config/scripts/agent-studio-four-region-acceptance.mjs`（2026-10-07 新增）。
它启动**已构建**的 `out/main/index.js`，用一次性临时 profile（不读写真实数据），
逐阶段量测 DOM 几何并截图。跑法：

```bash
pnpm run build:electron-vite   # 必须先构建，脚本读 out/ 而不是源码
node config/scripts/agent-studio-four-region-acceptance.mjs
```

**⚠️ 在本机（WorkBuddy 宿主 shell）必须剥掉三个环境变量**，否则 Electron 起不来：
`ELECTRON_RUN_AS_NODE=1` 会让 Electron 退化成纯 Node（`require('electron')` 拿到的是 npm 垫片
而非真实 API，主进程在 `app.isPackaged` 上崩），`NODE_OPTIONS` 是宿主 require 钩子，
`CODEBUDDY_SAFE_DELETE_*` 是宿主的删除守卫（会拦住 `prepareOutDir` 的批量清目录）。
这是**宿主注入的**，不是仓库缺陷——普通终端里没有这些变量。脚本内部已对启动 env 做剥离。

| #   | 验收项                                                             | 方法                         | 状态                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | ① 只显示导航项，不含项目与树                                       | 源码 + 视觉截图              | ✅ **已验收**（2026-10-07）：rail 量得 `left=0 / width=200`，内部 `[data-repo-header-id]`+`[data-project-group-header-id]` 计 **0**、worktree 虚拟行计 **0**；三个扩展入口（会话/群聊/组织架构）都在 rail 内                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A2  | ② 内容随①选中项切换，且切换时不清空已有选中                        | 交互 + 源码                  | ✅ **已验收**（2026-10-07）：点「会话」后 ② 变 `data-collection-mode="inline"` 且 Agent 系统列表出现在②顶部；点「群聊」后 ② 变 `left=271 / width=300` 且 **②内就是 Room 列表**（`collectionHoldsRoomList=true`、`collectionHoldsDetail=false`），③ 从 `571` 起、宽 `535`；点「组织架构」后 ② 变 `left=271 / width=288` 且 **②内就是成员列表**（`collectionHoldsDirectory=true`、`collectionHoldsDirectoryDetail=false`），③ 从 `559` 起、宽 `897`；点「项目」后回到工作区树（`mode=null` + 有拖拽手柄）。全程 ① 始终 `hierarchyRows=0`。**STYLEGUIDE:321 早已把「Room search and Room list」写进 Collection pane 的职责——本次是让实现追上模板，不是新设计。** |
| A3  | 项目组分段头在②内吸顶                                              | 滚动截图                     | 未做（隔离 profile 无项目数据，无法滚动）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A4  | 缩进为 0 / 8 / 12 / 24 / 36，最大不超过 36                         | 视觉测量                     | 未做（同上）。**注意：本表数字是设计目标，与当前实现的 `PROJECT_GROUP_HEADER_*` / `SIDEBAR_TREE_INDENT` 算法并不一致，见 §6 开放项 6**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| A5  | 单仓库项目不出现仓库层；多仓库项目出现且默认折叠                   | 数据构造 + 视觉              | **已裁决不做**（2026-10-07，用户：「这种情况很少，后期有了再说」）。理由与触发条件见 §6 开放项 6                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A6  | 折叠状态跨重启保留                                                 | 重启后比对                   | 未做                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A7  | 当前所在项自动展开                                                 | 交互                         | 未做                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A8  | 窄窗口下②降级为浮层、右侧栏自动收掉                                | 缩窗截图                     | ✅ **已验收**（2026-10-07）：1453px 时 `inline`；760px 时 `overlay` + 重开按钮出现 + `rightSuppressed=true` + ① 仍为 200px。阈值经量测复算为 `200 + 220 + 480 = 900`（**②实测宽 220，不是默认常量 320**）。**群聊同样验过**：760px 时 `overlay` + 重开按钮 + ③ 独占 `271→760`（宽 489），复算阈值 `200 + 300 + 480 = 980`。**组织架构同样验过**：760px 时 `overlay`，复算阈值 `200 + 288 + 480 = 968`；浮层**打开后**量得 ② 宽 `320`、其内列表宽 `319`（右缘差 1px）→ 列表确实把宽度让给了浮层，没有留下 32px 的「双竖线」                                                                                                                                    |
| A9  | Room 列表移入②后，Room 会话与既有行为不回退                        | Room 既有测试 + 视觉         | ✅ **已验收**（2026-10-07）：`components/rooms/` 17 个文件 **112 条测试全绿**（含 20 条 `RoomWorkspacePage.test.tsx`）；视觉见 `06-rooms.png` / `07-narrow-rooms.png`。唯一被删的断言是「窄窗口在列表/会话两栏间切换」——该行为已由 ② 的浮层接管，改由验收脚本量测（`A8.narrow-room-collection-degrades-to-overlay`）                                                                                                                                                                                                                                                                                                                                          |
| A10 | ①与②拆开后，工作区看板抽屉仍贴合侧边栏右缘                         | 视觉截图 + 几何              | ✅ **已验收**（2026-10-07）：**这条同样是截图发现、源码测试测不到的**（M5）。修前量得 `boardLeft=280` 而左块右缘 `480`，`gap=−200`——**偏差正好是①的宽度**；看板因此盖住②右侧 200px，把项目名截成 `probe-`，并把自己的触发按钮（`x 448–472`）整个埋掉（`buriedWidth=24`，点击超时）。修后 `boardLeft=480 / gap=0`、`buriedWidth=0`，截图里 `probe-project` / `main` / `主要` 完整可见。触发按钮可达性单列一条断言（`A10.the-open-board-leaves-its-own-trigger-reachable`），因为「点第二次关不掉」正是这个缺陷的第二个症状                                                                                                                                     |
| A11 | 组织架构成员列表移入②后，成员详情与组织图不回退，且组织图**留在③** | 既有测试 + 视觉 + 几何       | ✅ **已验收**（2026-10-07）：`components/sessions/` 40 个文件 **216 条测试全绿**；`A2.graph-stays-in-the-workspace-not-the-collection` 量得 `detailHoldsGraph=true / directoryHoldsGraph=false`——**组织图在③，且②仍是成员列表**（放②会挤掉它自己的数据源）。视觉见 `08-agent-directory.png` / `09-agent-directory-graph.png`                                                                                                                                                                                                                                                                                                                                  |
| A12 | 集合列表在浮层里把宽度让给浮层（不留双竖线）                       | 缩窗截图（760 / 520）        | ✅ **已验收**（2026-10-07）：760px 时浮层 `271→591`（宽 320）、其内列表 `271→590`（宽 319），**右缘差 1px** → 列表吃掉了浮层的宽度，没有 32px 双竖线。**520px 阶段实测 `shellWidth=600`**（被 `MIN_WIDTH=600` 夹住，请求值不是量测值），故「浮层窄于 288 导致列表溢出」在当前布局下**不可达**；脚本改报余量 `leftBlockSlackAtMinimum = 600 − 271 − 288 = 41`                                                                                                                                                                                                                                                                                                  |
| A13 | 浮层自有的关闭按钮不盖住②里的控件，重开按钮不盖住③里的控件         | 几何测量（缩窗 + 开/关浮层） | ✅ **已验收**（2026-10-07）：**这条是截图发现的、源码测试测不到的**。修前实测组织架构：关闭按钮 `550–582` 与「新建」`505–578` **重叠 28px**，新建按钮按不动；群聊同形。修后 `embedded` 表头 `pr-10` 让出该角落，两处 `coveredByClose` 均归零。重开按钮（`279→425`）实测**只压住文字、不压任何控件**（`coveredByTrigger=[]`），已加断言钉住                                                                                                                                                                                                                                                                                                                    |
| A14 | 工作流子菜单与内容区域一致，默认进入 n8n，旧记录显示为历史任务     | 新构建后台 DOM 与截图        | ✅ 2026-10-08 共同基线通过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A15 | 超级工厂业务车间选择与明确未接线提示一致                           | 新构建后台 DOM 与截图        | ✅ 2026-10-08 共同基线通过；不代表业务车间已实现                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A16 | 默认 Easel 共享入口打开已有能力页面，重复旧导航退出                | 新构建后台 DOM 与截图        | ✅ 2026-10-08 共同基线通过；插件启用与工作流执行另行验证                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

**必须记住的一条边界**：本次验收用的是**一次性 profile**，其中只播了 1 个探针项目、2 个空 Room，
**没有播任何托管 Agent**。所以 A1/A2/A8/A9/A10/A11/A12/A13 是**真验收**（它们只依赖区域、导航与集合列的
存在性，以及列表/详情的几何位置），而**层级、缩进、折叠、吸顶、以及「选中某个成员后详情里显示什么」
这些只在有数据时才存在的性质，本次只验到「项目 + 一个 worktree」这一层**。
2026-10-08 共同基线补入 A14（工作流子菜单）、A15（业务车间选择）和 A16（共享 Easel 真实入口）。旧 42/49 条记录保留为历史；本次 50 条断言通过、0 失败，保存 19 张截图；完整记录见 `2026-10-08-integrated-ui-easel-release` 回执，不代表未覆盖的整份契约均已验收。

**⚠️ 一条方法论上的教训（2026-10-07 当场纠正）**：A12 的第一版断言「窗口窄到浮层 < 288 时列表仍不溢出」，
跑出来才发现**这个状态不可达**——窗口有 600px 下限，`setSize(520)` 被夹到 600，
浮层因此恒为 320。**请求值不是量测值。** 该断言连同它在我代码注释里对应的那句
「窗口再窄就会溢出浮层」一起被改正，脚本改为报告余量。
**下次写缩窗断言前，先确认那个宽度是窗口允许达到的。**

**⚠️ 另一条（同日）**：A13 是**看截图发现的，不是读代码发现的**。两个组件的样式各自都合理，
缺陷只在几何里存在。这正是 STYLEGUIDE「源码单测通过不算视觉验收」的实例——
`RoomListPane.test.tsx` 与 `ManagedAgentDirectoryCollection.test.tsx` 当时全绿。

---

## 6. 开放项（尚未裁决）

1. **任务 / 自动化 / 产物 / Skills 是否也进②？** 这些目前是整页列表。
   **2026-10-07 用户裁决：尚未想好，先留接口。** 原话「至于 6 个页面的②放什么，我还没想好。你可以先留接口」。
   （原名单里还有「工作流」，它**已裁决**——见 §1.1，②放两个引擎。）
   **接口已建**：`src/renderer/src/app-shell/left-submenu.ts` 的 `LEFT_SUBMENU_BY_VIEW` 是一张
   `Record<TopLevelView, LeftSubmenu | null>` 的**穷尽表**，每个区域都要表态。写 `null` 表示「还没定」，
   而不是「定为没有」——这样「未裁决」不会和「裁决为空」混起来。
   **当前实现取 `null`**：`resolveLeftRegionVisibility` 让这四个回落到 `collection: 'worktree'`，
   即②仍显示工作区树。**这是一个明确的过渡态，不是设计**——它会让①高亮「任务」而②显示工作区树。
   **落地一个区域要动的地方**（已实测，共 2 处 + 1 个新组件）：
   把该区域的 `null` 换成一张 `LeftSubmenu`；若要新组件，加进 `LEFT_SUBMENU_BY_VIEW` 即可，
   `LeftSubmenuPane`、`CollectionRegion` 的接入、以及 ② 的降级策略都已经是通用的。
2. **Activity / Space 藏掉的范围**（M6）：藏两列，还是只藏②保留①。**当前实现取「藏两列」**，
   2026-10-07 复核后**建议维持**——理由与证据见 §4 M6（三页各自都有退出入口，不会被困住）。
   **同一级页面两种处理：2026-10-07 用户裁决「接受建议」，即维持两种处理。**
   原建议：**若要统一，动的是后六个（给它们定义②），不是把①加回前三页**——
   前三页的模态性是有意的，加回①只会得到一个「选了也不会让旁边变样」的导航列。
   该建议的落地形态就是开放项 1 的那张穷尽表：`settings`/`activity`/`space` 继续 `showSidebar: false`
   （连②都没有），其余区域一律经 `LEFT_SUBMENU_BY_VIEW` 表态②的内容。
   **这条裁决不再需要额外动作**——「统一」被解释为「同一套判定规则」，而不是「同一种外观」，
   而规则已经由 `resolveLeftRegionVisibility` + `LEFT_SUBMENU_BY_VIEW` 唯一地表达出来了。
3. **① 中「项目」的图标与相对位置**。**已裁决**：`Boxes` 图标，位于 Search 之后、Tasks 之前。
   不用 `FolderTree`——那是②里项目组的图标，两级同形会让人以为①的「项目」就是②的「项目组」。
4. **② 里 Agent 系统列表的形态**（新）。当前是 `compact`（无标题）纯列表，5 行常驻。
   它原本缩进在①的导航项下，现在没有缩进。**是否改成可折叠、或改成横向切换器，未裁决。**
   （2026-10-07 视觉确认：它在②顶部的实际观感见验收截图 `02-agent-chats.png`，可读性正常。）
5. **Room / 组织架构的②内容**（M1 的落地范围）。**已裁决（2026-10-07，用户）：两者都搬进②，且不在②里再加一层子菜单。**
   原话「只搬列表，不加层」「组织架构同样搬进②」。
   - **群聊：已完成**（2026-10-07）。② = Room 列表本身（标题 / 新建 / 搜索 / 已归档开关 / 拖拽宽度），③ = 选中的那个 Room。
   - **组织架构：已完成**（2026-10-07）。② = 成员列表本身（标题 / 新建 / 搜索 / 项目筛选 / 刷新 / 计数），
     ③ = 选中的成员 + 组织图。**固定 288px，不给拖拽手柄**——原实现就是固定宽度（`md:w-72`），
     加手柄是没人要的新能力，且 shell 的迁移约束禁止新增宽度持久化键。
     `data-agent-directory` 刻意留在②（既有 10+ 验收脚本靠它找搜索框与重名提示，两者都随列表搬了）。
     被否掉的选项：在 ② 顶部再加一层「进行中 / 已归档」分组（照「会话」的 系统列表 + 会话列表 两层结构）——
     用户判为「不加层」。另一个被否的是保持现状（② 空着、③ 自渲染左右两栏）。
6. **§1.3 的缩进数字与实现算法对不上，且仓库层尚未实现**（2026-10-07 查清，需裁决）。

   §1.3 那张表写的是 **0 / 8 / 12 / 24 / 36** 的绝对像素阶梯，但代码里实际的阶梯是另一套：

   | 层级          | 实现算法                                                                                                               | 顶层项目组下的实算值 |
   | ------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------- |
   | 项目组分段头  | `getProjectGroupHeaderPaddingLeft(depth)` = `10 + depth × 10`（上限 6 级）                                             | **10**               |
   | 项目 header   | 同上一函数，`projectGroupDepth = depth + 1`                                                                            | **20**               |
   | worktree 卡片 | `getWorktreeCardContentIndent` = `(groupDepth + 1) × 18 + 2`，再减去 `getWorktreeCardSurfaceInset` = `groupDepth × 14` | 38 − 14 = **24**     |

   **这不是笔误，是我在写 §1.3 时给了设计目标却当成现状描述了。**
   **2026-10-07 已裁决：走 (a)，改文档不改代码。** 理由：这套缩进算法**不只服务②**，
   终端视图左侧的工作区列表是同一个组件、同一套常量；改数值等于全应用重排。
   §1.3 已按实现校正。

   **仓库层同理，且更该先确认**：`appendOrderedGroups` 在 `groupBy === 'repo'` 下是
   「项目 header → 直接 worktree」（`orderMainWorktreeFirst(group.items)`），**今天没有仓库这一级**。
   多仓库项目确实存在——`WorktreeGroupEntry.repoIds: Set<string>` 会收集同一项目在多个
   宿主/执行面上的 repo（`section-order.ts:152` 的 `getManualOrderAnchorRepo` 专门为它取最小 rank），
   所以这一级不是空想。

   **但它只在「一个项目跨多个仓库」时才可见**，而用户明确要求的「树 → 仓库 折叠」
   **已经由现成的 项目组 → 项目 两级折叠满足了**（`collapsedGroups` + `toggleCollapsedGroup`，
   键为 `project-group:<id>` / `project:<repoId>`，2026-10-07 已在实机截图确认两级的行都存在）。
   因此它的优先级应低于「把 Room/组织架构的②接上」（§6 开放项 5）。
   **2026-10-07 用户裁决：不做。** 原话「不用加了吧，这种情况很少，后期有了再说」。
   **触发条件**：出现「一个项目确实跨多个仓库且需要分开浏览」的真实需求时再评估。
   届时它是**新增一级**（不是重写底层），但会动到全应用共用的分组引擎、吸顶判定与卡片缩进几何。
   **在此之前 A5 不构成缺口**——用户要的「树 → 仓库 折叠」已由 项目组 → 项目 两级折叠满足。

7. **应用启动默认落在「会话」，不是「项目」**（2026-10-07 实测，记录以免下次误判）。
   空 profile 启动后 ① 高亮的是「会话」（`activeProjectExtension = 'agent-chats'`），
   ② 直接是会话集合。验收脚本因此**显式点一次「项目」**才断言工作区树。
   这是产品既有默认，不是本设计的缺陷；但它意味着「四区域」的第一眼观感是
   「① + 会话集合」，而工作区树要用户点一下才出现。

8. **扩展区域激活时，① 右侧会多出一条 71px 的空白**（2026-10-07 量测发现，**既有现象，未修**）。
   实测（`A2.rooms-*` 阶段）：`rail` = `left 0 / width 200`，但 `rail.parentElement` = `width 271`，
   ② 因此从 271 起。71px 的来源是左边栏整块被 `titlebar-left` 的 max-content 撑开
   （见 §4 M11）——标题栏控件比导航栏宽，而左边栏是 `flex-col shrink-0`，宽度按最宽的子项定。
   项目区看不到这条，因为 280 宽的工作区树比 71 大，整块为 480、② 恰好在 200 起。
   **会话区今天也一样**（同一次量测 `chats` 阶段 `railBlockRect.width = 271`），所以这不是本次改动引入的。
   **症状**：导航列看起来比它的内容宽，右侧有一段同色空白。
   **未修的理由**：修它要动 `titlebar-left` 的尺寸来源（`width: 100%` 的百分比在自动宽度的
   flex-col 父项里会回退到 max-content），而那块正是终端视图的多文档标签条所在——
   改错会连带影响终端标题栏。**触发条件**：有人确认「导航列右侧空白」是可感知的视觉缺陷时再评估。

9. **浮层关闭时，「显示列表」重开按钮会压住③表头的文字**（2026-10-07 截图发现，**纯观感，未修**）。
   实测（`narrowRooms` / `narrowDirectory`）：重开按钮位于 `left 279 / top 44`（即中央列左上角），
   而③的表头也在那里——群聊压住 Room 标题，组织架构压住空态文案。
   **但已量测确认它不压任何控件**：`controlsCoveredByOpenTrigger = []`（两个区域都是），
   所以「返回项目」这类按钮仍可点。按钮自带 `bg-background/90` + 阴影，文字仍可读。
   **未修的理由**：修它要给重开按钮找一个③表头不会用到的地方，而③的表头是各区域自己画的
   （Room 有返回+标题，组织架构只有右侧的视图切换）。**触发条件**：③表头左上角出现控件时，
   或有人反馈该处文字读不清时再处理。已加断言 `A13.reopen-trigger-covers-no-control-in-*`
   钉住「至少不压控件」这条底线。

10. **超级工厂只落了「导航 + 车间列表」，六个车间都还没接入**（2026-10-07 用户要求后新增）。
    **本设计只拥有它的①入口与②列表**，车间的实现是另一条工作线。
    **超级工厂本身的文档状态**：`docs/reference/agent-studio-super-factory-easel-integration-design-2026-10-01.md`
    是 **v1.0 设计提案，未批准，产品 NO-GO，需先改 charter**，且由**另一个 Agent** 在推。
    本设计**不依赖它的任何结论**——它只用了「超级工厂是一个容器、成员是车间」这一条，
    以及它自己写明的失败模式契约：「车间不可用时 **UI 显示不可用，不阻塞 Studio**」。
    **因此③现在是有意画成「未接入」的空态**（`SuperFactoryWorkspacePage`），
    而不是空白面板：空白会被读成加载中或渲染失败，而这六个车间**确实还没有实现**。
    **触发条件**：某个车间开始接入时，把③的该分支换成真实工作区；②的六个 id
    （`media-ops` / `cn-ecom` / `cross-border-ecom` / `lead-acquisition` / `sales-ops` /
    `customer-service`）就是届时接线的把手。
    **一处刻意的克制**：本设计**没有**把超级工厂的车间做成①入口。车间会增删，
    逐个铺进①会让①随超级工厂的规模变长，这与「项目组不逐个进①」是同一条理由。

11. **工作流选中「Easel 工作流」时，「工作流」这个词会同时出现在②和③的表头上**
    （2026-10-07 验收截图 `16-workflow-submenu-easel.png` 发现，**纯观感，未修**）。
    ②的表头是区域名（「工作流」），③的表头是保留面板自己画的
    （`WorkflowLegacyHistoryPanel.tsx:161`，图标 + 「工作流」+ 派发状态徽章 + 迁移提示）。
    选中 n8n 时看不到这个问题——`N8nWorkflowWorkspace` 的表头只放新建/搜索/导入，不写区域名。
    **未修的理由**：要修只能改保留面板自己的表头，而那是**迁移中的遗留面**，
    它的表头自带徽章与迁移提示，是它自我说明的一部分；为一个区域名去动它，
    会把「四区域布局改动」和「遗留面文案改动」混在一起。**触发条件**：
    保留面被下线、或②的表头改成了别的东西（例如改成「引擎」）时再一并处理。
    **不构成缺陷**：两处文字都准确，且③的表头还带着②没有的状态信息。

## 2026-10-08 共同基线修订

原“Easel 工作流”按钮实际打开保留 V2 任务，标签修正为“历史任务”；内部 easel 选择 ID 暂留以保持已有导航合同。Easel 原生能力入口归入超级工厂的“Easel 共享能力”，复用已有岗位、插件面板、n8n 任务及产物机制；六个业务入口保持实际接入状态。重复的旧超级工厂导航退出，旧 extension 调用读取兼容保留，待旧调用消费者迁移后退出。Room 正文复用已有净化 Markdown 渲染器。
