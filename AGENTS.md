# Agent Studio / Orca

- 任何功能设计或实现前先查 `docs/agent-studio/studio-capability-ownership-registry.md`，已有负责方只做接线；新增能力先登记负责方与理由。新设计文档开头列出涉及的总表行；归属变化同步修改总表和设计，避免重复实现或复制权威存储。
- 实现功能前先核对当前 Orca 底座是否已有对应能力；已有且符合 Studio 方向时，在其基础上接线与扩展，复用执行和状态契约。
- 与 Studio 方向冲突的 Orca 功能可替换；替换须完成必要的数据迁移、消费者切换和旧实现退出，避免同一职责长期保留两套实现。
- 功能替换与系统减重须同步清理 Studio 自建及继承 Orca 的旧实现、注册入口、依赖和失效配置；不因代码来源或历史投入保留重复职责。删除以实际消费者迁移及行为验收为依据，共享执行能力按调用关系拆分，不能按目录整批误删。每批列明删除项、必要保留项及理由；临时兼容层须有退出条件，历史数据和运行中任务须有迁移或读取安排。
- 共享编排层变更须与正在使用它的项目 Agent 同步接口、数据与切换顺序；先完成消费者迁移，再退出旧写入口。按模块评估代码复杂度与实际运行负担，不以删行数代替减重验收。
- UI 遵循 `docs/STYLEGUIDE.md`，复用 `src/renderer/src/assets/main.css` tokens 与 shadcn 组件。
- 本机 UI 验证必须后台运行（`ORCA_BACKGROUND_LAUNCH=1`），不得显示窗口或抢焦点；用 Electron 技能和 Playwright CDP 截图。焦点/可见窗口测试在隔离显示或 CI，修改启动策略后先重建。
- 保留 max-lines 规则；新模块用具体领域名，不顺带改无关命名。除 `as const` 外避免类型断言，必要例外须行级 `SAFETY:` 说明。
- 修改运行、状态或生命周期须兼容 folder workspace、worktree、SSH；执行宿主拥有执行状态，失联不是进程退出，状态使用 `live / unverifiable / exited`。Agent 状态统一来自 hook server，终端判断依据真实 transcript。
- 发布代码兼容 macOS/Linux/Windows 和支持的 Git provider；快捷键、标签和路径按平台处理。Git 核心流程以 2.25 为兼容基线；新 Git 能力使用宿主隔离的 GitCapabilityCache 与兼容回退。远端客户端可独立升级，不能假设版本同步。
- 禁止 ref × tree 的无边界历史扫描；源代码查当前 checkout，历史查询限定 ref、路径和输出。
- 跨架构打包先 `pnpm install:release`；修改对应能力时先读下列已有专项契约，不必全量阅读。

验证：`pnpm tc`、`pnpm test [path]`、`pnpm run check:code-quality:changed`；格式化 `pnpm format`。

按修改范围查阅 `docs/reference/`：

- Windows：`windows-setup-shell.md`、`windows-cmd-shim-resolution.md`、`windows-process-enumeration.md`、`windows-daemon-host-relocation.md`、`windows-edr-posture.md`；子进程用 `src/shared/child-process/`，进程表用 `src/main/windows/windows-process-table.ts`。
- WSL：`wsl-command-execution.md`；使用 `buildWslExecArgs`（`--exec`）与 `buildWslCapturedLoginShellCommand`，避免变量展开和输出协议变形。
- Linux/打包：`linux-glibc-compatibility.md`、`pnpm-install-policy.md`。
- 执行/状态：`ssh-execution-boundary.md`、`agent-status-store.md`、`agent-pty-transcript-capture.md`；Antigravity readiness 先读 `antigravity-readiness-evidence.md`。
- 远端协议/Git：`remote-wire-compatibility.md`、`git-compatibility.md`。
- 验收来源读取：[workflow-review-source-rpc.md](docs/reference/workflow-review-source-rpc.md)；复用当前进程 owner 与原运行认证。

## 测试 Agent 复用

- 可以创建专用测试 Agent，后续测试必须优先复用其稳定身份和配置，不因重跑或切换测试项目反复新建 Agent。
- 只有验证创建流程本身，或既有测试 Agent 确实无法覆盖必要场景时，才新增所需测试 Agent；普通功能测试不得为方便而新增。
- 复用 Agent 不要求串用会话历史；需要时可为同一测试 Agent 新建会话或使用隔离测试数据，不改动真实用户 Agent。
