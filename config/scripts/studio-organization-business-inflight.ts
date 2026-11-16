import { DatabaseSync } from 'node:sqlite'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { z } from 'zod'
import { asRecord } from '../../src/main/ai-vault/session-scanner-values'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { businessExecutorReceiptPrompt } from './studio-organization-business-role-prompt'
import {
  ownedDescendants,
  waitForOriginalCodexCompletion,
  waitForOriginalHermesCompletion
} from './studio-native-recovery-probe'

const ExecutionSchema = z.object({ id: z.string(), status: z.string(), data: z.unknown() })
const ItemSchema = z.object({
  id: z.string(),
  idempotencyKey: z.string(),
  status: z.string(),
  text: z.string(),
  turnId: z.string().optional(),
  binding: z.object({ agent: z.string(), sessionId: z.string(), managedAgentId: z.string() })
})

type Engine = {
  read: (id?: string) => unknown
  stop: () => Promise<void>
  start: () => Promise<void>
}

/** Only the bounded diagnostic fields emitted by the admission owner are retained. */
export function recordNativeAdmissionDiagnostics(app: ElectronApplication, directory: string) {
  let pending = ''
  app.process().stderr?.on('data', (chunk: Buffer) => {
    const lines = `${pending}${chunk.toString()}`.split('\n')
    pending = (lines.pop() ?? '').slice(-8192)
    for (const line of lines) {
      const prefix = '[n8n.review.admission] '
      if (line.startsWith(prefix)) {
        appendFileSync(
          join(directory, 'native-admission-diagnostics.jsonl'),
          `${line.slice(prefix.length)}\n`,
          { mode: 0o600 }
        )
      }
    }
  })
}

function originalExecutorItem(profile: string, data: unknown) {
  const result = asRecord(asRecord(data)?.resultData)
  if (result?.lastNodeExecuted !== 'Executor: Await native receipt') {
    return null
  }
  const executions = asRecord(result.runData)?.['Executor: Submit native task']
  const latest = Array.isArray(executions) ? asRecord(executions.at(-1)) : null
  const main = asRecord(latest?.data)?.main
  const items = Array.isArray(main) && Array.isArray(main[0]) ? main[0] : []
  const id = asRecord(asRecord(items[0])?.json)?.item
  const accepted = z.object({ id: z.string() }).safeParse(id)
  if (!accepted.success) {
    return null
  }
  const db = new DatabaseSync(join(profile, 'native-chat-message-queue.sqlite'), { readOnly: true })
  try {
    const row = z
      .object({ item_json: z.string() })
      .parse(
        db
          .prepare('SELECT item_json FROM native_chat_queue_items WHERE item_id = ?')
          .get(accepted.data.id)
      )
    return ItemSchema.parse(JSON.parse(row.item_json))
  } finally {
    db.close()
  }
}

/** The original n8n wait and native receipt survive; no workflow trigger, task retry or DB write. */
export async function acceptInflightBusinessRestart(input: {
  app: ElectronApplication
  page: Page
  engine: Engine
  profile: string
  directory: string
  workspace: string
  executorId: string
  executorProvider?: 'codex' | 'hermes'
  hermesProfile?: string
  setApp: (app: ElectronApplication | undefined) => void
}) {
  if (process.platform === 'win32') {
    throw new Error('The opt-in main-process loss probe requires POSIX signals')
  }
  const evidence: Record<string, unknown> = { status: 'running', stages: [] }
  const stages: string[] = []
  const save = (stage: string) => {
    stages.push(stage)
    writeFileSync(
      join(input.directory, 'inflight-receipt.json'),
      JSON.stringify({ ...evidence, stages }, null, 2)
    )
  }
  const deadline = Date.now() + 900000
  const executorProvider = input.executorProvider ?? 'codex'
  let candidate: { executionId: string; item: z.infer<typeof ItemSchema> } | undefined
  let lastStatus = 'not_created'
  while (Date.now() < deadline) {
    try {
      const execution = ExecutionSchema.parse(input.engine.read())
      lastStatus = execution.status
      if (execution.status === 'waiting') {
        const item = originalExecutorItem(input.profile, execution.data)
        if (
          item?.turnId &&
          item.binding.agent === executorProvider &&
          item.binding.managedAgentId === input.executorId &&
          ['submitted', 'working'].includes(item.status) &&
          existsSync(join(input.workspace, 'role_names.py'))
        ) {
          candidate = { executionId: execution.id, item }
          break
        }
      }
    } catch {
      // The first execution/node may not have been persisted yet.
    }
    if (['error', 'success', 'canceled'].includes(lastStatus)) {
      throw new Error(`Original n8n execution ended before the inflight probe: ${lastStatus}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (!candidate?.item.turnId) {
    throw new Error(
      `No durable n8n wait with a live original ${executorProvider} turn: ${lastStatus}`
    )
  }
  const { executionId, item } = candidate
  const turnId = item.turnId
  if (!turnId) {
    throw new Error('Original executor turn missing')
  }
  Object.assign(evidence, {
    executionId,
    executorProvider,
    itemId: item.id,
    requestKey: item.idempotencyKey,
    sessionId: item.binding.sessionId,
    turnId
  })
  save('original-engine-wait-and-live-provider-turn-observed')
  const pageBeforePause = await input.app.firstWindow()
  const originalContext = await pageBeforePause.evaluate(async () => ({
    agents: await window.api.managedAgents.list(),
    directory: await window.api.managedAgents.getDirectory()
  }))
  const originalPrompt = businessExecutorReceiptPrompt(item.binding, item.text, {
    getManagedAgentInstances: () => originalContext.agents,
    getManagedAgentDirectory: () => originalContext.directory,
    recordManagedAgentTemplateApplication: () => {
      throw new Error('Receipt probe must not record roles')
    }
  })
  const pid = input.app.process().pid
  if (!pid) {
    throw new Error('Owned main process PID unavailable')
  }
  const descendants = ownedDescendants(pid)
  let stopped = false
  try {
    await input.engine.stop()
    const waiting = ExecutionSchema.parse(input.engine.read(executionId))
    if (waiting.status !== 'waiting') {
      throw new Error(`n8n did not preserve original waiting execution: ${waiting.status}`)
    }
    save('original-engine-stopped-with-wait-persisted')
    process.kill(pid, 'SIGSTOP')
    stopped = true
    if (executorProvider === 'hermes') {
      const profile = z.string().min(1).parse(input.hermesProfile)
      const receipt = await waitForOriginalHermesCompletion(
        item.binding.sessionId,
        turnId,
        originalPrompt,
        profile,
        900000
      )
      evidence.originalUserRowId = receipt.userRowId
      evidence.originalAssistantRowId = receipt.assistantRowId
      evidence.nativeTurnCleanupComplete = true
    } else {
      await waitForOriginalCodexCompletion(item.binding.sessionId, turnId, 900000)
    }
    save('original-provider-terminal-persisted-while-main-stopped')
    process.kill(pid, 'SIGKILL')
    stopped = false
    input.setApp(undefined)
    for (const child of descendants) {
      try {
        process.kill(child, 'SIGKILL')
      } catch {}
    }
    const app = await launchBackgroundBusinessApp(input.profile)
    recordNativeAdmissionDiagnostics(app, input.directory)
    input.setApp(app)
    const page = await app.firstWindow()
    await page.waitForFunction(() => Boolean(window.api?.n8nNativeHost))
    await page.waitForFunction(async () => (await window.api.n8nNativeHost.getStatus()).running)
    const host = await page.evaluate(() => window.api.n8nNativeHost.getStatus())
    if (!host.running) {
      throw new Error('Original native host did not restart from saved configuration')
    }
    if (
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((window) => window.isVisible())
      )
    ) {
      throw new Error('Restarted acceptance window became visible')
    }
    save('original-studio-profile-and-native-host-restarted')
    await input.engine.start()
    evidence.status = 'restarted'
    save('original-engine-restarted-without-retrigger')
    return { app, page, executionId, itemId: item.id, sessionId: item.binding.sessionId, turnId }
  } catch (error) {
    evidence.status = 'failed'
    evidence.error = error instanceof Error ? error.message : String(error)
    save('failed')
    throw error
  } finally {
    if (stopped) {
      try {
        process.kill(pid, 'SIGCONT')
      } catch {}
    }
  }
}
