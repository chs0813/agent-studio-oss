import { selectRuntimeEvent } from '../studio-ops/runtime-event-navigation'
import { useEffect, useState, type ReactNode } from 'react'
import {
  Activity,
  BookOpen,
  Bot,
  Briefcase,
  Building2,
  CalendarCheck,
  ChevronRight,
  FileText,
  FolderOpen,
  Gauge,
  Inbox,
  LayoutDashboard,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Network,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
  type LucideIcon
} from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store'
import { AgentSessionSystemList } from '../sessions/AgentSessionSystemList'
import { DEFAULT_AGENT_SESSION_SPACING } from '../sessions/agent-session-directory-helpers'
import { useManagedAgentDirectory } from '../sessions/managed-agent-directory-context'
import { StudioNavigationSection } from './StudioNavigationSection'
import { StudioNavigationButton } from './StudioNavigationButton'
import { useStudioPendingActions } from '../studio-ops/use-studio-pending-actions'
import type { AgentDirectoryView, StudioDashboardView } from '../../../../shared/ui-chrome-types'

function countBadge(count: number): ReactNode {
  if (count <= 0) {
    return undefined
  }
  return (
    <span className="shrink-0 rounded-full bg-worktree-sidebar-foreground/10 px-1.5 py-px text-[10px] tabular-nums">
      {count}
    </span>
  )
}

export function ProjectExtensionNav({
  dashboard,
  work,
  venue,
  workHasDot = false
}: {
  dashboard?: ReactNode
  work?: ReactNode
  venue?: ReactNode
  workHasDot?: boolean
}): React.JSX.Element {
  const activeProjectExtension = useAppStore((state) => state.activeProjectExtension)
  const activeView = useAppStore((state) => state.activeView)
  const openProjectExtension = useAppStore((state) => state.openProjectExtension)
  const selectedSystem = useAppStore((state) => state.agentChatSystem)
  const setSelectedSystem = useAppStore((state) => state.setAgentChatSystem)
  const directoryView = useAppStore((state) => state.agentDirectoryView)
  const setDirectoryView = useAppStore((state) => state.setAgentDirectoryView)
  const dashboardView = useAppStore((state) => state.studioDashboardView)
  const setDashboardView = useAppStore((state) => state.setStudioDashboardView)
  const openAutomationsPage = useAppStore((state) => state.openAutomationsPage)
  const [chatsExpanded, setChatsExpanded] = useState(activeProjectExtension === 'agent-chats')
  const directory = useManagedAgentDirectory()
  const roomDirectoryMode = useAppStore((state) => state.roomDirectoryMode)
  const openRoomDirectory = useAppStore((state) => state.openRoomDirectory)
  const [alertCount, setAlertCount] = useState(0)
  const pending = useStudioPendingActions()
  useEffect(() => {
    let active = true
    let revised = false
    const api = window.api.studioDashboard
    const unsubscribe = api.onChanged((update) => {
      if (update.changed.alerts) {
        revised = true
        setAlertCount(update.changed.alerts.length)
      }
    })
    void api
      .getSnapshot()
      .then((snapshot) => {
        if (active && !revised) {
          setAlertCount(snapshot.alerts.length)
        }
      })
      .catch(() => {})
    const open = api.onOpenEvent((id) => {
      selectRuntimeEvent(id)
      setDashboardView('events')
      openProjectExtension('studio-dashboard')
    })
    return () => {
      active = false
      unsubscribe()
      open()
    }
  }, [openProjectExtension, setDashboardView])

  const dashboardActive = activeView === 'terminal' && activeProjectExtension === 'studio-dashboard'
  const cockpitActive = dashboardActive && dashboardView !== 'tickets'
  const directoryActive =
    activeView === 'terminal' &&
    (activeProjectExtension === 'agent-directory' ||
      activeProjectExtension === 'studio-external-agents')
  const communicationActive =
    activeView === 'terminal' &&
    (activeProjectExtension === 'agent-chats' || activeProjectExtension === 'rooms')
  function openDashboard(view: StudioDashboardView): void {
    setDashboardView(view)
    openProjectExtension('studio-dashboard')
  }
  function openDirectory(view: AgentDirectoryView): void {
    setDirectoryView(view)
    openProjectExtension('agent-directory')
  }
  const cockpitEntries: { view: StudioDashboardView; label: string; icon: LucideIcon }[] = [
    { view: 'overview', label: translate('agentStudio.dashboard.title', '仪表台'), icon: LayoutDashboard },
    { view: 'pending', label: translate('agentStudio.navigation.pending', '待我处理'), icon: Inbox },
    { view: 'daily', label: translate('agentStudio.navigation.daily', '自治日报'), icon: FileText },
    { view: 'events', label: translate('agentStudio.navigation.events', '事件流'), icon: Activity }
  ]
  const organizationEntries: { view: AgentDirectoryView; label: string; icon: LucideIcon }[] = [
    { view: 'graph', label: translate('agentStudio.navigation.structure', '组织架构'), icon: Network },
    { view: 'list', label: translate('agentStudio.navigation.directory', '通讯录'), icon: Users },
    { view: 'roles', label: translate('agentStudio.navigation.roles', '角色库'), icon: ShieldCheck }
  ]
  const cockpitHasDot = alertCount > 0 || pending.items.length > 0

  return (
    <div className="flex flex-col gap-0.5" data-testid="project-extension-nav">
      <StudioNavigationSection
        label={translate('agentStudio.navigation.cockpit', '驾驶舱')}
        icon={Gauge}
        active={cockpitActive}
        hasDot={cockpitHasDot}
      >
        {cockpitEntries.map(({ view, label, icon }) => {
          const itemCount =
            view === 'events' ? alertCount : view === 'pending' ? pending.items.length : 0
          return (
            <StudioNavigationButton
              key={view}
              icon={icon}
              label={label}
              badge={countBadge(itemCount)}
              compactDot={itemCount > 0}
              extension="studio-dashboard"
              active={cockpitActive && dashboardView === view}
              onClick={() => openDashboard(view)}
            />
          )
        })}
        {dashboard}
      </StudioNavigationSection>
      <StudioNavigationSection
        label={translate('agentStudio.navigation.organization', '组织')}
        icon={Building2}
        active={directoryActive}
      >
        {organizationEntries.map(({ view, label, icon }) => (
          <StudioNavigationButton
            key={view}
            icon={icon}
            label={label}
            extension="agent-directory"
            active={directoryActive && directoryView === view}
            disabled={Boolean(
              directory &&
              (directory.organizationEditing ||
                (view !== 'list' &&
                  (!directory.governance.snapshot || directory.registry.registryLoading)))
            )}
            onClick={() => openDirectory(view)}
          />
        ))}
        <StudioNavigationButton
          icon={CalendarCheck}
          label={translate('agentStudio.navigation.departmentRoutines', '部门例行')}
          onClick={openAutomationsPage}
        />
        <StudioNavigationButton
          icon={Bot}
          label={translate('agentStudio.externalAgent.title', '外部 Agent')}
          extension="studio-external-agents"
          active={activeProjectExtension === 'studio-external-agents'}
          onClick={() => openProjectExtension('studio-external-agents')}
        />
      </StudioNavigationSection>
      <StudioNavigationSection
        label={translate('agentStudio.navigation.communication', '沟通')}
        icon={MessagesSquare}
        active={communicationActive}
      >
        <StudioNavigationButton
          icon={MessageSquare}
          label={translate('agentStudio.navigation.sessions', '会话')}
          extension="agent-chats"
          expanded={chatsExpanded}
          active={activeProjectExtension === 'agent-chats'}
          onClick={() => {
            openProjectExtension('agent-chats')
            setChatsExpanded((expanded) =>
              activeProjectExtension === 'agent-chats' ? !expanded : true
            )
          }}
        >
          <ChevronRight className={cn('size-3.5 shrink-0', chatsExpanded && 'rotate-90')} />
        </StudioNavigationButton>
        <AgentSessionSystemList
          open={chatsExpanded}
          selectedSystem={selectedSystem}
          spacing={DEFAULT_AGENT_SESSION_SPACING}
          onSelectSystem={(system) => {
            setSelectedSystem(system)
            openProjectExtension('agent-chats')
          }}
        />
        <StudioNavigationButton
          icon={MessagesSquare}
          label={translate('agentStudio.navigation.rooms', '群聊')}
          extension="rooms"
          active={activeProjectExtension === 'rooms' && roomDirectoryMode !== 'discussion'}
          onClick={() => openRoomDirectory('group')}
        />
        <StudioNavigationButton
          icon={MessageCircle}
          label={translate('agentStudio.navigation.discussions', '讨论')}
          active={activeProjectExtension === 'rooms' && roomDirectoryMode === 'discussion'}
          onClick={() => openRoomDirectory('discussion')}
        />
      </StudioNavigationSection>
      <StudioNavigationSection
        label={translate('agentStudio.navigation.work', '工作')}
        icon={Briefcase}
        hasDot={workHasDot}
        active={
          activeView === 'tasks' ||
          activeView === 'automations' ||
          activeView === 'workflow' ||
          activeView === 'artifacts' ||
          activeView === 'mobile' ||
          (dashboardActive && dashboardView === 'tickets') ||
          (activeView === 'terminal' &&
            (!activeProjectExtension ||
              activeProjectExtension === 'studio-knowledge' ||
              activeProjectExtension === 'studio-files'))
        }
      >
        <StudioNavigationButton
          icon={Ticket}
          label={translate('agentStudio.navigation.tickets', '工单')}
          active={dashboardActive && dashboardView === 'tickets'}
          onClick={() => openDashboard('tickets')}
        />
        {venue}
        <StudioNavigationButton
          icon={BookOpen}
          label={translate('agentStudio.navigation.knowledge', '知识库')}
          extension="studio-knowledge"
          active={activeProjectExtension === 'studio-knowledge'}
          onClick={() => openProjectExtension('studio-knowledge')}
        />
        <StudioNavigationButton
          icon={FolderOpen}
          label={translate('agentStudio.navigation.files', '文件')}
          extension="studio-files"
          active={activeProjectExtension === 'studio-files'}
          onClick={() => openProjectExtension('studio-files')}
        />
        {work}
      </StudioNavigationSection>
      <StudioNavigationSection
        label={translate('agentStudio.navigation.business', '业务线')}
        icon={Sparkles}
        active={
          activeView === 'super-factory' ||
          activeProjectExtension === 'super-factory' ||
          activeProjectExtension === 'studio-easel'
        }
      >
        <StudioNavigationButton
          icon={Sparkles}
          label={translate('agentStudio.easel.business', 'AI 自媒体运营')}
          extension="studio-easel"
          active={activeProjectExtension === 'studio-easel'}
          onClick={() => openProjectExtension('studio-easel')}
        />
      </StudioNavigationSection>
    </div>
  )
}
