import type { UISlice, UISliceGet, UISliceSet } from './ui-slice-contract'
import { rewindHistoryIndexPastView } from '../worktree-nav-history'
import { rememberProjectExtension, restoreProjectExtension } from './ui-slice-extension-return'

export function createUiViewActions(set: UISliceSet, get: UISliceGet): Partial<UISlice> {
  return {
    externalTaskTicketDrafts: [],
    rememberExternalTaskTicketDraft: (draft) =>
      set((state) => ({
        externalTaskTicketDrafts: [
          ...state.externalTaskTicketDrafts.filter((entry) => entry.key !== draft.key),
          draft
        ]
      })),
    externalTaskWritebackDrafts: [],
    rememberExternalTaskWritebackDraft: (draft) =>
      set((state) => ({
        externalTaskWritebackDrafts: [
          ...state.externalTaskWritebackDrafts.filter(
            (entry) => entry.request.ticketId !== draft.request.ticketId
          ),
          draft
        ]
      })),
    forgetExternalTaskWritebackDraft: (ticketId) =>
      set((state) => ({
        externalTaskWritebackDrafts: state.externalTaskWritebackDrafts.filter(
          (entry) => entry.request.ticketId !== ticketId
        )
      })),
    workflowTicketLaunchDrafts: [],
    rememberWorkflowTicketLaunchDraft: (draft) =>
      set((state) => ({
        workflowTicketLaunchDrafts: [
          ...state.workflowTicketLaunchDrafts.filter(
            (entry) => entry.request.requestId !== draft.request.requestId
          ),
          draft
        ]
      })),
    forgetWorkflowTicketLaunchDraft: (requestId) =>
      set((state) => ({
        workflowTicketLaunchDrafts: state.workflowTicketLaunchDrafts.filter(
          (entry) => entry.request.requestId !== requestId
        )
      })),
    openActivityPage: () => {
      set((state) => ({
        activeView: 'activity',
        activeProjectExtension: null,
        ...rememberProjectExtension(state),
        previousViewBeforeActivity:
          state.activeView === 'activity' ? state.previousViewBeforeActivity : state.activeView
      }))
    },
    closeActivityPage: () =>
      set((state) => ({
        ...restoreProjectExtension(state, state.previousViewBeforeActivity)
      })),
    selectedAutomationId: null,
    setSelectedAutomationId: (id) => set({ selectedAutomationId: id }),
    pendingAutomationRunNavigation: null,
    setPendingAutomationRunNavigation: (navigation) =>
      set({ pendingAutomationRunNavigation: navigation }),
    openAutomationsPage: () => {
      get().recordViewVisit('automations')
      set((state) => ({
        activeView: 'automations',
        activeProjectExtension: null,
        ...rememberProjectExtension(state),
        previousViewBeforeAutomations:
          state.activeView === 'automations'
            ? state.previousViewBeforeAutomations
            : state.activeView
      }))
    },
    closeAutomationsPage: () =>
      set((state) => ({
        ...restoreProjectExtension(state, state.previousViewBeforeAutomations),
        worktreeNavHistoryIndex: rewindHistoryIndexPastView(state, 'automations')
      })),
    openSpacePage: () => {
      get().recordFeatureInteraction?.('workspace-cleanup')
      set((state) => ({
        activeView: 'space',
        activeProjectExtension: null,
        ...rememberProjectExtension(state),
        previousViewBeforeSpace:
          state.activeView === 'space' ? state.previousViewBeforeSpace : state.activeView
      }))
    },
    closeSpacePage: () =>
      set((state) => ({
        ...restoreProjectExtension(state, state.previousViewBeforeSpace)
      })),
    openSkillsPage: () => {
      get().recordViewVisit('skills')
      set((state) => ({
        activeView: 'skills',
        activeProjectExtension: null,
        ...rememberProjectExtension(state),
        previousViewBeforeSkills:
          state.activeView === 'skills' ? state.previousViewBeforeSkills : state.activeView
      }))
    },
    closeSkillsPage: () =>
      set((state) => ({
        ...restoreProjectExtension(state, state.previousViewBeforeSkills),
        worktreeNavHistoryIndex: rewindHistoryIndexPastView(state, 'skills')
      })),
    openSkillShare: (shareId) => {
      get().recordViewVisit('skills')
      set((state) => ({
        activeView: 'skills',
        activeProjectExtension: null,
        ...rememberProjectExtension(state),
        previousViewBeforeSkills:
          state.activeView === 'skills' ? state.previousViewBeforeSkills : state.activeView,
        pendingSkillShareId: shareId
      }))
    },
    clearPendingSkillShare: () => set({ pendingSkillShareId: null }),
    openSkillsSharedLinks: () => {
      get().recordViewVisit('skills')
      set((state) => ({
        activeView: 'skills',
        activeProjectExtension: null,
        ...rememberProjectExtension(state),
        previousViewBeforeSkills:
          state.activeView === 'skills' ? state.previousViewBeforeSkills : state.activeView,
        pendingSkillsSharedView: true
      }))
    },
    clearPendingSkillsSharedView: () => set({ pendingSkillsSharedView: false }),
    openArtifactsPage: () => {
      get().recordViewVisit('artifacts')
      set((state) => ({
        activeView: 'artifacts',
        activeProjectExtension: null,
        ...rememberProjectExtension(state),
        previousViewBeforeArtifacts:
          state.activeView === 'artifacts' ? state.previousViewBeforeArtifacts : state.activeView
      }))
    },
    closeArtifactsPage: () =>
      set((state) => ({
        ...restoreProjectExtension(state, state.previousViewBeforeArtifacts),
        worktreeNavHistoryIndex: rewindHistoryIndexPastView(state, 'artifacts')
      })),
    openWorkflowPage: (runId, nodeId) => {
      get().recordViewVisit('workflow')
      set((state) => ({
        activeView: 'workflow',
        activeProjectExtension: null,
        ...rememberProjectExtension(state),
        pendingWorkflowRunId: runId ?? null,
        pendingWorkflowNodeId: nodeId ?? null,
        previousViewBeforeWorkflow:
          state.activeView === 'workflow' ? state.previousViewBeforeWorkflow : state.activeView
      }))
    },
    clearPendingWorkflowRunId: () =>
      set({ pendingWorkflowRunId: null, pendingWorkflowNodeId: null }),
    closeWorkflowPage: () =>
      set((state) => ({
        ...restoreProjectExtension(state, state.previousViewBeforeWorkflow),
        worktreeNavHistoryIndex: rewindHistoryIndexPastView(state, 'workflow')
      })),
    // shortcut: keep the old action name until stored Super Factory navigation is migrated.
    openSuperFactoryPage: () => get().openProjectExtension('studio-easel'),
    closeSuperFactoryPage: () => get().openWorkspaceView(),
    // Why this also drops the pending linked run: a linked run is a pending navigation that pins
    // the selection to the entry which can display it, so a selection made by hand would otherwise
    // be overridden by the link until the panel consumed it — the click would look inert and then
    // the column would jump. Choosing an entry by hand is itself a navigation, so it supersedes
    // the pending one. See `resolveActiveLeftSubmenu` for the precedence this keeps consistent.
    setSelectedLeftSubmenuId: (id) =>
      set({ selectedLeftSubmenuId: id, pendingWorkflowRunId: null, pendingWorkflowNodeId: null }),
    openMobilePage: () =>
      set((state) => ({
        activeView: 'mobile',
        activeProjectExtension: null,
        ...rememberProjectExtension(state),
        previousViewBeforeMobile:
          state.activeView === 'mobile' ? state.previousViewBeforeMobile : state.activeView
      })),
    closeMobilePage: () =>
      set((state) => ({
        ...restoreProjectExtension(state, state.previousViewBeforeMobile)
      })),
    setNewWorkspaceDraft: (draft) => set({ newWorkspaceDraft: draft }),
    clearNewWorkspaceDraft: () => set({ newWorkspaceDraft: null })
  }
}
