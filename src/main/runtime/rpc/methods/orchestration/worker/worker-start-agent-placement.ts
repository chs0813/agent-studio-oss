/**
 * Where a worker's agent comes from: a worktree this start creates, a new terminal in an existing
 * worktree, or the terminal the caller passed.
 */

import type { AgentLaunchPreferences } from '../../../../../../shared/agent-session-host-authority'
import type { TuiAgent } from '../../../../../../shared/tui-agent'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { OrchestrationDb } from '../../../../orchestration/db'
import type { WorkerStartInput } from './worker-start-schema'
import {
  createExistingWorktreeWorkerTerminal,
  type WorkerEffect,
  type WorkerSetupReceipt
} from './worker-topology'
import { createWorkerWorktree } from './worker-worktree-creation'

/** Only what the placement itself reads. The runtime's own worktree accessors are untyped, so
 *  naming the two fields keeps `any` out of this module's unions. */
type PlacedWorktree = { id: string; repoId: string }

export type WorkerAgentPlacement = {
  worktree: PlacedWorktree
  terminalHandle: string
  setupReceipt: WorkerSetupReceipt
  warning?: string
}

type WorkerAgentPlacementArgs = {
  runtime: OrcaRuntimeService
  db: OrchestrationDb
  dispatchId: string
  taskId: string
  params: WorkerStartInput
  requestedWorktree: string
  /** The coordinator's worktree, present only when this start creates one. */
  creationWorktree: PlacedWorktree | undefined
  /** The already-resolved placement, present only when this start does not create one. */
  resolvedWorktree: PlacedWorktree | undefined
  agent: TuiAgent | undefined
  launchPreferences: AgentLaunchPreferences | undefined
  effects: WorkerEffect[]
  /** Attributes a throw to the step that was running, the way the caller's own stages do. */
  onStage: (stage: string) => void
}

/** The setup receipt for a placement that creates no worktree, and the one a start reports if it
 *  fails before a placement exists. */
export const EXISTING_WORKTREE_SETUP: WorkerSetupReceipt = {
  requested: 'not_applicable',
  effective: 'not_applicable',
  source: 'existing_worktree',
  hookFound: false,
  startupPolicy: 'start-immediately',
  state: 'not_applicable'
}

export async function placeWorkerAgent(
  args: WorkerAgentPlacementArgs
): Promise<WorkerAgentPlacement> {
  if (args.creationWorktree) {
    return placeInCreatedWorktree(args, args.creationWorktree)
  }
  const worktree = requireWorktree(args.resolvedWorktree)
  if (args.params.terminal) {
    args.effects.push({
      kind: 'terminal',
      role: 'agent',
      action: 'reused',
      id: args.params.terminal
    })
    return {
      worktree,
      terminalHandle: args.params.terminal,
      setupReceipt: EXISTING_WORKTREE_SETUP
    }
  }
  return {
    worktree,
    ...(await createWorkerAgentTerminal(args, worktree.id)),
    setupReceipt: EXISTING_WORKTREE_SETUP
  }
}

async function placeInCreatedWorktree(
  args: WorkerAgentPlacementArgs,
  coordinatorWorktree: PlacedWorktree
): Promise<WorkerAgentPlacement> {
  args.onStage('worktree_create')
  const created = await createWorkerWorktree({
    runtime: args.runtime,
    db: args.db,
    dispatchId: args.dispatchId,
    requestedWorktree: args.requestedWorktree,
    coordinatorWorktree,
    params: args.params,
    agent: args.agent as TuiAgent,
    ...(args.launchPreferences ? { launchPreferences: args.launchPreferences } : {}),
    effects: args.effects
  })
  return {
    worktree: requireWorktree(created.worktree),
    terminalHandle: created.terminalHandle,
    setupReceipt: created.setupReceipt
  }
}

/** A new agent terminal in a worktree that already exists. */
async function createWorkerAgentTerminal(
  args: WorkerAgentPlacementArgs,
  worktreeId: string
): Promise<Pick<WorkerAgentPlacement, 'terminalHandle' | 'warning'>> {
  args.db.recordWorkerStage({
    dispatchId: args.dispatchId,
    stage: 'terminal_creating',
    worktreeId,
    effects: args.effects
  })
  const terminal = await createExistingWorktreeWorkerTerminal({
    runtime: args.runtime,
    worktreeId,
    agent: args.agent as TuiAgent,
    ...(args.launchPreferences ? { launchPreferences: args.launchPreferences } : {}),
    taskId: args.taskId,
    effects: args.effects
  })
  return {
    terminalHandle: terminal.handle,
    ...(terminal.warning ? { warning: terminal.warning } : {})
  }
}

function requireWorktree(worktree: PlacedWorktree | undefined): PlacedWorktree {
  if (!worktree) {
    throw new Error('Worker topology did not resolve a worktree.')
  }
  return worktree
}
