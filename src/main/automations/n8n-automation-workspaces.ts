import { createHash } from 'node:crypto'
import type { Automation, AutomationRun } from '../../shared/automations-types'
import type { NativeSessionPreparation } from '../../shared/native-session-preparation'
import type { AutomationRunTargetResult } from './run-target-resolution'
import { buildNativeAutomationWorktreeCreateArgs } from './headless-workspace-create'
import { allocateStudioTaskWorktree } from '../studio-workspaces/studio-task-worktree-allocation'
import {
  n8nReviewTaskWorkspaceServices,
  type N8nReviewTaskWorkspaceRuntime
} from '../workflow-n8n/n8n-review-task-worktree-owner'

type Workspace = NonNullable<NativeSessionPreparation['executionWorkspace']>

/** Workspace selection is frozen by the run; the original execution runtime owns creation and setup. */
export function createN8nAutomationWorkspaceOwner(
  runtime: N8nReviewTaskWorkspaceRuntime,
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
) {
  const { resolveExecutionWorkspace, waitForExecutionWorkspaceSetup } =
    n8nReviewTaskWorkspaceServices(runtime)
  if (!resolveExecutionWorkspace || !waitForExecutionWorkspaceSetup) {
    throw new Error('n8n_automation_workspace_runtime_unavailable')
  }
  return {
    waitForSetup: waitForExecutionWorkspaceSetup,
    workspace: async (automation: Automation, run: AutomationRun, existing?: Workspace) => {
      const target = resolveTarget(automation)
      if (!target.ok) {
        throw new Error(target.error)
      }
      // A remote SSH execution cannot be reinterpreted by this process's local provider adapter.
      if (automation.executionTargetType === 'ssh') {
        throw new Error('n8n_automation_workspace_remote_unsupported')
      }
      if (existing) {
        return resolveExecutionWorkspace(existing.workspaceId)
      }
      if (automation.workspaceMode === 'existing') {
        if (!automation.workspaceId) {
          throw new Error('n8n_automation_workspace_required')
        }
        return resolveExecutionWorkspace(automation.workspaceId)
      }
      const digest = createHash('sha256').update(run.id).digest('hex').slice(0, 24)
      const selection = run.nativePreparation?.selection
      if (!selection) {
        throw new Error('n8n_automation_workspace_selection_missing')
      }
      const marker = JSON.stringify({ studioAutomationRun: run.id, selection })
      const worktree = await allocateStudioTaskWorktree(
        runtime,
        {
          ...buildNativeAutomationWorktreeCreateArgs({ automation, run, repo: target.repo }),
          branchNameOverride: `codex/studio-auto-${digest}`,
          branchNameConflictPolicy: 'error',
          comment: marker,
          observeSetupCompletion: true,
          awaitTerminalProvisioning: true
        },
        target.repo.id,
        {
          conflict: 'n8n_automation_worktree_conflict',
          catalog: 'n8n_automation_worktree_catalog_unverifiable'
        }
      )
      return resolveExecutionWorkspace(worktree.id)
    }
  }
}
