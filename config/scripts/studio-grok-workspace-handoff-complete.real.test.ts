import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { normalizeAgentProviderSession } from '../../src/shared/agent-session-resume'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'
import { runStudioNativeAcceptanceTurn as turn } from './studio-native-acceptance-turn'

it.skipIf(process.env.STUDIO_REAL_GROK_HANDOFF_COMPLETE !== '1')(
  'continues the verified original handoff without repeating the failed new-cwd submission',
  async () => {
    const root = z.string().min(1).parse(process.env.STUDIO_CONTINUITY_OUTPUT)
    const path = join(root, 'grok-handoff-completion-receipt.json')
    if (existsSync(path)) {
      throw new Error('Completion already attempted; review its evidence')
    }
    const previous = z
      .object({
        status: z.literal('failed'),
        oldSessionHash: z.string(),
        newSessionHash: z.string(),
        summaryHash: z.string(),
        oldHistoryReadable: z.literal(true)
      })
      .parse(JSON.parse(readFileSync(join(root, 'grok-handoff-receipt.json'), 'utf8')))
    if (previous.oldSessionHash !== previous.newSessionHash) {
      throw new Error('Previous failure is not the known existing-session reuse')
    }
    const summary = readFileSync(join(root, 'grok-native-handoff.md'), 'utf8')
    if (createHash('sha256').update(summary).digest('hex') !== previous.summaryHash) {
      throw new Error('Original handoff changed')
    }
    const source = z
      .object({
        managedAgentInstances: z.array(
          z.object({ id: z.string(), providerSession: z.unknown().optional() })
        )
      })
      .parse(
        JSON.parse(
          readFileSync(join(root, 'profile/profiles/local-default/orca-data.json'), 'utf8')
        )
      )
    const agent = source.managedAgentInstances.find(
      (agent) => agent.id === 'e51e6e0c-e576-4cd0-9dbd-e34bc8d6ba09'
    )
    const old = normalizeAgentProviderSession(agent?.providerSession)
    if (
      !agent ||
      !old ||
      createHash('sha256').update(old.id).digest('hex') !== previous.oldSessionHash
    ) {
      throw new Error('Original default binding changed')
    }
    const ledgerPath = join(root, 'receipt.json')
    const ledger = z
      .object({ submittedTurns: z.number().int().max(23) })
      .passthrough()
      .parse(JSON.parse(readFileSync(ledgerPath, 'utf8')))
    const receipt: {
      status: string
      oldSessionHash: string
      newSessionHash?: string
      summaryHash: string
      toolCwdVerified?: boolean
      contextVerified?: boolean
      oldHistoryReadable?: boolean
      error?: string
      cleanup?: unknown
    } = {
      status: 'running',
      oldSessionHash: previous.oldSessionHash,
      summaryHash: previous.summaryHash
    }
    const save = () => writeFileSync(path, JSON.stringify(receipt, null, 2))
    save()
    const app = await launchBackgroundBusinessApp(join(root, 'profile'))
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => Boolean(window.api?.nativeChat))
      const oldBinding = {
        agent: 'grok' as const,
        managedAgentId: agent.id,
        sessionId: old.id,
        cwd: join(root, 'cwd-a')
      }
      const queue = await page.evaluate(
        (binding) => window.api.nativeChat.getQueue(binding.agent, binding.sessionId, binding),
        oldBinding
      )
      if (
        queue.items.some((item) =>
          ['queued', 'dispatching', 'submitted', 'working', 'unknown'].includes(item.status)
        )
      ) {
        throw new Error('Original execution is not verified idle')
      }
      if (queue.items.some((item) => item.status === 'failed' && item.failureKind !== 'not_sent')) {
        throw new Error('Original failure needs review')
      }
      const oldHistory = await page.evaluate(
        (binding) =>
          window.api.nativeChat.readSession(
            binding.agent,
            binding.sessionId,
            50,
            undefined,
            binding
          ),
        oldBinding
      )
      if ('error' in oldHistory) {
        throw new Error(oldHistory.error)
      }
      const nonce = oldHistory.messages
        .filter((message) => message.role === 'user')
        .flatMap((message) => message.blocks)
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
        .match(/Remember token ([a-f0-9]{24})/)?.[1]
      if (!nonce || !summary.includes(nonce)) {
        throw new Error('Original summary token cannot be verified')
      }
      writeFileSync(join(root, 'grok-original-binding.json'), JSON.stringify(old), { mode: 0o600 })
      const cleared = await page.evaluate(
        (id) => window.api.managedAgents.update({ id, updates: { providerSession: undefined } }),
        agent.id
      )
      if (!cleared || cleared.providerSession) {
        throw new Error('Original owner did not clear the test default binding')
      }
      const created = await page.evaluate(
        (args) =>
          window.api.nativeChat.createSession({
            agent: 'grok',
            managedAgentId: args.id,
            cwd: args.cwd
          }),
        { id: agent.id, cwd: join(root, 'cwd-b') }
      )
      if (!created.ok) {
        throw new Error(created.error)
      }
      if (created.sessionId === old.id) {
        throw new Error('Native owner reused the original session')
      }
      receipt.newSessionHash = createHash('sha256').update(created.sessionId).digest('hex')
      writeFileSync(
        join(root, 'grok-handoff-bindings-final.json'),
        JSON.stringify({ old, new: created.providerSession }),
        { mode: 0o600 }
      )
      ledger.submittedTurns += 1
      writeFileSync(
        ledgerPath,
        JSON.stringify({ ...ledger, additionalGrokCompletionTurns: 1 }, null, 2)
      )
      save()
      const binding = { ...oldBinding, sessionId: created.sessionId, cwd: join(root, 'cwd-b') }
      const history = await turn(
        page,
        binding,
        `这是原会话实际生成并核对过的交接摘要：\n${summary}\n现在仅做只读验证：用真实终端工具运行 pwd 和 cat AGENTS.md；回复摘要中的 token。不要写文件。`,
        undefined,
        'grok-d5-confirmed-handoff-new-session'
      )
      const tools = history
        .flatMap((message) => message.blocks)
        .filter((block) => block.type === 'tool-result')
        .map((block) => block.output)
        .join('\n')
      const reply =
        history
          .findLast((message) => message.role === 'assistant')
          ?.blocks.filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n') ?? ''
      receipt.toolCwdVerified = tools.includes(binding.cwd) && tools.includes('D5-CWD-B')
      receipt.contextVerified = reply.includes(nonce)
      const readable = await page.evaluate(
        (binding) =>
          window.api.nativeChat.readSession(
            binding.agent,
            binding.sessionId,
            50,
            undefined,
            binding
          ),
        oldBinding
      )
      receipt.oldHistoryReadable = !('error' in readable) && readable.messages.length > 0
      receipt.status =
        receipt.toolCwdVerified && receipt.contextVerified && receipt.oldHistoryReadable
          ? 'passed_via_handoff'
          : 'unverifiable'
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
