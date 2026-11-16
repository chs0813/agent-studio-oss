# Studio 底座与协作系统：源码级比较

2026-09-27。研究报告，不是已批准实施方案，不替代唯一动态台账。

## 研究范围与证据等级

这轮不是继续罗列 README 功能，而是对四个仓库获取独立浅克隆，追踪关键生产者、传输/存储、消费者、回执、重启分支，并阅读相应测试和当前问题报告。未安装这些产品、未执行其集成测试、未调用模型，因而不是运行认证或全面安全审计。

| 项目        | 固定源码提交                               | 本轮深入范围                                                                   |
| ----------- | ------------------------------------------ | ------------------------------------------------------------------------------ |
| Buzz        | `b0d6fb8ad27f6f255a5044e49ed0a59e11542914` | 工作流执行/终结、动作出口、身份/远端 Agent 文档、审计、部署与信息流边界        |
| Cumora      | `43075f164f4145e96de4ffba3f5727d4d48ed744` | BYOA 引擎/daemon、唤醒与选举、回复事务、工作认领、隔离策略、协作 benchmark     |
| Ekko        | `ec123cc9a35e60c15656ead5a0844ffca0e594d3` | 群聊队列/交接/重启、外部 Agent relay、工作区 grant、工作流恢复、对应测试       |
| OpenBot     | `756d0d1c6a1d34ed8c84f15737e06a50ea0d1d1f` | provider driver、频道任务工具、文件投递、启动对账、浏览器/工作区隔离、重启测试 |
| Hermes 官方 | `b4410b4baddbc83732241c655ff39ac72ffba865` | 官方 Bot Mode/Screen 文档、Bot Desktop 控制租约源码及测试目录                  |

四仓库临时研究副本位于 `/tmp/studio-architecture-research.PHVdbj/`。没有修改正式项目的执行代码或配置，也没有运行仓库安装脚本。文中“已实现”仅指所列源码存在；测试文件存在不代表本轮测试通过。

## 必须修正前面初筛的三个地方

1. **Buzz 不只是签名日志库。** 它有桌面、群协作、Agent CLI/ACP、远端执行、YAML 工作流和 Git 能力，必须作为协作平台候选评估。
2. **Cumora 的八月评估已过时。** 当前引擎包含更多提供方，并有默认 fail-closed 的执行边界；不能继续沿用“只有四系统、默认无沙箱”的旧判断。其老文档中“不换底座”也不约束此次用户重新选型。
3. **OpenBot 的独立环境需要分层看。** 已有部分工作区/进程约束，但浏览器主路径共享持久 Session。Hermes 官方 Bot Screen 在独立桌面和浏览器身份上更贴近用户需求，但也不是跨 Bot 安全沙箱。

## 1. Buzz：团队协作平台候选，不是只取审计

### 实际结构与主链路

Tauri/React 桌面或 CLI → Nostr/REST relay → Postgres/Redis 与签名事件 → Agent ACP/MCP 执行桥 → 回复/产物事件。工作流有独立 Rust crate；relay 通过 ActionSink 为其提供真实消息动作出口，而非只有模型生成的“执行说明”。远端 Agent 文档还包含容器/Kubernetes 路径。

可复用价值：人/Agent 同一身份与事件协议、频道/线程/DM/画布、事件关联检索、Agent 执行桥、远端资源和审计。它比 Orca 更接近“团队协作总部”的产品形态。

### 关键事实与不足

- `crates/buzz-workflow/src/schema.rs:95` 的动作包括消息、DM、频道主题、反应、webhook、审批与延迟；不是现成的通用 Agent DAG/产物验收引擎。
- `executor.rs:738` 的 RequestApproval 留有创建审批记录/事件的 TODO。更重要的是 `lib.rs:229` 的消费者确实将该路径终结为 `approval_not_supported`，不是仅凭注释猜测未完成。
- `action_sink.rs` 和 `crates/buzz-relay/src/workflow_sink.rs` 接通部分真实外部效果，不能因审批缺失而说整个工作流都是占位。
- `lib.rs:481` 使用持久 scheduled-fire claim 防止定时任务跨重启重复触发；同时存在内存预过滤。不能因看见内存 Map 就断言无持久防重。
- `buzz-audit` 是按 community 的哈希链审计。签名/哈希链仍不能保证 Agent 未通过不受控 shell/网络做额外动作。
- 信息流设计文档明确不承担任意文件、shell、MCP 和网络的完整拦截；这是实际威胁边界，不能直接当作业务动作安全网关。

部署代价：相较当前本地 Studio，引入 Rust/Tauri、relay、Postgres/Redis、密钥身份和协议迁移。Apache-2.0 使代码复用门槛较低，但不是“换壳即可”。

上游当前线索：[7918](https://github.com/block/buzz/issues/7918) 报告 v0.5.25 Claude Agent 身份和 readiness 异常。本轮没有复现；应转为候选测试用例，不直接认定固定提交仍有漏洞。

**判断：升格为平台替换候选；尚不能作为低风险最快路径，因为审批与持久业务闭环仍需补齐。**

证据：[工作流终结](https://github.com/block/buzz/blob/b0d6fb8ad27f6f255a5044e49ed0a59e11542914/crates/buzz-workflow/src/lib.rs)、[执行器](https://github.com/block/buzz/blob/b0d6fb8ad27f6f255a5044e49ed0a59e11542914/crates/buzz-workflow/src/executor.rs)、[信息流边界](https://github.com/block/buzz/blob/b0d6fb8ad27f6f255a5044e49ed0a59e11542914/docs/practical-information-flow-for-buzz-agents.md)。

## 2. Cumora：最值得验证的“协作核心替换”候选

### 实际结构与主链路

消息/任务 API → 持久会话消息与顺序号 → 路由/候选选举 → daemon SSE 唤醒 → 原生 EngineAdapter → 固定 MCP 命令桥 → 回复前检查 → 事务写入并通知。

这不是在界面里模拟几个角色。它确实让外部 CLI Agent 成为协作成员。`engine.ts` 当前声明 Claude、Codex、Grok、Cursor、OpenCode、pi、Gemini、Qwen、Antigravity、ZCode 等路径，但声明存在不表示各版本实际都通过本轮认证。

### 关键事实与不足

- `computer/daemon.ts:142` 有 2.5 秒 wake debounce；运行中的增量通过 steer/pending rerun 等能力处理，避免消息风暴对应进程风暴。
- `routing-claims.ts` 有持久选举、开始期限、候选递进及并发 sweep 条件更新。该记录不是所有业务操作的互斥锁，文件注释明确区分。
- `agents/cli.ts:2275` 在一笔 Postgres 事务中分配消息 sequence、复查逐字重复并插入，防止检查后竞态；seen/HELD 保证 Agent 不轻易基于过时视图回复。
- **不能把所有 claim 当安全门。** `agents/cli.ts:165` 的重型工作防重复认领依赖 Redis，失败会 fail open，最多接受重复工作；付款、发布、不可逆动作不能照搬这个语义。
- 当前 `computer/engine.ts` 默认采用经过验证的执行边界；没有验证边界的运行时和任意额外参数需显式 unsandboxed opt-in。Claude 配置包含读范围、工具和 MCP 助手保护，较八月版本有实质变化。仍需真实越权测试，不能从配置生成器推导绝对安全。
- 有真实 LLM 协作 benchmark：chain、counting、werewolf、kanban；证明项目认真处理协调行为，但这些场景不能证明研究报告正确、评审独立或商业交付合格。本轮没有运行这些付费 benchmark。

部署代价：服务端 Postgres/Redis，桌面/PWA 和 BYOA daemon；不是当前 Studio 内嵌一个组件那么简单。MIT 便于复用。其会话/参与者权威、既有 CLI 历史、Gateway 和 Evolve 边界需要迁移设计。

上游线索：[302](https://github.com/yetone/cumora/issues/302) 报告 v0.18.6 多 Agent 广播时的沙箱启动失败分类与重连集中唤醒问题。可作为容量、退避、故障归因的候选用例，不据此否定整体方案。

**判断：如果第一目标是减少人工转发、让既有 Agent 团队自主协作，它比单纯换桌面 UI 更值得做同场对照。是否比继续修 Studio 更快，必须比较身份接入、独立评审、恢复和退役旧核心的实际工作量。**

证据：[引擎边界](https://github.com/yetone/cumora/blob/43075f164f4145e96de4ffba3f5727d4d48ed744/server/src/agents/computer/engine.ts)、[回复/认领](https://github.com/yetone/cumora/blob/43075f164f4145e96de4ffba3f5727d4d48ed744/server/src/agents/cli.ts)、[选举租约](https://github.com/yetone/cumora/blob/43075f164f4145e96de4ffba3f5727d4d48ed744/server/src/agents/routing-claims.ts)、[协作 benchmark](https://github.com/yetone/cumora/blob/43075f164f4145e96de4ffba3f5727d4d48ed744/benchmarks/README.md)。

## 3. Ekko：界面与能力面最贴近，但不能跳过恢复及许可成本

### 实际结构与主链路

Vue/Pinia → Koa/Socket.IO 服务 → SQLite 会话/运行存储 → coding-agent 或 Ekko/Hermes runtime bridge → 流事件/消息/产物。Electron 负责封装与运行时引导。已区分 WebUI 状态目录与原生 Hermes profile。

Room：消息/mention → 分 Agent 队列 → executor → 交接 attempt/inbox/outbox → 目标回执。远端 relay 有连接器认证、协议版本、撤权与文件工作区 grant。工作流有节点会话、边求值、循环 epoch 和审批状态。

### 关键事实与不足

- `group-chat/agent-clients.ts:2800` 是真实按 Agent 串行排队、暂停及交接状态路径；`handoff-depth.ts` 约束交接深度，不是仅靠提示词提醒。
- `sockets/group-chat.ts:760` 启动时把普通 queued/running work 标失败；持久交接另有 inbox/outbox 对账、部分重新准入和未知结果人工处理。需区分两条链路，不能笼统叫“支持/不支持恢复”。
- `workflow/manager.ts:1127` 的 recoverActiveRuns 明确表示无法安全恢复，把活动运行和节点标 failed；图编辑、循环、审批存在，不等于宕机后持续执行。
- `remote-workspace-auth.ts` 生成 run/room/agent 绑定的随机 token，保存其摘要、过期时间和资源范围。它是工作区授权，不是整个外部执行环境的沙箱。
- `group-chat-handoff-route.test.ts:182` 经过真实队列准入，但 executor 被 mock；可验证路由和状态，不能当真实 CLI 交付验收。
- 工作流测试包含审批和循环失败路径，值得参考；本轮未运行。

部署代价：Vue 与当前 React 工作台不同，原生桥/数据/工作流状态都要迁移。BSL 非商业附加授权是正式商业工厂采用前的硬决策点，不是技术缺陷；可谈授权，但不能默认已有许可。

上游线索：[3185](https://github.com/EKKOLearnAI/ekko-studio/issues/3185) 报告 v0.7.24 刷新恢复会话后 isStreaming 卡住；不推断当前固定源码必然仍受影响，但应验证刷新/断连后的状态收敛。

**判断：适合高价值吸收 UI、群协作交接、工作流建模；若获合适授权且迁移实测显著更少，也可整体替换。当前没有证据证明换成它便能解决我们的恢复缺口。**

证据：[分层](https://github.com/EKKOLearnAI/ekko-studio/blob/ec123cc9a35e60c15656ead5a0844ffca0e594d3/ARCHITECTURE.md)、[群聊恢复](https://github.com/EKKOLearnAI/ekko-studio/blob/ec123cc9a35e60c15656ead5a0844ffca0e594d3/packages/server/src/modules/studio/sockets/group-chat.ts)、[工作流恢复](https://github.com/EKKOLearnAI/ekko-studio/blob/ec123cc9a35e60c15656ead5a0844ffca0e594d3/packages/server/src/modules/studio/services/workflow/manager.ts)、[许可证](https://github.com/EKKOLearnAI/ekko-studio/blob/ec123cc9a35e60c15656ead5a0844ffca0e594d3/LICENSE)。

## 4. OpenBot：Agent 工作台和委派/资源控制值得重点吸收

### 实际结构与主链路

桌面/客户端 → channel service / agent service → 持久 mailbox 与 queue → provider drivers → 原生 CLI → 会话快照/交付状态。启动恢复在 provider 就绪后读取原生历史再对账，而不是把未完成请求直接重发。

### 关键事实与不足

- `channel-tools.ts` 明确区分 `channel_assign`（委派子任务，原负责人仍整合）与 `channel_transfer`（移交整个责任），另有一次性 `channel_result`。比泛化“给另一 Agent 发消息”更贴近可验收责任链。
- 委派包含 expectedResult、sourceMessageIds、dependencies、resources。资源可表达 host、browser、workspace，默认保守占用 host。这是 Studio 环境与调度契约的直接参考。
- `channel-service.ts:276` 在任务实际排队执行前提交附件，防止重启清理草稿后留下失效文件引用；同时重新读取频道状态避免覆盖刚发生的归档/停止。
- `agent/boot-recovery.ts` 对未知交付查原生结果，并保留 interrupted，不重复不确定副作用；`agent-service.restart.test.ts:82` 验证的也是此语义，不是自动重跑成功。
- `provider-drivers.ts` 已抽象提供方差异，但仍有原生 CLI 版本、认证、设置等专用代码；“插件式”不等于完全没有维护。
- 独立目录与 Browser owner 已有；浏览器主路径却共享 `persist:openbot-browser`。workspaces-only 主要约束写入，读取/网络需另看，不能宣传成每 Bot 一台隔离电脑。
- 暂未在本轮所查产品入口和关键路径中确认成熟通用 DAG 可视化工作流；不能用频道委派或技能自动等同这一需求。

部署代价：本地优先与当前方向接近，Electron/TypeScript 也较接近；但 PolyForm Noncommercial 限制商业采用，且身份、历史、Workflow、Room 的迁移仍在。

上游线索：[907](https://github.com/nightly-labs/openbot/issues/907) 说明 Workspace-only Codex 写入共享目录的 Claude 设置可能影响后续高权限 Claude。它提示我们：**不同提供方共用可写目录时，也要保护其他运行时会执行的配置和 hooks。** 不是只隔离当前 Agent 的文件工具。

**判断：对独立 Agent 工作台、责任委派、资源声明和恢复机制的参考价值很高；不能把它直接当成独立安全环境或完整工作流底座。**

证据：[频道工具](https://github.com/nightly-labs/openbot/blob/756d0d1c6a1d34ed8c84f15737e06a50ea0d1d1f/src/backend/channel-tools.ts)、[频道状态与附件](https://github.com/nightly-labs/openbot/blob/756d0d1c6a1d34ed8c84f15737e06a50ea0d1d1f/src/backend/channel-service.ts)、[恢复](https://github.com/nightly-labs/openbot/blob/756d0d1c6a1d34ed8c84f15737e06a50ea0d1d1f/src/backend/agent/boot-recovery.ts)、[恢复测试](https://github.com/nightly-labs/openbot/blob/756d0d1c6a1d34ed8c84f15737e06a50ea0d1d1f/src/backend/agent-service.restart.test.ts)。

## 5. Hermes 官方桌面：Bot 环境的重点候选，不与第三方 Hermes Studio 混淆

NousResearch 的 Hermes Desktop 与 EKKOLearnAI 的 Ekko/原 Hermes Studio 是不同产品。

官方 Bot Mode 有 profile 身份、canonical Bot Chat、群聊、mentions、队列/停止和跨机器消息。文档把瞬时故障重试与认证/配额失败区分，并强调重用原会话而非重复写入消息。它比“给每个 Bot 一个名字”更完整；仍须在候选版本验证。

Bot Screen 在 Linux gateway host 上提供每 profile 的 Xvnc/Xfce 桌面与独立浏览器 profile/cookies；桌面关闭后执行仍在 host。Mac 可以做客户端，但不是为每个 Bot 在 Mac 原生创建独立桌面。若坚持只用当前 Mac，需要另外决定本机 Linux VM/容器执行端是否可接受，而不是静默增加 VPS。

`tools/bot_desktop/lease.py` 用持久文件锁与 epoch 实现观看/人工接管/交回，浏览器与 computer-use 工具遵守租约。官方明确同一 OS 用户下的 shell 可绕过这种工具级租约。因此可借鉴桌面生命周期、浏览器身份和交接；强安全隔离仍需环境层提供。

根许可证 MIT 便于选用具体实现（仍应核对依赖许可证）。但其后台/状态/工具以 Hermes 为中心，若作为通用平台底座，还要把其他 CLI 的合同、身份和生命周期抽出来。若放弃多原生系统、统一为 Hermes runtime 调不同模型，可能更快；那是不同产品选择，不能偷偷替换用户“多智能体系统可插拔”的目标。

证据：[Bot Mode](https://github.com/NousResearch/hermes-agent/blob/b4410b4baddbc83732241c655ff39ac72ffba865/website/docs/user-guide/bot-mode.md)、[Bot Screen](https://hermes-agent.nousresearch.com/docs/user-guide/features/bot-screen)、[控制租约源码](https://github.com/NousResearch/hermes-agent/blob/b4410b4baddbc83732241c655ff39ac72ffba865/tools/bot_desktop/lease.py)。

## 与 Studio 的统一比较

下表为研究判断，不是打分排名或实测工期。

| 选择                                         | 最能直接减少的工作                           | 仍须补/迁移                                             | 对当前目标的意义                             |
| -------------------------------------------- | -------------------------------------------- | ------------------------------------------------------- | -------------------------------------------- |
| 继续当前 Studio，Orca 收敛为桌面与执行工具层 | 保住原生会话、已有适配、Room/Workflow 资产   | 外部 Agent 主动入口、统一责任任务、恢复、环境隔离       | 最少立即迁移，但不能无限给现有控制链打补丁   |
| Cumora 协作核心                              | 外部 CLI 成员协作、唤醒、防碰撞、消息协议    | 原生身份/历史、独立评审、硬副作用门禁、工作流与数据迁移 | 当前最值得与现有核心同场比较的候选           |
| Buzz 协作平台                                | 人/Agent 统一身份事件、频道、远端执行、审计  | 审批、业务 DAG、迁移与服务运维                          | 平台化方向强，未必是最快完成首个闭环         |
| Ekko 整体底座                                | 多 Agent UI、群协作、工作流画布              | 商业授权、恢复语义、现有数据与前端迁移                  | 表面功能最接近，但不是缺口全消失             |
| OpenBot 整体底座                             | 本地 Agent 工作台、队列、委派、资源/重启设计 | 商业授权、通用工作流、独立浏览器/强隔离、迁移           | 更适合机制/模块参考或专项候选                |
| Hermes Desktop 整体底座                      | Hermes Bot 生命周期、群聊、独立 Linux 桌面   | 多原生 runtime 解耦、业务合同、强隔离、运行拓扑         | 环境模块价值高，整体采用有 Hermes 中心化代价 |

因此不再把“继续 Orca”当默认不可更改答案，也不因为另一产品功能列表长就宣布换底座更快。**先冻结非必要 UI/适配扩建；当前源码作为对照基线，不等于已选定长期控制核心。**

推荐对照顺序：现有 Studio 与 Cumora 协作核心做同一核心切片；Hermes Bot Screen 单独做环境提供器适配评估；Buzz 保留平台候选，若其责任/授权/审批补齐成本更小可提升优先级。Ekko/OpenBot 在取得合适商业授权前，不开展基于其受限代码的正式商业迁移。

## Room 的目标合同（四系统共同启示）

- Room 是讨论上下文，不是执行权威；任务有 owner，委派与责任移交是两种动作。
- 人/Agent 都能以受权身份发起、认领、提交、评审；加入房间不等于被授予文件/账号权限。
- 消息、唤醒、执行、结果、验收分别记录；持久 outbox/inbox 与 attempt 对齐。
- 普通聊天合并唤醒；真实任务原子认领；副作用授权不能采用故障放行的防重复优化。
- 结果提交前检查看到的上下文版本；迟到回执不能覆盖新 attempt。
- 队列、资源租约、预算与暂停统一由执行核心处理；支持者可 steer，不支持者排到下回合。
- 原生执行结果不明时对账，不能伪造完成、盲重试或统一宣称“恢复成功”。

## 选型验收，而非再做一轮功能清单

已接受的两系统三角色真实任务，在两个候选中使用相同输入、权限、验收标准和故障点：

1. 现有项目 Agent 主动发起，研究提交可追溯产物，评审提出实际问题，研究修订，协调验收并回传；用户不转发。
2. 任务执行前重启、执行后回执前中断、重复/迟到消息、离线成员、权限拒绝、取消传播分别验证。
3. 研究/评审环境不串浏览器身份、私有目录或运行时配置；产物显式共享。
4. 衡量人工介入、真实交付质量、模型/运行成本、身份保真、不可恢复状态和新增运维组件。
5. 记录实现/适配、迁移、回滚、测试和升级维护的实际投入，不能只数新增代码行。

正式替换成立的条件：候选在同一闭环上确实减少未来总成本；能退役重复执行 owner；有历史/在途数据迁移与回退办法；没有用权限放宽、丢历史或取消原生系统支持来换取表面成功。

本轮尚未执行以上候选实测，因此结论是**已有充分依据调整候选优先级和验证设计，但尚无证据宣称任何替换方案已证明更快。**

## 路线裁决建议：近期交付与长期商业工厂一起考虑

### 推荐路线

**推荐继续使用当前 Agent Studio 的可复用资产，但不再让 Orca 原生产品模型充当整个系统的架构中心：逐步成为“Studio 通用核心 + 可替换桌面工作台 + 可插拔运行时/环境”。** 这与保持当前架构继续堆功能不同，也不是重写所有底层。

目前没有单个候选在协作、原生系统可插拔、可视化工作流、独立环境、持久恢复、商业许可和迁移成本这几个方面同时占优。直接整体迁移会同时重做已可用部分和仍未解决的核心缺口，不能凭功能数量保证更快。

这不是因为之前花了很多时间必须继续：如果隔离的候选切片证明 Cumora 或其他核心显著减少未来成本，应替换执行/协作 owner，必要时连工作台一起更换。保留是可验证的阶段策略，而非永久承诺。

### 三条路线对比

| 判断维度           | 当前架构继续追加功能                    | 当前资产模块化收敛、择优换核心                   | 整套迁移到某候选                                      |
| ------------------ | --------------------------------------- | ------------------------------------------------ | ----------------------------------------------------- |
| 首个真实协作闭环   | 接入成本低，但容易继续绕过架构问题      | 有适量拆分成本，能只围绕闭环动必要路径           | 需先接通原生身份、会话、权限与数据                    |
| 新 Agent 系统插拔  | 若业务到处识别 provider，会继续增加耦合 | 契约/能力注册控制变化范围，最贴合目标            | 取决于候选真实扩展口，不能由 README 证明              |
| 独立 Bot 环境      | Orca 工作区/终端不足以承担              | 单独 Environment provider，能参考 Hermes/OpenBot | 各候选也有宿主权限、浏览器或平台限制                  |
| Business 模块扩展  | 容易把更多经营对象塞进开发工具模型      | 通用任务/组织与业务经营模块分开，可同一产品呈现  | Cumora/Buzz 更像协作平台，但财务/订单等仍不是现成闭环 |
| 现有数据与用户习惯 | 最少迁移                                | 可分批迁移、每次限定一个权威                     | 最多一次性迁移与双轨期风险                            |
| 后续升级           | 深 fork 持续吸收上游冲突                | 限定 Orca 边界，升级聚焦工作台与适配合同         | 换成另一上游后仍有 fork/适配和升级成本                |
| 失败后的退出       | 看似无迁移，实则耦合积累                | 契约、数据出口与单 owner 迁移预先设计            | 若深绑候选身份/会话/数据库，会形成新锁定              |
| 研究判断           | 不推荐作为长期路线                      | **当前优先推荐**                                 | 保留为候选证明更优后的选择                            |

### 当前架构并非没有可拆边界

本轮复核当前 Studio：

- `src/main/ipc/native-chat-session-adapters.ts:39` 已有五系统统一适配器；不需要重造一个同名平台层。
- 该文件同时用 Electron `webContents` 广播事件，`startup/studio-orchestration-runtime.ts` 又直接引用这个 IPC 模块，说明运行时与 UI 组合仍需脱钩。应移动组合/注入边界，不要求重写 provider 实现。
- `createStudioCollaborationKernel` 与 serve 进程级 owner 已有不依赖窗口的基础；需要完整外部 API/鉴权/生命周期验证，而不是另建第二个内核。
- `native-workflow-execution-authority.ts` 仍经过 V2→V1 兼容转换。应先证明责任和状态的唯一写入路径，再决定压缩兼容层或替换引擎，不能直接删除旧文件。
- 内核初始化失败允许 Orca 基本终端启动，原生降级有合理性；但 Studio 业务执行必须明确拒绝/报不可用，不能在无核心时显示业务功能正常。这需要合同验收，而非换 UI 能解决。

### 面向长期可持续的最小架构约束

1. **业务不识别 provider 名称。** 工作指派给角色/能力，模型、runtime、session、环境分别引用；禁用一个 runtime 不删除员工身份或历史产物。
2. **一个执行事实权威。** Room、Workflow、定时任务与未来 Business 模块共享 run/task/attempt/receipt；不能各自启动一套重试与取消链。
3. **环境独立。** 本地目录、浏览器 profile、受限进程、容器/VM 是环境提供方式；按风险与资源选择，不能为了“每个 Bot 一台电脑”默认大量常驻重进程。
4. **凭据与商业事实有明确边界。** 授权账户使用不等于允许全部账号操作；任务完成不等于订单完成或回款。
5. **UI 可替换，后台可独立存活。** 初期保持模块化单体与单机部署，不为了平台化先做微服务/Kubernetes。
6. **升级靠合同与故障回归。** provider 版本/能力/恢复策略显式声明；固定正常、重复、迟到、断连、权限拒绝、取消和重启案例，防止升级后“接上但语义变了”。
7. **有数据出口与退役路径。** 历史只读保留，运行中任务按版本处理；替换 owner 必须停旧写入并能回滚，不建立长期双写。

### 什么情况下应当整体换底座

满足以下事实中的组合，而非凭主观感觉：候选已经完整通过相同 SA/SB 样例；现有核心为满足样例必须同时重写多个主要 owner，而候选只需窄适配；商业授权确定；迁移不会丢原生身份和关键历史；本机资源/运维可接受；可以退役现有大块控制代码而不是叠加一套服务。

反过来，如果候选也要新增恢复、授权、业务验收与环境系统，只是 UI 更完整，那么整套迁移通常不能解决当前最昂贵的问题。这个结论是成本结构推断，不是未经实测的工期承诺。

### 分阶段决策，不锁死长期选择

- 现在：停止非必要扩建/打包，完成源码基线与合同设计；本报告已完成这一轮研究，不代表运行认证。
- 核心切片：当前 Studio 复用路径与一个最强候选做限定对照，优先 Cumora；不把六套系统都安装到日常机器。
- 环境切片：Hermes Bot Screen 的 Linux 执行端是否使用本机 VM/容器，作为独立部署选择评估；不因此改掉 Mac 主工作台或新增远端基础设施。
- 证据裁决：保留/替换协作核心，再统一实施、迁移、验收。桌面壳是否替换可以晚于核心决策，不必捆绑。
- 长期：扩展 Business 模块与其他 runtime，以任务交付质量、人工干预、实际成本和恢复成功率衡量收益，不以 Agent 数量、菜单数量或测试数量衡量。
