import type { AppState } from '@/store/types'
import { getIndexedRepoMap, getIndexedWorktreeMap } from '@/store/worktree-repo-index'
import { isFolderRepo } from '../../../shared/repo-kind'

type ActiveView = AppState['activeView']

const RIGHT_SIDEBAR_SUPPRESSED_VIEWS = new Set<ActiveView>([
  'settings',
  'tasks',
  'activity',
  'automations',
  'space',
  'skills',
  'artifacts',
  'mobile',
  // Super Factory is a launcher with no workspace, so the sidebar could only show an empty file
  // explorer; a workshop opened from it gets its project's sidebar.
  'super-factory'
])

export function canShowRightSidebarForView(
  activeView: ActiveView,
  extension?: AppState['activeProjectExtension']
): boolean {
  return (
    extension !== 'agent-directory' &&
    extension !== 'super-factory' &&
    extension !== 'studio-dashboard' &&
    !RIGHT_SIDEBAR_SUPPRESSED_VIEWS.has(activeView)
  )
}

export function rightSidebarShowsPullRequestData(
  state: Pick<
    AppState,
    | 'activeView'
    | 'activeWorktreeId'
    | 'repos'
    | 'rightSidebarOpen'
    | 'rightSidebarTab'
    | 'worktreesByRepo'
  > &
    Partial<Pick<AppState, 'activeProjectExtension'>>
): boolean {
  if (
    !canShowRightSidebarForView(state.activeView, state.activeProjectExtension) ||
    !state.rightSidebarOpen ||
    (state.rightSidebarTab !== 'checks' && state.rightSidebarTab !== 'source-control')
  ) {
    return false
  }

  const activeWorktree = state.activeWorktreeId
    ? getIndexedWorktreeMap(state.worktreesByRepo).get(state.activeWorktreeId)
    : undefined
  const activeRepo = activeWorktree
    ? getIndexedRepoMap(state.repos).get(activeWorktree.repoId)
    : null
  if (!activeRepo || isFolderRepo(activeRepo)) {
    return false
  }

  return true
}
