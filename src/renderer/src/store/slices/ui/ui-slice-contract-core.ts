import type {
  ExternalTaskTicketDraft,
  ExternalTaskWritebackDraft
} from '../../external-task-ticket-drafts'
import type { StateCreator } from 'zustand'
import type { WorkflowTicketLaunchDraft } from '../../workflow-ticket-launch-draft'
import type { AppState } from '../../types'
import type { GitHubWorkItem } from '../../../../../shared/github/work-item-types'
import type { GitLabWorkItem } from '../../../../../shared/gitlab-types'
import type { JiraIssue } from '../../../../../shared/jira-types'
import type { LinearIssue } from '../../../../../shared/linear/issue-types'
import type { TaskProvider } from '../../../../../shared/task-providers'
import type { TuiAgent } from '../../../../../shared/tui-agent'
import type { RuntimeSystem } from '../../../../../shared/session-runtime-types'
import type { LaunchSource } from '../../../../../shared/telemetry-events'
import type { TaskSourceContext } from '../../../../../shared/task-source-context'
import type { ExecutionHostId } from '../../../../../shared/execution-host'
import type { TerminalTab } from '../../../../../shared/terminal-tab-types'
import type {
  ProjectExtensionView,
  AgentDirectoryView,
  StudioDashboardView,
  TaskResumeState,
  TopLevelView
} from '../../../../../shared/ui-chrome-types'
import type { AgentChatWorkSnapshot } from '../../../../../shared/agent-chat-work'

export type PendingSidebarWorktreeReveal = {
  worktreeId: string
  executionHostId?: ExecutionHostId
  behavior: 'auto' | 'smooth'
  highlight?: boolean
  beginRename?: boolean
}

export type PendingSidebarRowReveal = {
  rowKey: string
  behavior: 'auto' | 'smooth'
  highlight?: boolean
}

export type AgentSendPopoverTargetMode = {
  id: string
  instanceId: string
  worktreeId: string
  source: 'diff-notes' | 'browser-annotations'
  prompt: string
  label: string
  launchSource: LaunchSource
  eligiblePaneKeys: string[]
  disabledPaneKeys: Record<string, string>
  status: 'open' | 'sending' | 'error'
  sendingPaneKey?: string
  error?: string
  onPromptDelivered?: () => void
}

export type OpenAgentSendPopoverTargetModeArgs = {
  id: string
  worktreeId: string
  source: AgentSendPopoverTargetMode['source']
  prompt: string
  label: string
  launchSource: LaunchSource
  onPromptDelivered?: () => void
}

export type TaskPageData = {
  preselectedRepoId?: string
  prefilledName?: string
  taskSource?: TaskProvider
  openGitHubWorkItem?: GitHubWorkItem
  openGitHubSourceContext?: TaskSourceContext | null
  openGitHubInitialTab?: 'conversation' | 'checks' | 'files'
  openGitLabWorkItem?: GitLabWorkItem
  openGitLabSourceContext?: TaskSourceContext | null
  openLinearIssue?: LinearIssue
  openLinearSourceContext?: TaskSourceContext | null
  openJiraIssue?: JiraIssue
  openJiraSourceContext?: TaskSourceContext | null
}

export type NewWorkspaceDraft = {
  repoId: string | null
  // Why: project-first creation uses these when present; old drafts keep using only repoId during the additive migration.
  projectId?: string | null
  projectGroupId?: string | null
  hostId?: ExecutionHostId | null
  projectHostSetupId?: string | null
  name: string
  prompt: string
  note: string
  attachments: string[]
  linkedWorkItem: {
    provider?: 'github' | 'gitlab' | 'linear' | 'jira'
    type: 'issue' | 'pr' | 'mr'
    number: number
    title: string
    url: string
    linearIdentifier?: string
    linearBranchName?: string
    jiraIdentifier?: string
    repoId?: string
  } | null
  /** Preserve where provider data came from, separately from the host chosen to run the workspace. */
  taskSourceContext?: TaskSourceContext | null
  linkedTaskSourceContext?: TaskSourceContext | null
  agent: TuiAgent
  linkedIssue: string
  linkedPR: number | null
  /** GitLab parallels — number for an issue, iid for an MR. Optional so pre-GitLab drafts still load without migration. */
  linkedGitLabIssue?: number | null
  linkedGitLabMR?: number | null
  // Why: repo-scoped start ref from the "Start from" picker; absent means "use the repo's effective base ref".
  baseBranch?: string
  // Why: review worktrees start from a head ref/SHA while Source Control compares against the provider target branch.
  compareBaseRef?: string
}

export type UiViewHistory =
  | 'terminal'
  | 'settings'
  | 'tasks'
  | 'activity'
  | 'automations'
  | 'space'
  | 'skills'
  | 'artifacts'
  | 'workflow'
  | 'super-factory'
  | 'mobile'

export type UISliceCore = {
  sidebarOpen: boolean
  sidebarWidth: number
  toggleSidebar: () => void
  setSidebarOpen: (open: boolean) => void
  setSidebarWidth: (width: number) => void
  agentSendPopoverTargetMode: AgentSendPopoverTargetMode | null
  openAgentSendPopoverTargetMode: (args: OpenAgentSendPopoverTargetModeArgs) => void
  closeAgentSendPopoverTargetMode: (id?: string, instanceId?: string) => void
  sendPromptToSidebarAgentTarget: (paneKey: string) => Promise<boolean>
  /** Bumped to ask the active worktree's Source Control notes send menu to open (keyboard shortcut). `issuedAt` bounds staleness so a request the menu never consumed can't reopen it much later. */
  diffNotesSendMenuOpenRequest: { worktreeId: string; nonce: number; issuedAt: number } | null
  /** Reveal Source Control and request its notes send menu open; returns false (no-op) when the active worktree has no unsent notes. */
  openDiffNotesSendMenuForActiveWorktree: () => boolean
  consumeDiffNotesSendMenuOpenRequest: (worktreeId: string) => void
  /** Per-agent "I've looked at this" timestamps (paneKey → ts). A row is unvisited when no ack exists or stateStartedAt is newer than the last ack. Persisted so visited rows don't return bold on relaunch. */
  acknowledgedAgentsByPaneKey: Record<string, number>
  acknowledgeAgents: (paneKeys: string[]) => void
  unacknowledgeAgents: (paneKeys: string[]) => void
  /** Per-pane cutoffs used to hide activity entries cleared by the user. */
  activityClearedAtByPaneKey: Record<string, number>
  applyActivityClearedAt: (patch: Record<string, number | null>) => void
  /** Session-local protection for turns explicitly marked unread. */
  manuallyUnreadTurnsByPaneKey: Record<string, number>
  clearManuallyUnreadTurns: (paneKeys: string[]) => void
  activeView: TopLevelView
  // Why: this is a project-local surface, never a startup route; persisted UI retains only the native activeView.
  activeProjectExtension: ProjectExtensionView | null
  /** The Studio surface a full page covered; closing the page returns to it. */
  projectExtensionBeforePage: ProjectExtensionView | null
  agentDirectoryView: AgentDirectoryView
  studioDashboardView: StudioDashboardView
  externalTaskTicketDrafts: ExternalTaskTicketDraft[]
  rememberExternalTaskTicketDraft: (draft: ExternalTaskTicketDraft) => void
  externalTaskWritebackDrafts: ExternalTaskWritebackDraft[]
  rememberExternalTaskWritebackDraft: (draft: ExternalTaskWritebackDraft) => void
  forgetExternalTaskWritebackDraft: (ticketId: string) => void
  workflowTicketLaunchDrafts: WorkflowTicketLaunchDraft[]
  rememberWorkflowTicketLaunchDraft: (draft: WorkflowTicketLaunchDraft) => void
  forgetWorkflowTicketLaunchDraft: (requestId: string) => void
  roomDirectoryMode: 'group' | 'discussion' | null
  openRoomDirectory: (mode: 'group' | 'discussion') => void
  setStudioDashboardView: (view: StudioDashboardView) => void
  setAgentDirectoryView: (view: AgentDirectoryView) => void
  agentChatSystem: RuntimeSystem
  setAgentChatSystem: (system: UISliceCore['agentChatSystem']) => void
  agentChatTabId: string | null
  selectAgentChatTab: (tabId: string) => void
  /** The selected chat when it is shown without a terminal tab: a tab-shaped record that is
   *  never added to `tabsByWorktree`, so no pane or PTY is created for it. */
  agentChatSession: TerminalTab | null
  setAgentChatSession: (tab: TerminalTab | null) => void
  /** Progress, file changes, sub-agents and background commands of the chat on screen, keyed by its tab id so the
   *  sidebar never shows another chat's work. Published by the chat view. */
  agentChatWork: AgentChatWorkSnapshot | null
  setAgentChatWork: (work: AgentChatWorkSnapshot | null) => void
  openProjectExtension: (view: ProjectExtensionView) => void
  closeProjectExtension: () => void
  /** Return to the workspace surface itself, leaving any project extension. */
  openWorkspaceView: () => void
  previousViewBeforeTasks: Exclude<UiViewHistory, 'tasks'>
  previousViewBeforeSettings: Exclude<UiViewHistory, 'settings'>
  previousViewBeforeActivity: Exclude<UiViewHistory, 'activity'>
  previousViewBeforeAutomations: Exclude<UiViewHistory, 'automations'>
  previousViewBeforeSpace: Exclude<UiViewHistory, 'space'>
  previousViewBeforeSkills: Exclude<UiViewHistory, 'skills'>
  previousViewBeforeMobile: Exclude<UiViewHistory, 'mobile'>
  previousViewBeforeArtifacts: Exclude<UiViewHistory, 'artifacts'>
  previousViewBeforeWorkflow: Exclude<UiViewHistory, 'workflow'>
  previousViewBeforeSuperFactory: Exclude<UiViewHistory, 'super-factory'>
  /**
   * Which entry the collection column has selected for the active top-level area.
   *
   * Why this is store state rather than a provider around the two columns: the collection column
   * paints it and the workspace column reacts to it, so it has to outlive both — but the wrapper
   * that contains them also contains the terminal workbench, and a `key` that reset the selection
   * on every area change would remount that workbench and drop its PTY. Keeping the candidate here
   * and letting each area fall back to its own first entry gives the reset for free.
   *
   * Why it is not persisted: it is a candidate rather than a resolved value, and every area that
   * reads it opens on the entry it shipped with.
   */
  selectedLeftSubmenuId: string | null
  setSelectedLeftSubmenuId: (id: string | null) => void
  pendingWorkflowRunId: string | null
  pendingWorkflowNodeId: string | null
  clearPendingWorkflowRunId: () => void
  // Why: opening Settings has to record the covered surface. Excluding it here
  // makes a direct call fail to compile, so a new caller cannot skip openSettingsPage.
  setActiveView: (view: Exclude<UISliceCore['activeView'], 'settings'>) => void
  taskPageData: TaskPageData
  taskResumeState: TaskResumeState | undefined
  setTaskResumeState: (updates: Partial<TaskResumeState>) => void
  taskListPosition: { contextKey: string; page: number; scrollTop: number } | null
  setTaskListPosition: (position: UISliceCore['taskListPosition']) => void
  githubTaskDrawerWorkItem: GitHubWorkItem | null
  setGithubTaskDrawerWorkItem: (item: GitHubWorkItem | null) => void
  newWorkspaceDraft: NewWorkspaceDraft | null
  openTaskPage: (
    data?: UISliceCore['taskPageData'],
    options?: { recordTasksInteraction?: boolean }
  ) => void
  closeTaskPage: () => void
  openActivityPage: () => void
  closeActivityPage: () => void
  selectedAutomationId: string | null
  setSelectedAutomationId: (id: string | null) => void
  pendingAutomationRunNavigation: {
    automationId: string
    runId: string | null
    hostId?: ExecutionHostId
  } | null
  setPendingAutomationRunNavigation: (
    navigation: { automationId: string; runId: string | null; hostId?: ExecutionHostId } | null
  ) => void
  openAutomationsPage: () => void
  closeAutomationsPage: () => void
  openSpacePage: () => void
  closeSpacePage: () => void
  openSkillsPage: () => void
  closeSkillsPage: () => void
  pendingSkillShareId: string | null
  openSkillShare: (shareId: string) => void
  clearPendingSkillShare: () => void
  /** Set when another surface links straight to the page's shared-links view. */
  pendingSkillsSharedView: boolean
  openSkillsSharedLinks: () => void
  clearPendingSkillsSharedView: () => void
  openArtifactsPage: () => void
  closeArtifactsPage: () => void
  openWorkflowPage: (runId?: string, nodeId?: string) => void
  closeWorkflowPage: () => void
  openSuperFactoryPage: () => void
  closeSuperFactoryPage: () => void
  openMobilePage: () => void
  closeMobilePage: () => void
  setNewWorkspaceDraft: (draft: NonNullable<UISliceCore['newWorkspaceDraft']>) => void
  clearNewWorkspaceDraft: () => void
  pendingRevealWorktree: PendingSidebarWorktreeReveal | null
  pendingRevealSidebarRow: PendingSidebarRowReveal | null
  revealWorktreeInSidebar: (
    worktreeId: string,
    options?: {
      behavior?: PendingSidebarWorktreeReveal['behavior']
      highlight?: boolean
      beginRename?: boolean
      executionHostId?: ExecutionHostId
    }
  ) => void
  revealSidebarRow: (
    rowKey: string,
    options?: {
      behavior?: PendingSidebarRowReveal['behavior']
      highlight?: boolean
    }
  ) => void
}

export type UISliceSet = Parameters<StateCreator<AppState, [], [], UISliceCore>>[0]
export type UISliceGet = Parameters<StateCreator<AppState, [], [], UISliceCore>>[1]
