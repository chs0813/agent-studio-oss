/**
 * A08 fault injection for the real three-role review run.
 *
 * `--interrupt` starts the canary and kills it while the executor's provider turn is in flight, so the
 * process dies between the provider call and any terminal receipt. `--reconcile` then applies the
 * production restart reconciliation to the surviving databases and reports what the restart can and
 * cannot know. Kept as two phases in one file so one command reproduces the whole interruption.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { spawnProcess } from '../../src/shared/child-process/run-process'

import { NativeWorkflowExecutionBindingRepository } from '../../src/main/workflow-v2/native-workflow-execution-binding-repository'
import { reconcileInterruptedNativeWorkflowRuns } from '../../src/main/workflow-v2/native-workflow-restart-reconciliation'
import { OrchestrationDb } from '../../src/main/runtime/orchestration/db'
import {
  readArtifact,
  readInFlightExecutor,
  type InFlight,
  type InterruptedArtifact
} from './native-workflow-review-canary-interrupt-support'

const POLL_MS = 250
const POLL_LIMIT = 1_200

async function interrupt(directory: string): Promise<void> {
  if (process.platform === 'win32') {
    throw new Error('interrupt_canary_posix_process_group_required')
  }
  mkdirSync(directory, { recursive: true })
  const logPath = join(directory, 'interrupt-run.log')
  const child = spawnProcess({
    program: process.execPath,
    args: [
      'node_modules/jiti/lib/jiti-cli.mjs',
      'config/scripts/native-workflow-review-canary.ts',
      '--execute',
      '--directory',
      directory
    ],
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const chunks: string[] = []
  child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))
  child.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))

  // Why a holder: an assignment inside a provider callback is invisible to control-flow analysis,
  // so a bare local would be narrowed to its initial `null` and report `never`.
  const exitState: { code: number | null } = { code: null }
  child.on('exit', (code) => {
    exitState.code = code
  })
  let observed: InFlight | null = null
  let artifact: InterruptedArtifact | null = null
  let killReason = 'provider_turn_unobserved_and_exited'
  // Why wait for bytes: killing the instant a turn is dispatched proves only that a turn started.
  // The scenario under test is stronger — the artifact exists on disk and the receipt never will.
  const ARTIFACT_GRACE_MS = 90_000
  let dispatchedSince: number | null = null
  for (let attempt = 0; attempt < POLL_LIMIT; attempt += 1) {
    await delay(POLL_MS)
    observed = readInFlightExecutor(directory)
    if (observed === null) {
      if (exitState.code !== null) {
        break
      }
      continue
    }
    artifact = readArtifact(directory)
    if (artifact) {
      killReason = 'artifact_bytes_present_while_turn_in_flight'
      break
    }
    dispatchedSince ??= Date.now()
    if (Date.now() - dispatchedSince > ARTIFACT_GRACE_MS) {
      killReason = 'grace_expired_without_artifact_bytes'
      break
    }
  }
  if (observed === null) {
    // Why guarded: the child may already be gone, and a throwing kill here would lose the captured
    // output — the only evidence of why the run never reached its provider turn.
    try {
      process.kill(-child.pid!, 'SIGKILL')
    } catch {
      // The process group exited on its own; the log written below is what matters.
    }
    writeFileSync(logPath, chunks.join(''))
    const exitCode = exitState.code
    throw new Error(
      exitCode === null
        ? 'interrupt_canary_provider_turn_never_observed'
        : `interrupt_canary_exited_before_provider_turn:${exitCode}:log:${chunks.join('').slice(-800)}`
    )
  }
  const observedAt = new Date().toISOString()
  // Why the whole group: the provider CLI is a child of this process, and killing only the parent
  // would leave a turn running that the state under test claims was interrupted.
  try {
    process.kill(-child.pid!, 'SIGKILL')
  } catch {
    // Same guard as above: an exited group must not cost the run its evidence.
  }
  await delay(2_000)
  writeFileSync(logPath, chunks.join(''))
  // Why re-read after the kill: bytes the killed turn had already flushed are the artifact the
  // restart must report as unverifiable rather than claim.
  const artifactAfterKill = readArtifact(directory)
  writeFileSync(
    join(directory, 'interrupt-state.json'),
    `${JSON.stringify(
      {
        observedAt,
        inFlight: observed,
        killedProcessGroup: child.pid,
        killReason,
        artifactAtKill: artifact,
        artifactAfterKill
      },
      null,
      2
    )}\n`
  )
  console.log(
    JSON.stringify(
      { status: 'interrupted', observedAt, killReason, artifact, ...observed },
      null,
      2
    )
  )
}

function reconcile(directory: string): void {
  const db = new OrchestrationDb(join(directory, 'orchestration.sqlite'))
  try {
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    // Why the Dispatch too: the Task carries the status and the reason (updateTaskStatus projects
    // its argument onto the Task's result), while the surviving Dispatch is what proves whether a
    // provider turn had a durable home when the process died.
    const describeNode = (node: { node_id: string; native_task_id: string }) => {
      const task = db.getTask(node.native_task_id)
      const rawDispatch = db.db
        .prepare(
          `SELECT id, status, last_failure FROM dispatch_contexts
           WHERE task_id = ? ORDER BY rowid DESC LIMIT 1`
        )
        .get(node.native_task_id)
      const dispatch =
        rawDispatch === undefined
          ? undefined
          : z
              .object({
                id: z.string(),
                status: z.string(),
                last_failure: z.string().nullable()
              })
              .parse(rawDispatch)
      return {
        nodeId: node.node_id,
        nativeTaskId: node.native_task_id,
        taskStatus: task?.status ?? null,
        taskResult: task?.result ?? null,
        dispatchId: dispatch?.id ?? null,
        dispatchStatus: dispatch?.status ?? null,
        dispatchLastFailure: dispatch?.last_failure ?? null
      }
    }
    const before = bindings.list().flatMap((binding) =>
      binding.nodes.map((node) => ({
        workflowRunId: binding.workflow_run_id,
        ...describeNode(node)
      }))
    )
    const first = reconcileInterruptedNativeWorkflowRuns(db, bindings)
    const after = before.map((entry) => ({
      ...entry,
      after: describeNode({ node_id: entry.nodeId, native_task_id: entry.nativeTaskId })
    }))
    const second = reconcileInterruptedNativeWorkflowRuns(db, bindings)
    const afterSecondPass = after.map((entry) =>
      describeNode({ node_id: entry.nodeId, native_task_id: entry.nativeTaskId })
    )
    const state = {
      before,
      after,
      reconciliation: first,
      // Why re-run: a startup pass that is not idempotent would re-report or re-drive on every boot.
      secondReconciliation: second,
      afterSecondPass,
      // Why effects and not the returned id sets: the first pass acts and the second has nothing
      // left to act on, so equal returns are impossible by construction. Idempotence is the durable
      // state being identical after a second pass.
      idempotent:
        JSON.stringify(after.map((entry) => entry.after)) === JSON.stringify(afterSecondPass),
      // Why here: a crash path that promoted or delivered would be a false success, not an honest unknown.
      promotion: readPromotionState(directory)
    }
    writeFileSync(join(directory, 'reconcile-state.json'), `${JSON.stringify(state, null, 2)}\n`)
    console.log(JSON.stringify(state, null, 2))
  } finally {
    db.close()
  }
}

/**
 * The other half of honest-unknown: an interrupted run must not have promoted a contract or
 * delivered anything, and the kernel database is where either would have left a row.
 */
function readPromotionState(directory: string): unknown {
  try {
    const db = new DatabaseSync(join(directory, 'kernel.sqlite'), { readOnly: true })
    try {
      const names = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => z.object({ name: z.string() }).parse(row).name)
      const intents = names.includes('workflow_review_intents')
        ? db.prepare('SELECT intent_id, status, round FROM workflow_review_intents').all()
        : []
      const rounds = names.includes('workflow_review_rounds')
        ? db.prepare('SELECT COUNT(*) AS count FROM workflow_review_rounds').get()
        : null
      const sideTables = names
        .filter((name) => name.includes('promotion') || name.includes('delivery'))
        .map((name) => ({
          table: name,
          rows: db.prepare(`SELECT COUNT(*) AS count FROM "${name.replaceAll('"', '""')}"`).get()
        }))
      return { intents, rounds, sideTables }
    } finally {
      db.close()
    }
  } catch (error) {
    return { unavailable: error instanceof Error ? error.message : String(error) }
  }
}

function readExecutorRolloutEvidence(directory: string): unknown {
  const state = z
    .object({ inFlight: z.object({ providerSessionId: z.string().nullable() }) })
    .parse(JSON.parse(readFileSync(join(directory, 'interrupt-state.json'), 'utf8')))
  const sessionId = state.inFlight.providerSessionId
  return { sessionId, rollout: sessionId === null ? null : findRollout(sessionId) }
}

/** The turn is only honestly unknown if it really started; a missing rollout would prove nothing. */
function findRollout(
  sessionId: string
): { path: string; bytes: number; taskComplete: boolean } | null {
  const root = join(process.env.HOME ?? '', '.codex', 'sessions')
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()!
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        stack.push(join(current, entry.name))
      } else if (entry.name.includes(sessionId)) {
        const content = readFileSync(join(current, entry.name), 'utf8')
        return {
          path: join(current, entry.name),
          bytes: Buffer.byteLength(content),
          taskComplete: content.includes('"task_complete"')
        }
      }
    }
  }
  return null
}

const { values } = parseArgs({
  options: {
    interrupt: { type: 'boolean', default: false },
    reconcile: { type: 'boolean', default: false },
    rollout: { type: 'boolean', default: false },
    directory: { type: 'string' }
  }
})

const directory = values.directory ? resolve(values.directory) : null
if (!directory) {
  throw new Error('Require --directory <canary-directory>')
}
if (values.interrupt) {
  await interrupt(directory)
} else if (values.reconcile) {
  reconcile(directory)
} else if (values.rollout) {
  console.log(JSON.stringify(readExecutorRolloutEvidence(directory), null, 2))
} else {
  throw new Error('Require --interrupt, --reconcile or --rollout')
}
