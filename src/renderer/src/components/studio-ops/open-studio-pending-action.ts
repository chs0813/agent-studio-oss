import { isWorkflowTicketRun } from '../../../../shared/agent-studio/studio-workflow-ticket-binding'
import type {
  StudioPendingAction,
  StudioPendingActionTarget
} from '../../../../shared/studio-pending-actions'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { isSessionAgent } from '../../../../shared/session-agent'
import { parsePaneKey } from '../../../../shared/stable-pane-id'
import { hermesProfileFromTranscriptPath } from '../../../../shared/hermes-profile-identity'
import { toSshExecutionHostId } from '../../../../shared/execution-host'
import { useAppStore } from '@/store'
import { activateAndRevealWorkspace } from '@/lib/worktree-activation'
import { activateTabAndFocusPane } from '@/lib/activate-tab-and-focus-pane'
import { OPEN_FLOATING_TERMINAL_EVENT } from '@/lib/floating-terminal'
import { translate } from '@/i18n/i18n'
import { openAgentChatSession } from '../sessions/agent-chat-session'
import { readManagedAgentInstances } from '../sessions/managed-agent-registry'
import { rememberSelectedRoom } from '../rooms/room-workspace-cache'
import { readPendingMemoContext, setPendingRoomFocus } from './studio-pending-room-focus'

export async function openStudioPendingAction(
  item: StudioPendingAction,
  selectRoom?: (roomId: string) => void
): Promise<void> {
  return openStudioActionTarget(item.target, item.actor, selectRoom)
}

export async function openStudioActionTarget(
  target: StudioPendingActionTarget | { kind: 'room'; roomId: string },
  title: string,
  selectRoom?: (roomId: string) => void
): Promise<void> {
  if (target.kind === 'room_attention' && target.binding) {
    return openStudioActionTarget({ kind: 'session', binding: target.binding }, title)
  }
  const unavailable = () =>
    new Error(
      translate('agentStudio.pendingActions.targetUnavailable', '原处理位置当前不可用，请稍后重试')
    )
  if (target.kind === 'automation') {
    if (!target.hostId) {
      throw unavailable()
    }
    const state = useAppStore.getState()
    state.setPendingAutomationRunNavigation({
      automationId: target.automationId,
      runId: target.runId ?? null,
      hostId: target.hostId
    })
    state.openAutomationsPage()
    return
  }
  if (target.kind === 'workflow_run') {
    const api = window.api?.workflow
    if (!api?.getTicketV2 || !api.get) {
      throw unavailable()
    }
    const [ticket, run] = await Promise.all([
      api.getTicketV2({ ticketId: target.ticketId }),
      api.get(target.runId)
    ])
    if (
      !ticket ||
      !run ||
      run.workflowRunId !== target.runId ||
      !isWorkflowTicketRun(ticket, run) ||
      (target.nodeId && !run.definition.nodes.some((node) => node.id === target.nodeId))
    ) {
      throw unavailable()
    }
    useAppStore.getState().openWorkflowPage(target.runId, target.nodeId)
    return
  }
  if (target.kind === 'ticket' && !target.roomId) {
    setPendingRoomFocus({ target, events: [] })
    const state = useAppStore.getState()
    state.setStudioDashboardView('tickets')
    state.openProjectExtension('studio-dashboard')
    return
  }
  if (
    target.kind === 'room' ||
    target.kind === 'room_attention' ||
    target.kind === 'decision_memo' ||
    target.kind === 'ticket'
  ) {
    if (!target.roomId) {
      throw unavailable()
    }
    const events = target.kind === 'decision_memo' ? await readPendingMemoContext(target) : []
    setPendingRoomFocus({ target, events })
    rememberSelectedRoom(target.roomId)
    selectRoom?.(target.roomId)
    const state = useAppStore.getState()
    state.setRightSidebarOpen(true)
    state.openProjectExtension('rooms')
    return
  }
  if (target.kind === 'terminal') {
    const parsed = parsePaneKey(target.paneKey)
    const tabId = target.tabId ?? parsed?.tabId
    const worktreeId = target.worktreeId
    if (!worktreeId || !tabId || !parsed || parsed.tabId !== tabId) {
      throw unavailable()
    }
    if (worktreeId === FLOATING_TERMINAL_WORKTREE_ID) {
      window.dispatchEvent(new Event(OPEN_FLOATING_TERMINAL_EVENT))
    } else if (
      activateAndRevealWorkspace(worktreeId, {
        executionHostId: target.connectionId ? toSshExecutionHostId(target.connectionId) : 'local',
        revealInSidebar: false,
        clearSidebarFilters: false
      }) === false
    ) {
      throw unavailable()
    }
    const state = useAppStore.getState()
    if (!(state.tabsByWorktree[worktreeId] ?? []).some((tab) => tab.id === tabId)) {
      throw unavailable()
    }
    state.setActiveTabType('terminal')
    activateTabAndFocusPane(tabId, parsed.leafId, {
      flashFocusedPane: true,
      scrollToBottomIfOutputSinceLastView: true
    })
    return
  }
  const binding = target.kind === 'native_approval' ? target.request.binding : target.binding
  if (!isSessionAgent(binding.agent)) {
    throw unavailable()
  }
  const registered = readManagedAgentInstances().find(
    (agent) => agent.id === binding.managedAgentId
  )
  const transcriptPath =
    binding.transcriptPath ??
    (registered?.providerSession?.id === binding.sessionId
      ? registered.providerSession.transcriptPath
      : undefined)
  // Hermes selects its profile from the transcript path; never silently reopen under the default profile.
  if (
    binding.agentInstanceId &&
    (binding.agent !== 'hermes' ||
      hermesProfileFromTranscriptPath(transcriptPath) !== binding.agentInstanceId)
  ) {
    throw unavailable()
  }
  await openAgentChatSession({
    agent: binding.agent,
    worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
    managedAgentId: binding.managedAgentId ?? undefined,
    cwd: binding.cwd,
    title,
    providerSession: {
      key: 'session_id',
      id: binding.sessionId,
      ...(transcriptPath ? { transcriptPath } : {})
    }
  })
}
