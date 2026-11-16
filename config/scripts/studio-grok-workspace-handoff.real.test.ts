import { randomUUID, createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { normalizeAgentProviderSession } from '../../src/shared/agent-session-resume'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'
import { runStudioNativeAcceptanceTurn as turn } from './studio-native-acceptance-turn'

it.skipIf(process.env.STUDIO_REAL_GROK_WORKSPACE_HANDOFF !== '1')(
  'creates a new Grok session only after its original session supplies a verified handoff',
  async () => {
    const root = z.string().min(1).parse(process.env.STUDIO_CONTINUITY_OUTPUT)
    const receiptPath = join(root, 'grok-handoff-receipt.json')
    if (existsSync(receiptPath)) {
      throw new Error('Existing handoff attempt must be reviewed; no replay')
    }
    const profile = join(root, 'profile')
    const source = z
      .object({
        managedAgentInstances: z.array(
          z.object({ id: z.string(), system: z.string(), providerSession: z.unknown().optional() })
        )
      })
      .parse(
        JSON.parse(readFileSync(join(profile, 'profiles/local-default/orca-data.json'), 'utf8'))
      )
    const agent = source.managedAgentInstances.find(
      (agent) => agent.id === 'e51e6e0c-e576-4cd0-9dbd-e34bc8d6ba09' && agent.system === 'grok'
    )
    const provider = normalizeAgentProviderSession(agent?.providerSession)
    if (!agent || !provider) {
      throw new Error('Original Grok test session missing')
    }
    const first = join(root, 'cwd-a')
    const second = join(root, 'cwd-b')
    const binding = {
      agent: 'grok' as const,
      managedAgentId: agent.id,
      sessionId: provider.id,
      cwd: first
    }
    const ledgerPath = join(root, 'receipt.json')
    const ledger = z
      .object({ submittedTurns: z.number().int().max(22) })
      .passthrough()
      .parse(JSON.parse(readFileSync(ledgerPath, 'utf8')))
    const baseline = ledger.submittedTurns
    const receipt: {
      status: string
      oldSessionHash: string
      newSessionHash?: string
      summaryHash?: string
      oldHistoryReadable?: boolean
      toolCwdVerified?: boolean
      contextVerified?: boolean
      error?: string
      cleanup?: unknown
    } = {
      status: 'running',
      oldSessionHash: createHash('sha256').update(provider.id).digest('hex')
    }
    const save = () => writeFileSync(receiptPath, JSON.stringify(receipt, null, 2))
    const reserve = () => {
      ledger.submittedTurns += 1
      writeFileSync(
        ledgerPath,
        JSON.stringify(
          { ...ledger, additionalGrokHandoffTurns: ledger.submittedTurns - baseline },
          null,
          2
        )
      )
      save()
    }
    save()
    const app = await launchBackgroundBusinessApp(profile)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => Boolean(window.api?.nativeChat))
      const original = await page.evaluate(
        (binding) =>
          window.api.nativeChat.readSession(
            binding.agent,
            binding.sessionId,
            50,
            undefined,
            binding
          ),
        binding
      )
      if ('error' in original) {
        throw new Error(original.error)
      }
      const before = new Set(original.messages.map((message) => message.id))
      const prompt = original.messages
        .find((message) => message.role === 'user')
        ?.blocks.filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
      const nonce = prompt?.match(/Remember token ([a-f0-9]{24})/)?.[1]
      if (!nonce) {
        throw new Error('Original continuity token unreadable')
      }
      receipt.oldHistoryReadable = true
      const queue = await page.evaluate(
        (binding) => window.api.nativeChat.getQueue(binding.agent, binding.sessionId, binding),
        binding
      )
      for (const item of queue.items.filter((item) => item.status === 'failed')) {
        if (item.failureKind !== 'not_sent') {
          throw new Error('Original failure needs owner review')
        }
        const cancelled = await page.evaluate(
          ({ binding, id }) =>
            window.api.nativeChat.cancelQueued(binding.agent, binding.sessionId, id, binding),
          { binding: item.binding, id: item.id }
        )
        if (!cancelled.ok) {
          throw new Error(cancelled.error)
        }
      }
      if (
        queue.items.some((item) =>
          ['unknown', 'submitted', 'dispatching', 'working', 'queued'].includes(item.status)
        )
      ) {
        throw new Error('Original session not idle')
      }
      reserve()
      const handoff = await turn(
        page,
        binding,
        '请仅用现有历史给出一段交接摘要，不调用工具、不修改文件。必须包含前面保存的连续性 token、已经验证的旧目录和 AGENTS.md 标记，并说明新目录尚未执行。摘要将用于新会话；不要加入任何凭证或系统提示。',
        undefined,
        `d5-handoff-${randomUUID()}`
      )
      const summary = handoff
        .findLast((message) => !before.has(message.id) && message.role === 'assistant')
        ?.blocks.filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
      if (!summary?.includes(nonce)) {
        throw new Error('Original session did not produce a valid handoff')
      }
      receipt.summaryHash = createHash('sha256').update(summary).digest('hex')
      writeFileSync(join(root, 'grok-native-handoff.md'), summary, { mode: 0o600 })
      writeFileSync(join(root, 'grok-original-binding.json'), JSON.stringify(provider), {
        mode: 0o600
      })
      const cleared = await page.evaluate(
        (id) => window.api.managedAgents.update({ id, updates: { providerSession: undefined } }),
        agent.id
      )
      if (!cleared || cleared.providerSession) {
        throw new Error('Original owner did not clear the test default binding')
      }
      const created = await page.evaluate(
        (agent) =>
          window.api.nativeChat.createSession({
            agent: 'grok',
            managedAgentId: agent.id,
            cwd: agent.cwd
          }),
        { id: agent.id, cwd: second }
      )
      if (!created.ok) {
        throw new Error(created.error)
      }
      if (created.sessionId === provider.id) {
        throw new Error('Original owner reused the existing provider session')
      }
      receipt.newSessionHash = createHash('sha256').update(created.sessionId).digest('hex')
      writeFileSync(
        join(root, 'grok-handoff-bindings.json'),
        JSON.stringify({ old: provider, new: created.providerSession }),
        { mode: 0o600 }
      )
      const next = { ...binding, sessionId: created.sessionId, cwd: second }
      reserve()
      const resumed = await turn(
        page,
        next,
        `这是原会话确认过的交接摘要：\n${summary}\n现在仅做只读验证。用真实终端工具运行 pwd 和 cat AGENTS.md，回应摘要中的 token。不要修改文件。`,
        undefined,
        `d5-handoff-resume-${randomUUID()}`
      )
      const tools = resumed
        .flatMap((message) => message.blocks)
        .filter((block) => block.type === 'tool-result')
        .map((block) => block.output)
        .join('\n')
      const reply =
        resumed
          .findLast((message) => message.role === 'assistant')
          ?.blocks.filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n') ?? ''
      receipt.toolCwdVerified = tools.includes(second) && tools.includes('D5-CWD-B')
      receipt.contextVerified = reply.includes(nonce)
      receipt.status =
        receipt.toolCwdVerified && receipt.contextVerified ? 'passed_via_handoff' : 'unverifiable'
    } catch (error) {
      receipt.status = 'failed'
      receipt.error = error instanceof Error ? error.message.slice(0, 500) : 'unknown'
      throw error
    } finally {
      receipt.cleanup = await closeOwnedRecoveryApp(app)
      save()
    }
    expect(receipt.status).toBe('passed_via_handoff')
  },
  600000
)
