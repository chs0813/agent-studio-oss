import { useAppStore } from '@/store'
import {
  WORKFLOW_N8N_ENTRY_ID,
  WORKFLOW_RETAINED_RUN_ENTRY_ID,
  WORKFLOW_STUDIO_ENTRY_ID,
  resolveActiveLeftSubmenu
} from '@/app-shell/left-submenu'
import { N8nWorkflowWorkspace } from '../workflow-n8n/N8nWorkflowWorkspace'
import { WorkflowLegacyHistoryPanel } from './WorkflowLegacyHistoryPanel'
import { StudioWorkflowWorkspace } from './StudioWorkflowWorkspace'

/** Linked runs retain their original owner; Studio owns new method authoring. */
export default function WorkflowWorkspacePage(): React.JSX.Element {
  const setSelectedEntry = useAppStore((state) => state.setSelectedLeftSubmenuId)
  const selectedId = useAppStore((state) => state.selectedLeftSubmenuId)
  const pendingWorkflowRunId = useAppStore((state) => state.pendingWorkflowRunId)
  const active = resolveActiveLeftSubmenu({
    activeView: 'workflow',
    selectedId,
    pendingWorkflowRunId
  })
  // Why the fallback is spelled out rather than trusted from the resolver: `resolveActiveLeftSubmenu`
  // is typed to return `null` when the view declares no sub-menu, and a workspace column that
  // rendered nothing on that branch would be a blank page instead of a visible mistake.
  const selectedEntryId = active?.selected?.id ?? WORKFLOW_STUDIO_ENTRY_ID

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="workflow-workspace-page"
      // Why the routing decision is published rather than left to be inferred from the child: each
      // engine draws its own marker only in its *ready* state — an unconfigured n8n renders an
      // integration card instead — so "which engine did this column choose" and "is that engine
      // connected" would be the same measurement. They are different questions, and the first one
      // is this page's whole job.
      data-workflow-engine={selectedEntryId}
    >
      {selectedEntryId === WORKFLOW_N8N_ENTRY_ID ? (
        <N8nWorkflowWorkspace onCreateMethod={() => setSelectedEntry(WORKFLOW_STUDIO_ENTRY_ID)} />
      ) : selectedEntryId === WORKFLOW_RETAINED_RUN_ENTRY_ID ? (
        <WorkflowLegacyHistoryPanel />
      ) : (
        <StudioWorkflowWorkspace />
      )}
    </div>
  )
}
