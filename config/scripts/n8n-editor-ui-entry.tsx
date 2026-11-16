import React from 'react'
import { createRoot } from 'react-dom/client'
import { useAppStore } from '../../src/renderer/src/store'
import { RetainedBrowserPaneOverlayLayer } from '../../src/renderer/src/components/browser-pane/assemble-chrome/BrowserPaneOverlayLayer'
import { tabGroupBodyAnchorName } from '../../src/renderer/src/components/tab-group/tab-group-body-anchor'
import { N8nWorkflowWorkspace } from '../../src/renderer/src/components/workflow-n8n/N8nWorkflowWorkspace'
import { TooltipProvider } from '../../src/renderer/src/components/ui/tooltip'
import { WorkshopAcceptanceMount } from './n8n-workshop-ui-mount.mjs'

const workspaceId = 'n8n-editor-acceptance-workspace'
useAppStore.setState({ activeWorktreeId: workspaceId, activeView: 'workflow' })

/** Only the outer workspace context is controlled; browser creation and guest policies are original. */
function EditorAcceptance(): React.JSX.Element {
  const view = useAppStore((state) => state.activeView)
  const groupId = useAppStore((state) => state.activeGroupIdByWorktree[workspaceId])
  return (
    <main className="flex h-screen min-h-0 flex-col bg-background text-foreground">
      {Reflect.get(window, 'n8nWorkshopAcceptanceMode') === true && <WorkshopAcceptanceMount />}
      {view === 'workflow' ? (
        <N8nWorkflowWorkspace />
      ) : groupId ? (
        <div className="relative min-h-0 flex-1">
          <div
            className="absolute inset-0"
            style={{ anchorName: tabGroupBodyAnchorName(groupId) }}
          />
        </div>
      ) : null}
      <RetainedBrowserPaneOverlayLayer
        worktreeId={workspaceId}
        isWorktreeActive={view !== 'workflow'}
        mountEligible
      />
    </main>
  )
}

Object.defineProperty(window, 'n8nEditorAcceptance', {
  value: {
    state: () => {
      const state = useAppStore.getState()
      return {
        view: state.activeView,
        activeTabType: state.activeTabType,
        browserTabId: state.activeBrowserTabId,
        browserTabs: state.browserTabsByWorktree[workspaceId] ?? []
      }
    },
    returnToWorkflows: () => {
      useAppStore.getState().setActiveView('workflow')
    }
  }
})
const root = document.getElementById('root')
if (!root) {
  throw new Error('Acceptance renderer root missing')
}
createRoot(root).render(
  <TooltipProvider>
    <EditorAcceptance />
  </TooltipProvider>
)
