import { isAgentChatSurface } from '../../../../shared/ui-chrome-types'
import { Suspense } from 'react'
import { lazyWithRetry as lazy } from '@/lib/lazy-with-retry'
import type { ActiveRightSidebarTab } from '@/store/slices/editor'
import { isPluginPanelTabKey } from '../../../../shared/plugins/plugin-manifest'
import { BusinessToolContextGate } from './BusinessToolContextGate'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { BusinessDetailsTarget } from '@/app-shell/business-details-slot'
import { AgentChatSidebar } from './AgentChatSidebar'

const FileExplorer = lazy(() => import('./FileExplorer'))
const SourceControl = lazy(() => import('./SourceControl'))
const ChecksPanel = lazy(() => import('./ChecksPanel'))
const PortsPanel = lazy(() => import('./PortsPanel'))
const FolderWorkspaceWorktreesPanel = lazy(() => import('./FolderWorkspaceWorktreesPanel'))
const FolderWorkspacePrChecksPanel = lazy(() => import('./FolderWorkspacePrChecksPanel'))
const PluginPanel = lazy(() => import('./PluginPanel'))

type RightSidebarPanelContentProps = {
  effectiveTab: ActiveRightSidebarTab
  rightSidebarOpen: boolean
}

export function RightSidebarPanelContent({
  effectiveTab,
  rightSidebarOpen
}: RightSidebarPanelContentProps): React.JSX.Element {
  const openProjectExtension = useAppStore((state) => state.openProjectExtension)
  const agentChatActive = useAppStore((state) => isAgentChatSurface(state.activeProjectExtension))
  const businessDetailsActive = useAppStore(
    (state) => state.activeProjectExtension === 'rooms' || state.activeView === 'workflow'
  )
  if (businessDetailsActive) {
    return <BusinessDetailsTarget />
  }
  // A private chat has no project tool context of its own; its sidebar is about the Agent.
  if (agentChatActive) {
    return <AgentChatSidebar />
  }
  if (effectiveTab === 'vault') {
    return (
      <div className="p-4" data-unified-session-directory-link>
        <Button variant="outline" onClick={() => openProjectExtension('agent-chats')}>
          {translate('agentStudio.tools.openSessionDirectory', 'Open Agent chats')}
        </Button>
      </div>
    )
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-sleek">
      <BusinessToolContextGate>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={null}>
            {effectiveTab === 'explorer' && <FileExplorer />}
            {effectiveTab === 'source-control' && <SourceControl />}
            {effectiveTab === 'checks' && <ChecksPanel />}
            {/* Why: SSH port forwarding still depends on the raw ports.detect data,
            which the workspace-scoped status bar popover intentionally does not
            expose. Keep this panel reachable only for SSH worktrees. */}
            {effectiveTab === 'ports' && (
              <PortsPanel isVisible={rightSidebarOpen && effectiveTab === 'ports'} />
            )}
            {effectiveTab === 'workspaces' && <FolderWorkspaceWorktreesPanel />}
            {effectiveTab === 'pr-checks' && (
              <FolderWorkspacePrChecksPanel
                isVisible={rightSidebarOpen && effectiveTab === 'pr-checks'}
              />
            )}
            {/* Plugin-contributed tabs route by key prefix; the panel itself
            handles plugins that have since been uninstalled or disabled.
            Why key: switching plugin tabs must remount the sandboxed iframe —
            a reused frame could keep posting messages while the bridge is
            rebound under the next plugin's identity. */}
            {isPluginPanelTabKey(effectiveTab) && (
              <PluginPanel key={effectiveTab} tabKey={effectiveTab} />
            )}
          </Suspense>
        </div>
      </BusinessToolContextGate>
    </div>
  )
}
