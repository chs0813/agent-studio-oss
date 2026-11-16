import { randomBytes, createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { normalizeAgentProviderSession } from '../../src/shared/agent-session-resume'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'
import { runStudioNativeAcceptanceTurn as turn } from './studio-native-acceptance-turn'

it.skipIf(process.env.STUDIO_REAL_CODEX_WORKSPACE_CONTINUITY !== '1')(
  'continues the existing Codex test binding with the user-approved native GPT-6-Luna model',
  async () => {
    const root = z.string().min(1).parse(process.env.STUDIO_CONTINUITY_OUTPUT)
    const receiptPath = join(root, 'codex-continuity-receipt.json')
    if (existsSync(receiptPath)) {
      throw new Error('Existing Codex receipt must be reviewed; no replay')
    }
    const profile = join(root, 'profile')
    const agents = z
      .object({
        managedAgentInstances: z.array(
          z.object({ id: z.string(), system: z.string(), providerSession: z.unknown().optional() })
        )
      })
      .parse(
        JSON.parse(readFileSync(join(profile, 'profiles/local-default/orca-data.json'), 'utf8'))
      )
    const agent = agents.managedAgentInstances.find(
      (agent) => agent.id === '06eedb87-92aa-4627-b582-f6729cbe4c0a' && agent.system === 'codex'
    )
    let provider = normalizeAgentProviderSession(agent?.providerSession)
    if (!agent || !provider) {
      throw new Error('Existing empty Codex test session unavailable')
    }
    const ledgerPath = join(root, 'receipt.json')
    const ledger = z
      .object({ submittedTurns: z.number().int().max(22) })
      .passthrough()
      .parse(JSON.parse(readFileSync(ledgerPath, 'utf8')))
    const receipt: {
      status: string
      model: string
      toolCwdVerified?: boolean
      contextVerified?: boolean
      sessionHash: string
      error?: string
      cleanup?: unknown
    } = {
      status: 'running',
      model: 'gpt-6-luna',
      sessionHash: createHash('sha256').update(provider.id).digest('hex')
    }
    const save = () => writeFileSync(receiptPath, JSON.stringify(receipt, null, 2))
    const reserve = () => {
      ledger.submittedTurns += 1
      writeFileSync(
        ledgerPath,
        JSON.stringify({ ...ledger, additionalCodexTurns: ledger.submittedTurns - 7 }, null, 2)
      )
      save()
    }
    save()
    const app = await launchBackgroundBusinessApp(profile)
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => Boolean(window.api?.nativeChat))
      const created = await page.evaluate(
        (agent) =>
          window.api.nativeChat.createSession({
            agent: 'codex',
            managedAgentId: agent.id,
            cwd: agent.cwd
          }),
        { id: agent.id, cwd: join(root, 'cwd-a') }
      )
      if (!created.ok) {
        throw new Error(created.error)
      }
      provider = created.providerSession
      receipt.sessionHash = createHash('sha256').update(provider.id).digest('hex')
      const first = join(root, 'cwd-a')
      const second = join(root, 'cwd-b')
      let binding = {
        agent: 'codex' as const,
        managedAgentId: agent.id,
        sessionId: provider.id,
        transcriptPath: provider.transcriptPath,
        cwd: first
      }
      const controls = await page.evaluate(
        (binding) => window.api.nativeChat.getControls(binding),
        binding
      )
      const model = controls?.options.find((option) => option.category === 'model')
      if (
        model?.kind.type !== 'select' ||
        !model.kind.choices.some((choice) => choice.value === receipt.model)
      ) {
        throw new Error('Approved GPT-6-Luna absent from native catalog')
      }
      const nonce = randomBytes(12).toString('hex')
      reserve()
      const initial = await turn(
        page,
        binding,
        `Read-only test. Remember token ${nonce}. Use the real terminal tool to run pwd and cat AGENTS.md. Do not edit files. Repeat the marker and token.`,
        receipt.model,
        `${agent.id}-d5-luna-first`
      )
      const firstTools = initial
        .flatMap((message) => message.blocks)
        .filter((block) => block.type === 'tool-result')
        .map((block) => block.output)
        .join('\n')
      expect(firstTools).toContain(first)
      expect(firstTools).toContain('D5-CWD-A')
      await page.evaluate(
        ({ id, path }) => window.api.managedAgents.update({ id, updates: { workspacePath: path } }),
        { id: agent.id, path: second }
      )
      binding = { ...binding, cwd: second }
      reserve()
      const resumed = await turn(
        page,
        binding,
        'Read-only test in the new working directory. Use the real terminal tool to run pwd and cat AGENTS.md. Repeat the token from the previous message. Do not edit files.',
        receipt.model,
        `${agent.id}-d5-luna-second`
      )
      const previous = new Set(initial.map((message) => message.id))
      const fresh = resumed.filter((message) => !previous.has(message.id))
      const tools = fresh
        .flatMap((message) => message.blocks)
        .filter((block) => block.type === 'tool-result')
        .map((block) => block.output)
        .join('\n')
      const reply = fresh
        .filter((message) => message.role === 'assistant')
        .flatMap((message) => message.blocks)
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
      receipt.toolCwdVerified = tools.includes(second) && tools.includes('D5-CWD-B')
      receipt.contextVerified = reply.includes(nonce)
      receipt.status =
        receipt.toolCwdVerified && receipt.contextVerified ? 'passed' : 'continuity_unconfirmed'
    } catch (error) {
      receipt.status = 'failed'
      receipt.error = error instanceof Error ? error.message.slice(0, 500) : 'unknown'
      throw error
    } finally {
      receipt.cleanup = await closeOwnedRecoveryApp(app)
      save()
    }
    expect(receipt.status).toBe('passed')
  },
  600000
)
