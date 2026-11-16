import { lazy } from 'react'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import {
  AgentSessionSessionPane,
  DEFAULT_AGENT_SESSION_SPACING
} from '@/components/sessions/AgentSessionDirectory'
import RoomWorkspacePage from '@/components/rooms/RoomWorkspacePage'
import { ManagedAgentDirectoryPage } from '@/components/sessions/ManagedAgentDirectoryPage'
import { SuperFactoryPage } from '@/components/factory/SuperFactoryPage'
import {
  requestStudioKnowledgeApproval,
  studioKnowledgeProvider
} from './studio-knowledge-approval-callback'

// Lazy: the chat pulls in the Markdown renderer, which stays off the boot graph.
const AgentChatSurface = lazy(() =>
  import('./AgentChatSurface').then((module) => ({ default: module.AgentChatSurface }))
)
const StudioDashboardPage = lazy(() => import('../studio-ops/StudioDashboardPage'))
const StudioDataPage = lazy(() =>
  import('../studio-data-pages/StudioDataPage').then((module) => ({
    default: module.StudioDataPage
  }))
)
const StudioEaselWorkbench = lazy(() => import('../factory/StudioEaselWorkbench'))
const StudioExternalAgentsPage = lazy(() => import('./StudioExternalAgentsPage'))

export function AgentChatCollection({
  embedded = false
}: {
  embedded?: boolean
}): React.JSX.Element {
  const selectedSystem = useAppStore((state) => state.agentChatSystem)
  const setSelectedSystem = useAppStore((state) => state.setAgentChatSystem)

  return (
    <AgentSessionSessionPane
      open
      embedded={embedded}
      selectedSystem={selectedSystem}
      spacing={DEFAULT_AGENT_SESSION_SPACING}
      onSelectSystem={setSelectedSystem}
    />
  )
}

export default function ProjectExtensionWorkspace(): React.JSX.Element | null {
  const activeProjectExtension = useAppStore((state) => state.activeProjectExtension)
  const selectedTabId = useAppStore((state) => state.agentChatTabId)
  const selectedSession = useAppStore((state) => state.agentChatSession)
  if (activeProjectExtension === null) {
    return null
  }
  if (activeProjectExtension === 'studio-dashboard') {
    return <StudioDashboardPage />
  }
  if (
    activeProjectExtension === 'studio-knowledge' ||
    activeProjectExtension === 'studio-files' ||
    activeProjectExtension === 'studio-subscriptions' ||
    activeProjectExtension === 'studio-tools'
  ) {
    return (
      <StudioDataPage
        pageId={activeProjectExtension}
        onRequestKnowledgeApproval={requestStudioKnowledgeApproval}
        knowledgeProvider={studioKnowledgeProvider}
      />
    )
  }
  if (activeProjectExtension === 'studio-easel') {
    return <StudioEaselWorkbench />
  }
  if (activeProjectExtension === 'studio-external-agents') {
    return <StudioExternalAgentsPage />
  }
  if (activeProjectExtension === 'agent-chats') {
    if (selectedSession) {
      return <AgentChatSurface tab={selectedSession} />
    }
    return selectedTabId ? null : (
      <div
        className="flex flex-1 items-center justify-center border-l text-sm text-muted-foreground"
        data-agent-chat-empty
      >
        {translate(
          'agentStudio.agentChatEmpty',
          'Select a session on the left to view its messages'
        )}
      </div>
    )
  }
  if (activeProjectExtension === 'rooms') {
    // The Room list is the collection column, which the shell mounts from the navigation's
    // selection. What is left for this surface is the conversation of the Room that list selected.
    return <RoomWorkspacePage />
  }
  if (activeProjectExtension === 'agent-directory') {
    return <ManagedAgentDirectoryPage />
  }
  if (activeProjectExtension === 'super-factory') {
    return <SuperFactoryPage />
  }
  return null
}
