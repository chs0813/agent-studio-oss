import {
  WorktreeSetupExecutionSchema,
  type WorktreeSetupExecution
} from '../../shared/worktree/setup-execution'
import type { CreateWorktreeResult } from '../../shared/worktree/create-types'
import { withTimeout } from '../../shared/promise-timeout-fallback'
import type { RuntimeStore } from './runtime-store-contract'
import { writeWorktreeMetaForHost } from '../persistence/host-qualified-worktree-meta'

export type WorktreeSetupReadinessOwner = {
  read(worktreeId: string): WorktreeSetupExecution | undefined
  write(worktreeId: string, execution: WorktreeSetupExecution | undefined): void
  wait(
    handle: string,
    options?: { completionToken?: string; worktreeId?: string }
  ): Promise<{ exitCode: number | null }>
}
const observations = new WeakMap<WorktreeSetupReadinessOwner, Map<string, Promise<void>>>()

export function createWorktreeSetupReadinessOwner(args: {
  store(): RuntimeStore
  wait: WorktreeSetupReadinessOwner['wait']
  changed(worktreeId: string): void
}): WorktreeSetupReadinessOwner {
  return {
    read(id) {
      const store = args.store()
      const meta = store.getWorktreeMetaForHost
        ? store.getWorktreeMetaForHost(id, 'local')
        : store.getWorktreeMeta(id)
      return meta?.setupExecution === undefined
        ? undefined
        : WorktreeSetupExecutionSchema.parse(meta.setupExecution)
    },
    write(id, setupExecution) {
      const store = args.store()
      writeWorktreeMetaForHost(store, id, 'local', { setupExecution })
      store.flushOrThrow?.()
      args.changed(id)
    },
    wait: args.wait
  }
}

function observe(
  owner: WorktreeSetupReadinessOwner,
  id: string,
  execution: WorktreeSetupExecution
) {
  let pending = observations.get(owner)
  if (!pending) {
    pending = new Map()
    observations.set(owner, pending)
  }
  const key = JSON.stringify([id, execution.terminalHandle, execution.completionToken])
  const existing = pending.get(key)
  if (existing) {
    return existing
  }
  const settle = (outcome: WorktreeSetupExecution) => {
    const current = owner.read(id)
    if (
      current?.terminalHandle === execution.terminalHandle &&
      current?.completionToken === execution.completionToken
    ) {
      owner.write(id, outcome)
    }
  }
  const promise = owner
    .wait(execution.terminalHandle!, {
      worktreeId: id,
      ...(execution.completionToken ? { completionToken: execution.completionToken } : {})
    })
    .then(
      ({ exitCode }) => settle({ ...execution, state: 'exited', exitCode }),
      () => settle({ ...execution, state: 'unverifiable' })
    )
    .finally(() => {
      pending.delete(key)
    })
  pending.set(key, promise)
  return promise
}

/** Persist the original terminal receipt so a lost create response cannot bypass setup. */
export function observeRuntimeWorktreeSetup(
  owner: WorktreeSetupReadinessOwner,
  id: string,
  receipt: NonNullable<CreateWorktreeResult['setupReceipt']>,
  completionToken?: string
): void {
  if (receipt.state === 'not_configured' || receipt.state === 'skipped') {
    owner.write(id, undefined)
    return
  }
  const execution: WorktreeSetupExecution = {
    startupPolicy: receipt.startupPolicy,
    state: receipt.state === 'running' && receipt.terminalHandle ? 'live' : 'unverifiable',
    ...(receipt.terminalHandle ? { terminalHandle: receipt.terminalHandle } : {}),
    ...(completionToken ? { completionToken } : {})
  }
  owner.write(id, execution)
  if (execution.terminalHandle && execution.state === 'live') {
    void observe(owner, id, execution).catch(() => {
      /* Readiness revalidates persistence before accepting a successful exit. */
    })
  }
}

export async function awaitRuntimeWorktreeSetupReady(
  owner: WorktreeSetupReadinessOwner,
  id: string,
  timeoutMs = 10_000
): Promise<void> {
  let execution = owner.read(id)
  if (!execution || execution.startupPolicy === 'start-immediately') {
    return
  }
  if (execution.state !== 'exited' && execution.terminalHandle) {
    const outcome = await withTimeout<{ done: boolean; error?: unknown }>(
      observe(owner, id, execution).then(
        () => ({ done: true }),
        (error) => ({ done: true, error })
      ),
      timeoutMs,
      { done: false }
    )
    if (!outcome.done) {
      throw new Error('worktree_setup_pending')
    }
    if ('error' in outcome) {
      throw outcome.error
    }
    execution = owner.read(id)
  }
  if (execution?.state !== 'exited' || execution.exitCode == null) {
    throw new Error('worktree_setup_unverifiable')
  }
  if (execution.exitCode !== 0) {
    throw new Error('worktree_setup_failed')
  }
  owner.write(id, execution)
}

export function resolveRuntimeWorktreeSetupReceipt(args: {
  requested: 'run' | 'skip' | 'inherit'
  hookFound: boolean
  shouldRunSetup: boolean
  startupPolicy: 'wait-for-setup' | 'start-immediately'
  didSpawnSetup: boolean
  didStartInProcessSetupHook: boolean
  setupTerminalHandle: string | null
}): NonNullable<CreateWorktreeResult['setupReceipt']> {
  return {
    requested: args.requested,
    hookFound: args.hookFound,
    startupPolicy: args.startupPolicy,
    state: !args.hookFound
      ? 'not_configured'
      : args.requested === 'skip' || !args.shouldRunSetup
        ? 'skipped'
        : args.didSpawnSetup || args.didStartInProcessSetupHook
          ? 'running'
          : 'spawn_failed',
    ...(args.setupTerminalHandle ? { terminalHandle: args.setupTerminalHandle } : {})
  }
}
