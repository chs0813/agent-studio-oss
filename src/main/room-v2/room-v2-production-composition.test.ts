import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import {
  createStudioCollaborationKernel,
  createStudioRoomV2
} from '../startup/studio-orchestration-runtime'
import { agentActionProvider } from './room-v2-agent-actions.fixture'
import { RoomV2Runtime } from './room-v2-runtime'

/**
 * 生产装配 `startup/studio-orchestration-runtime.ts::createStudioRoomV2` 的 A2A 通路守卫。
 *
 * ## 为什么需要这组用例
 *
 * 2026-09-12 的安装版以 `enableAgentTools: true` 装配 Room，并已真实验收跨 Agent 闭环
 * （operator 授权 → Grok 工具调用 → Codex 回复 → Grok 返回确认；真实 `room-v2.sqlite`
 * 内有 `agentExchange.phase=request` + `response`，两个 delivery 均 `completed`）。
 *
 * 丢失点：**`151c67fa5`（2026-09-14 20:43 的上游快照合并）** —— 上游 max-lines 拆分
 * （`e361da7fb`，PR #16357）把 `register-core-handlers.ts` 挪进子目录，合并取了上游新路径
 * 版本，Studio 那一行未进入新路径；随后 `fb894ce5a` / `70b4fb7e3` 两次「restore seams」
 * 补回其他接缝却漏了它。→ 生产 A2A 被静默关闭。
 * 静默的原因：`enableAgentTools` 是可选字段，缺省即关闭，**没有任何行为测试会失败**。
 *
 * ## 守卫口径：驱动真实工厂，不手搓等价装配
 *
 * `createStudioRoomV2` 在 vitest 下**可真实构造**（`native-chat-session-adapters` 的 electron
 * import 在测试环境可解析）。所以主守卫直接调用**生产工厂本身**，断言它的运行时行为 ——
 * 而不是读源码文本、也不是另写一份等价装配。这样：
 *   - 装配被重构成共享 helper（合法重构）→ 守卫仍绿；
 *   - 开关被再次丢失 → 守卫立刻红。
 * 源码文本断言仅作**定位辅助**保留（它能指出具体是哪一行丢的）。
 *
 * ## 设计依据
 *
 * - 设计文档 §13「Phase 4 动作执行合同」：宿主入口为 `executeAgentAction`；
 *   **既未启用原生工具桥接也未配置 `resolveAgentActionCaller` 时返回
 *   `room_agent_action_transport_unavailable`**；**不把该身份解析开放给 operator IPC**。
 *   → 生产必须走原生工具桥（`enableAgentTools`），而不是 `resolveAgentActionCaller`。
 * - 设计文档 §13「原生工具传输合同（Codex）」：以 `thread/start.dynamicTools` 声明
 *   `room_get_context`（成员互相询问改用回复中的 @名字）。
 */
describe('Room 生产装配：A2A 通路接线（回归守卫）', () => {
  /** 一条合法的 `a2a.send_message_to_agent`，用于探测宿主入口的裁决分支。 */
  const probeAction = {
    action: 'a2a.send_message_to_agent',
    roomId: 'room-a',
    grantId: 'grant-a',
    targetAgentId: 'b',
    idempotencyKey: 'question',
    seenSequence: 1,
    body: 'Review this'
  } as const

  /** 真实生产工厂。 */
  const buildProduction = () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-prod-compose-'))
    const kernel = createStudioCollaborationKernel(directory)
    if (!kernel) {
      throw new Error('kernel_unavailable')
    }
    const roomV2 = createStudioRoomV2(directory, { getManagedAgentInstances: () => [] }, kernel)
    if (!roomV2) {
      throw new Error('room_v2_unavailable')
    }
    return { directory, kernel, roomV2 }
  }

  const closeProduction = async (f: ReturnType<typeof buildProduction>) => {
    await f.roomV2.close()
    f.kernel.close()
    rmSync(f.directory, { recursive: true, force: true })
  }

  /** 手搓装配，仅作「错误码确实对开关敏感」的对照。 */
  const buildHandRolled = () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-hand-rolled-'))
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    const provider = agentActionProvider('codex', 'b')
    const runtime = new RoomV2Runtime(directory, { messages: [], agents: [] }, kernel, {
      adapters: new Map<string, NativeSessionAdapter>([['codex', provider.adapter]]),
      coordinator: new CollaborationWakeCoordinator(kernel),
      resolveContext: () => ({
        provider: 'codex',
        agentInstanceId: null,
        model: null,
        cwd: directory,
        ownerRef: `native-owner:v1:${'a'.repeat(64)}`
      })
    })
    return { directory, kernel, provider, runtime }
  }

  const closeHandRolled = async (f: ReturnType<typeof buildHandRolled>) => {
    await f.runtime.close()
    f.kernel.close()
    rmSync(f.directory, { recursive: true, force: true })
  }

  it('主守卫：真实 createStudioRoomV2 的 A2A 宿主入口必须由凭据裁决，而不是「传输不可用」', async () => {
    const f = buildProduction()
    try {
      // 开关开启时 agentActions 被构造 → 传输层存在，拒绝原因变成「凭据解析不出调用者」。
      // 开关丢失时 agentActions 不构造 → room_agent_action_transport_unavailable。
      // 所以这一条断言直接判定生产装配是否接线，且不依赖任何源码文本。
      await expect(f.roomV2.executeAgentAction('bad-credential', probeAction)).rejects.toThrow(
        'room_agent_action_caller_denied'
      )
    } finally {
      await closeProduction(f)
    }
  })

  it('对照：未开启开关的装配走 transport_unavailable（证明上一条断言能区分开关）', async () => {
    const f = buildHandRolled()
    try {
      await expect(f.runtime.executeAgentAction('bad-credential', probeAction)).rejects.toThrow(
        'room_agent_action_transport_unavailable'
      )
    } finally {
      await closeHandRolled(f)
    }
  })

  it('真实 createStudioRoomV2 必须接上 operator 授权通路（kernel 已传入）', async () => {
    const f = buildProduction()
    try {
      const now = new Date().toISOString()
      f.roomV2.repository.createRoom({
        schemaVersion: 2,
        id: 'room-grant',
        idempotencyKey: 'room-grant',
        kind: 'group',
        title: 'Grant path',
        status: 'active',
        defaultPolicy: 'mention_only',
        createdBy: { kind: 'operator', id: 'owner' },
        createdAt: now,
        updatedAt: now
      })
      f.roomV2.repository.putMember({
        schemaVersion: 2,
        roomId: 'room-grant',
        agentId: 'grok-x',
        role: 'member',
        status: 'active',
        joinedAt: now
      })
      // operatorGrants 只在 kernel 存在时构造（`room-v2-runtime.ts:74`）。
      // 未传 kernel 时 list/issue 都会抛 `room_v2_operator_grants_unavailable`。
      const grant = f.roomV2.issueOperatorGrant({
        roomId: 'room-grant',
        agentId: 'grok-x',
        maxRoundTrips: 1,
        idempotencyKey: 'grant-1'
      })
      expect(f.roomV2.listOperatorGrants('room-grant').map((entry) => entry.grantId)).toEqual([
        grant.grantId
      ])
      f.roomV2.revokeOperatorGrant({ roomId: 'room-grant', grantId: grant.grantId })
      expect(f.roomV2.listOperatorGrants('room-grant')).toEqual([])
    } finally {
      await closeProduction(f)
    }
  })

  it('定位辅助：装配字面量里必须显式写着 enableAgentTools: true', () => {
    const source = readFileSync(
      join(import.meta.dirname, '../startup/studio-orchestration-runtime.ts'),
      'utf8'
    )
    const start = source.indexOf('new RoomV2Runtime(')
    expect(start).toBeGreaterThanOrEqual(0)
    // 这条只在「开关被删掉」时红；若装配被重构进共享 helper，请删除本条、
    // 保留上面的主守卫（主守卫是行为断言，对合法重构免疫）。
    expect(source.slice(start)).toContain('enableAgentTools: true')
  })

  it('生产装配不得用 resolveAgentActionCaller 旁路（设计文档 §13 禁止开放给 operator IPC）', () => {
    const source = readFileSync(
      join(import.meta.dirname, '../startup/studio-orchestration-runtime.ts'),
      'utf8'
    )
    const start = source.indexOf('new RoomV2Runtime(')
    expect(start).toBeGreaterThanOrEqual(0)
    // 只匹配「作为选项键出现」，否则源码注释里提到该名字也会误报。
    expect(source.slice(start)).not.toMatch(/resolveAgentActionCaller\s*:/)
  })

  it('Agent 自署名的点名消息 fail-closed，且不触达 provider', async () => {
    const f = buildHandRolled()
    try {
      const now = new Date().toISOString()
      f.runtime.repository.createRoom({
        schemaVersion: 2,
        id: 'room-a',
        idempotencyKey: 'room-a',
        kind: 'group',
        title: 'Production shape',
        status: 'active',
        defaultPolicy: 'mention_only',
        createdBy: { kind: 'operator', id: 'owner' },
        createdAt: now,
        updatedAt: now
      })
      f.runtime.repository.putMember({
        schemaVersion: 2,
        roomId: 'room-a',
        agentId: 'b',
        role: 'member',
        status: 'active',
        joinedAt: now
      })
      // 普通发言被伪装成受信动作：没有 agentExchange，actor 是 agent。
      const forged = f.runtime.repository.appendEvent({
        schemaVersion: 2,
        id: 'forged',
        idempotencyKey: 'forged',
        roomId: 'room-a',
        type: 'message',
        actor: { kind: 'agent', id: 'a' },
        subjectAgentId: 'b',
        body: 'pretend this is an authorized action',
        correlationId: 'forged',
        createdAt: now
      }).event

      await expect(f.runtime.deliver(forged)).rejects.toThrow(
        'room_agent_action_authority_unavailable'
      )
      expect(f.provider.adapter.send).not.toHaveBeenCalled()
    } finally {
      await closeHandRolled(f)
    }
  })
})
