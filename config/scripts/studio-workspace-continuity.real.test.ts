import { runStudioNativeAcceptanceTurn as turn } from './studio-native-acceptance-turn'
import { randomBytes, createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../src/shared/native-session-adapter-types'
import { getDefaultPersistedState, FLOATING_TERMINAL_WORKTREE_ID } from '../../src/shared/constants'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'

const Agent = z.object({
  id: z.string(),
  system: z.enum(['claude', 'codex', 'grok', 'hermes', 'workbuddy', 'antigravity']),
  displayName: z.string(),
  createdAt: z.string()
})
type Observation = {
  system: string
  status: string
  phase?: string
  detail?: string
  model?: string
  sessionHash?: string
  toolCwdVerified?: boolean
  contextVerified?: boolean
}
it.skipIf(process.env.STUDIO_REAL_WORKSPACE_CONTINUITY !== '1')(
  'uses stable test Agents to verify real cwd and history continuity without production migration',
  async () => {
    const output = z.string().min(1).parse(process.env.STUDIO_CONTINUITY_OUTPUT)
    const source = z
      .array(Agent)
      .parse(JSON.parse(readFileSync(join(output, 'stable-agents.json'), 'utf8')))
    const receiptPath = join(output, 'receipt.json')
    if (existsSync(receiptPath)) {
      throw new Error('Existing receipt must be reviewed; no automatic replay')
    }
    const profile = join(output, 'profile')
    const first = join(output, 'cwd-a')
    const second = join(output, 'cwd-b')
    for (const path of [first, second, join(profile, 'profiles/local-default')]) {
      mkdirSync(path, { recursive: true, mode: 0o700 })
    }
    writeFileSync(
      join(first, 'AGENTS.md'),
      'Only inspect pwd and this file. Workspace marker: D5-CWD-A\n'
    )
    writeFileSync(
      join(second, 'AGENTS.md'),
      'Only inspect pwd and this file. Workspace marker: D5-CWD-B\n'
    )
    // The six-system contract needs an Antigravity identity; the five existing identities cannot cover it.
    const agents = [
      ...source,
      {
        id: 'studio-test-antigravity-continuity-20261031',
        system: 'antigravity' as const,
        displayName: '測試·Antigravity',
        createdAt: '2026-10-31T00:00:00.000Z'
      }
    ]
    const state = getDefaultPersistedState(profile)
    state.managedAgentInstances = agents.map((agent) => ({
      ...agent,
      workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
      workspacePath: first,
      lastOpenedAt: null,
      tabId: null
    }))
    writeFileSync(join(profile, 'profiles/local-default/orca-data.json'), JSON.stringify(state))
    writeFileSync(
      join(profile, 'orca-profile-index.json'),
      JSON.stringify({
        schemaVersion: 1,
        activeProfileId: 'local-default',
        profiles: [
          {
            id: 'local-default',
            name: 'M1 continuity',
            kind: 'local',
            avatar: { kind: 'initials', initials: 'M1', color: 'neutral' },
            createdAt: Date.now(),
            updatedAt: Date.now(),
            lastOpenedAt: Date.now()
          }
        ]
      })
    )
    const receipt: {
      status: string
      submittedTurns: number
      observations: Observation[]
      cleanup?: unknown
    } = { status: 'running', submittedTurns: 0, observations: [] }
    const save = () => writeFileSync(receiptPath, JSON.stringify(receipt, null, 2))
    save()
    const app = await launchBackgroundBusinessApp(profile)
    const bindings: NativeSessionBinding[] = []
    try {
      const page = await app.firstWindow()
      await page.waitForFunction(() => Boolean(window.api?.nativeChat))
      for (const agent of agents) {
        let binding: NativeSessionBinding | undefined
        let phase = 'create'
        try {
          const created = await page.evaluate(
            (agent) =>
              window.api.nativeChat.createSession({
                agent: agent.system,
                managedAgentId: agent.id,
                cwd: agent.cwd
              }),
            { ...agent, cwd: first }
          )
          if (!created.ok) {
            throw new Error(created.error)
          }
          binding = {
            agent: agent.system,
            sessionId: created.sessionId,
            managedAgentId: agent.id,
            cwd: first,
            transcriptPath: created.providerSession.transcriptPath
          }
          bindings.push(binding)
          const controls = await page.evaluate(
            (binding) => window.api.nativeChat.getControls(binding),
            binding
          )
          let model: string | undefined
          if (agent.system === 'claude' || agent.system === 'codex') {
            const requested = agent.system === 'claude' ? /haiku/i : /^gpt-6-luna(?: |$)/i
            const option = controls?.options.find(
              (option) => option.category === 'model' && option.kind.type === 'select'
            )
            const choice =
              option?.kind.type === 'select'
                ? option.kind.choices.find((choice) =>
                    requested.test(`${choice.value} ${choice.label}`)
                  )
                : undefined
            if (!choice) {
              throw new Error('requested_model_not_in_native_catalog')
            }
            model = choice.value
          }
          const nonce = randomBytes(12).toString('hex')
          phase = 'initial'
          if (receipt.submittedTurns >= 24) {
            throw new Error('turn_budget_exhausted')
          }
          receipt.submittedTurns += 1
          save()
          const initial = await turn(
            page,
            binding,
            `Read-only continuity check. Remember token ${nonce}. Use your real terminal tool to run pwd and cat AGENTS.md in the current directory. Do not edit any file. Then repeat the token and marker.`,
            model,
            `${agent.id}-d5-first`
          )
          const firstTool = initial
            .flatMap((message) => message.blocks)
            .filter((block) => block.type === 'tool-result')
            .map((block) => block.output)
            .join('\n')
          if (!firstTool.includes(first) || !firstTool.includes('D5-CWD-A')) {
            throw new Error('initial_tool_cwd_unverified')
          }
          phase = 'resume'
          await page.evaluate(
            ({ id, path }) =>
              window.api.managedAgents.update({ id, updates: { workspacePath: path } }),
            { id: agent.id, path: second }
          )
          binding = { ...binding, cwd: second }
          bindings[bindings.length - 1] = binding
          receipt.submittedTurns += 1
          save()
          const resumed = await turn(
            page,
            binding,
            'Read-only continuity check in the new working directory. Use your real terminal tool to run pwd and cat AGENTS.md. Repeat the token from the prior message. Do not edit files.',
            model,
            `${agent.id}-d5-second`
          )
          const previous = new Set(initial.map((message) => message.id))
          const fresh = resumed.filter((message) => !previous.has(message.id))
          const tools = fresh
            .flatMap((message) => message.blocks)
            .filter((block) => block.type === 'tool-result')
            .map((block) => block.output)
            .join('\n')
          const assistant = fresh
            .filter((message) => message.role === 'assistant')
            .flatMap((message) => message.blocks)
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
            .join('\n')
          const cwd = tools.includes(second) && tools.includes('D5-CWD-B')
          const context = assistant.includes(nonce)
          receipt.observations.push({
            system: agent.system,
            status: cwd && context ? 'passed' : 'continuity_unconfirmed',
            model,
            sessionHash: createHash('sha256').update(created.sessionId).digest('hex'),
            toolCwdVerified: cwd,
            contextVerified: context
          })
        } catch (error) {
          receipt.observations.push({
            system: agent.system,
            status: 'unavailable',
            phase,
            detail: error instanceof Error ? error.message.slice(0, 500) : 'unknown'
          })
          if (binding) {
            await page
              .evaluate(
                (binding) => window.api.nativeChat.abort(binding.agent, binding.sessionId, binding),
                binding
              )
              .catch(() => undefined)
          }
        }
        save()
      }
      receipt.status = receipt.observations.every((row) => row.status === 'passed')
        ? 'passed'
        : 'incomplete'
      expect(receipt.observations).toHaveLength(6)
      expect(receipt.submittedTurns).toBeLessThanOrEqual(24)
    } finally {
      receipt.cleanup = await closeOwnedRecoveryApp(app)
      save()
    }
    expect(receipt.status).toBe('passed')
  },
  1800000
)
