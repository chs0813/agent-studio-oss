import {
  easelGridStyle,
  useEaselWorkbenchLayout
} from '../components/factory/easel-workbench-layout'
import { Suspense, useRef } from 'react'
import { RightSidebarSuppressedNotice } from './RightSidebarSuppressedNotice'
import { useNavigationRailWidth } from '@/components/sidebar/navigation-rail-width'
import { lazyWithRetry as lazy } from '@/lib/lazy-with-retry'
import { translate } from '@/i18n/i18n'
import Sidebar from '../components/Sidebar'
import { AppNavigationRail } from '../components/sidebar/AppNavigationRail'
import RightSidebar from '../components/right-sidebar'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'
import { TerminalWorkbenchContainer } from '../components/TerminalWorkbenchContainer'
import { AgentChatHeader } from '../components/project-extensions/AgentChatHeader'
import { AgentChatOverviewColumn } from '../components/right-sidebar/AgentChatOverview'
import { useRetireNativeChatTabs } from '../components/sessions/retire-native-chat-tabs'
import ProjectExtensionWorkspace, {
  AgentChatCollection
} from '../components/project-extensions/ProjectExtensionWorkspace'
import { RoomListPane } from '../components/rooms/RoomListPane'
import { RoomWorkspaceProvider } from '../components/rooms/room-workspace-context'
import { DEFAULT_ROOM_LIST_WIDTH } from '../components/rooms/use-room-list-width'
import { ManagedAgentDirectoryProvider } from '../components/sessions/managed-agent-directory-context'
import { DEFAULT_AGENT_SESSION_PANE_WIDTH } from '../components/sessions/agent-session-directory-helpers'
import { BusinessDetailsProvider } from './business-details-slot'
import type { VirtualizedScrollAnchor } from '../hooks/useVirtualizedScrollAnchor'
import { TitlebarLeftControls } from './TitlebarLeftControls'
import { useAppStore } from '@/store'
import { WorkshopSettingsWorkspace } from './workshop-settings-workspace'
import { RightSidebarToggle, TitlebarMainStrip } from './TitlebarMainStrip'
import type { AppChromeLayout } from './use-app-chrome-layout'
import { CollectionRegion } from './CollectionRegion'
import { LeftSubmenuPane, LEFT_SUBMENU_PANE_WIDTH } from './LeftSubmenuPane'
import { resolveLeftSubmenu } from './left-submenu'
import { useCollectionResponsiveLayout } from './use-collection-responsive-layout'
import { selectRightSidebarPanelWidth } from '@/store/slices/editor/actions/right-sidebar-state'

const Landing = lazy(() => import('../components/Landing'))
const WorktreeCreationPanel = lazy(
  () => import('../components/worktree-creation/WorktreeCreationPanel')
)
const TaskPage = lazy(() => import('../components/task-page/TaskPage'))
const AutomationsPage = lazy(() => import('../components/automations/AutomationsPage'))
const ActivityPrototypePage = lazy(() => import('../components/activity/ActivityPrototypePage'))
const Settings = lazy(() => import('../components/settings/Settings'))
const SkillsPage = lazy(() => import('../components/skills/SkillsPage'))
const ArtifactsPage = lazy(() => import('../components/artifacts/ArtifactsPage'))
const WorkflowWorkspacePage = lazy(() => import('../components/workflow/WorkflowWorkspacePage'))
const WorkspaceSpacePage = lazy(() => import('../components/workspace-space/WorkspaceSpacePage'))
const MobilePage = lazy(() => import('../components/mobile/MobilePage'))
const Terminal = lazy(() => import('../components/Terminal'))

type WorktreeSidebarScrollRefs = {
  scrollOffsetRef: React.MutableRefObject<number>
  scrollAnchorRef: React.MutableRefObject<VirtualizedScrollAnchor>
}

function WorktreeSidebar({
  layout,
  scrollRefs
}: {
  layout: AppChromeLayout
  scrollRefs: WorktreeSidebarScrollRefs
}): React.JSX.Element {
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="sidebar.worktrees"
      surface="sidebar"
      resetKey={layout.activeView}
      title={translate('auto.App.1468601e7b', 'The workspace list hit an error.')}
      description={
        layout.leftTitlebarChromeLayout.shouldMount
          ? translate(
              'auto.App.bdc71dddc9',
              'The active workspace remains open. Retry the list or switch views.'
            )
          : translate(
              'auto.App.cba0fafda5',
              'The active page remains open. Retry the list or switch views.'
            )
      }
    >
      <Sidebar
        worktreeScrollOffsetRef={scrollRefs.scrollOffsetRef}
        worktreeScrollAnchorRef={scrollRefs.scrollAnchorRef}
      />
    </RecoverableRenderErrorBoundary>
  )
}

function ActivePage({ layout }: { layout: AppChromeLayout }): React.JSX.Element {
  const { activeView, activeWorktreeId, activePendingCreationId, creationLayoutActive } = layout
  const activeProjectExtension = useAppStore((state) => state.activeProjectExtension)
  return (
    <>
      {activeView === 'settings' ? <Settings /> : null}
      {activeView === 'skills' ? <SkillsPage /> : null}
      {activeView === 'artifacts' ? <ArtifactsPage /> : null}
      {activeView === 'workflow' ? <WorkflowWorkspacePage /> : null}
      <WorkshopSettingsWorkspace activeView={activeView} />
      {activeView === 'tasks' ? <TaskPage /> : null}
      {activeView === 'automations' ? <AutomationsPage /> : null}
      {activeView === 'activity' ? <ActivityPrototypePage /> : null}
      {activeView === 'space' ? <WorkspaceSpacePage /> : null}
      {activeView === 'mobile' ? <MobilePage /> : null}
      {activeView === 'terminal' &&
      activeProjectExtension !== null &&
      activeProjectExtension !== 'super-factory' ? (
        <ProjectExtensionWorkspace />
      ) : null}
      {activeView === 'terminal' &&
      activeProjectExtension === null &&
      creationLayoutActive &&
      activePendingCreationId ? (
        <WorktreeCreationPanel
          creationId={activePendingCreationId}
          reserveCollapsedSidebarHeaderSpace={layout.leftTitlebarChromeLayout.isFloating}
        />
      ) : null}
      {activeView === 'terminal' &&
      activeProjectExtension === null &&
      !activeWorktreeId &&
      !creationLayoutActive ? (
        <Landing />
      ) : null}
    </>
  )
}

/** The left sidebar + titlebar + page/workbench content area + right sidebar. */
export function AppWorkspaceShell(props: { layout: AppChromeLayout }): React.JSX.Element {
  const { layout } = props
  useRetireNativeChatTabs()
  const activeProjectExtension = useAppStore((state) => state.activeProjectExtension)
  const easelActive = layout.activeView === 'terminal' && activeProjectExtension === 'studio-easel'
  const agentChatsActive =
    layout.activeView === 'terminal' && activeProjectExtension === 'agent-chats'
  const easelLayout = useEaselWorkbenchLayout()
  const sidebarWidth = useAppStore((state) => state.sidebarWidth)
  const navigationRailWidth = useNavigationRailWidth()
  const rightSidebarWidth = useAppStore(selectRightSidebarPanelWidth)
  // Why: the degradation math needs the width the left columns actually occupy.
  // Reading `sidebarWidth` alone would leave the fixed navigation rail unaccounted
  // for, and the policy would push the collection into its overlay mode — and drop
  // the right sidebar — at a window width where both still fit.
  const showWorktreeCollection = layout.collection === 'worktree'
  // Why the collection column is not only the Agent-session area's: the shell asks each area for the
  // sub-menus of whatever the navigation selected, and all four kinds answer with a column of their
  // own. The workspace tree is the last of them, and it mounts with the navigation rail instead.
  const collectionIsRoom = layout.collection === 'room'
  const collectionIsSubmenu = layout.collection === 'submenu'
  const collectionActive =
    layout.collection === 'agent-chat' || collectionIsRoom || collectionIsSubmenu
  // Why this stays "the left block" and never the collection's own width: the policy receives the
  // collection's width separately (observed off the column itself) and adds the two. Counting the
  // sub-menu pane here as well would double it, and the policy would drop the column into its
  // overlay mode at window widths where it still fits.
  const leftColumnsWidth =
    (layout.showNavigationRail ? navigationRailWidth : 0) +
    (showWorktreeCollection && layout.sidebarOpen ? sidebarWidth : 0)
  const responsive = useCollectionResponsiveLayout({
    active: collectionActive,
    globalSidebarOpen: layout.showNavigationRail,
    globalSidebarWidth: leftColumnsWidth,
    // Why the width is per area: each collection persists the width its own reader dragged, and the
    // first frame has to sit on the same side of the inline/overlay threshold as the second. The
    // directory and submenu collections seed their default before the observer measures a drag.
    initialCollectionWidth: collectionIsRoom
      ? DEFAULT_ROOM_LIST_WIDTH
      : collectionIsSubmenu
        ? LEFT_SUBMENU_PANE_WIDTH
        : DEFAULT_AGENT_SESSION_PANE_WIDTH,
    // Why the page must also show the sidebar: where it is not mounted, nothing is there to hide or reserve room for.
    rightSidebarOpen: layout.rightSidebarOpen && layout.showRightSidebarControls,
    rightSidebarWidth
  })
  // Why the sub-menu labels name the area rather than saying "list": the column holds whichever
  // area's sub-menus the navigation selected, so a generic "Show list" would leave the reopen
  // control unable to say what it restores.
  const submenuTitle = resolveLeftSubmenu(layout.activeView)?.title() ?? null
  const titlebarLeftControls = <TitlebarLeftControls layout={layout} />
  const titlebarMainStrip = <TitlebarMainStrip layout={layout} />
  // Why: keep virtualized scroll memory above the sidebar's workspace/landing remount so the left list doesn't restart at scrollTop 0.
  const scrollOffsetRef = useRef(0)
  const scrollAnchorRef = useRef<VirtualizedScrollAnchor>(null)
  const sidebarScrollRefs = { scrollOffsetRef, scrollAnchorRef }

  return (
    // Why: workspace activation is a hot path; activeWorktreeId in reset keys would remount whole surfaces during wake.
    <BusinessDetailsProvider>
      <RecoverableRenderErrorBoundary
        boundaryId="app.workspace-shell"
        surface="workspace-shell"
        resetKey={layout.activeView}
        title={translate('auto.App.df1d56bf87', 'The workspace shell hit an error.')}
        description={translate(
          'auto.App.8504ddf267',
          'The app is still running. Retry the shell or use the menu to report the crash details.'
        )}
      >
        <ManagedAgentDirectoryProvider
          enabled={layout.activeView === 'terminal' && activeProjectExtension === 'agent-directory'}
        >
          <div
            ref={responsive.shellRef}
            className="flex flex-row flex-1 min-h-0 overflow-hidden"
            // Why the verdict is always present rather than only for the Agent-session area: every
            // area that mounts a collection column is subject to the same policy now, and a hook that
            // vanishes for two of the three areas is a hook nothing can measure against.
            data-collection-center-constrained={String(responsive.policy.centerConstrained)}
          >
            {/* Why: keep the non-workspace titlebar inside this left+center wrapper so it doesn't span over the right-sidebar column. */}
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
              {/* Why: workspace view drops the full-width titlebar so tab groups extend to the top; settings/landing/tasks keep it. */}
              {!layout.leftTitlebarChromeLayout.shouldMount ? (
                <div className="titlebar">
                  <div className="flex items-center shrink-0 mr-2">{titlebarLeftControls}</div>
                  {titlebarMainStrip}
                </div>
              ) : null}
              <div className="flex flex-row flex-1 min-h-0 overflow-hidden">
                {layout.showSidebar ? (
                  layout.leftTitlebarChromeLayout.shouldMount ? (
                    /* Why: when the sidebar is collapsed, take this titlebar-height header out of flex layout so the terminal/editor reclaim the left edge. */
                    <div
                      className={`flex min-h-0 flex-col shrink-0${layout.sidebarOpen ? '' : ' relative w-0 overflow-visible'}`}
                      // Why no fixed width: the sidebar is resized in the DOM during a drag and only committed
                      // on release, so a persisted width here would pin the center column until then and the
                      // two would overlap mid-drag; the wrapper takes its children's live width instead.
                    >
                      <div
                        // Why: floating titlebar-left occludes the center column's border-l seam; border-r restores that line, w-max sizes it to its own controls.
                        className={`titlebar-left relative${
                          layout.leftTitlebarChromeLayout.isFloating
                            ? ' titlebar-left-floating absolute top-0 left-0 z-10 w-max border-r border-border'
                            : ''
                        }`}
                        style={{
                          // Why: custom sidebar appearances are scoped to the sidebar root; mirror those vars onto the header in the same left-column panel.
                          ...(layout.sidebarOpen ? layout.leftSidebarStyle : undefined),
                          // History controls sit above the adjacent collection without widening navigation.
                          overflow:
                            layout.showNavigationRail && !showWorktreeCollection
                              ? 'visible'
                              : undefined,
                          // Why: size from the wrapper's live width so the header tracks in-flight drag resizes (persisted to Zustand only on mouseup).
                          // width 0 + min-width 100%: the header follows the sidebar but adds nothing to the
                          // column's own width, so traffic lights + app name can never widen the column.
                          ...(layout.sidebarOpen ? { width: 0, minWidth: '100%' } : {})
                        }}
                      >
                        {titlebarLeftControls}
                      </div>
                      {/* Why: flex-1/min-h-0 slot needed under the fixed 36px header, else the sidebar collapses to content height and loses its scroll viewport. */}
                      <div className="flex min-h-0 flex-1">
                        {layout.showNavigationRail ? (
                          <AppNavigationRail style={layout.leftSidebarStyle} />
                        ) : null}
                        {showWorktreeCollection ? (
                          <WorktreeSidebar layout={layout} scrollRefs={sidebarScrollRefs} />
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <>
                      {layout.showNavigationRail ? (
                        <AppNavigationRail style={layout.leftSidebarStyle} />
                      ) : null}
                      {showWorktreeCollection ? (
                        <WorktreeSidebar layout={layout} scrollRefs={sidebarScrollRefs} />
                      ) : null}
                    </>
                  )
                ) : null}
                <div className="flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden">
                  {/* Why: automations/artifacts/super-factory own their page headers; the stacked titlebar would be an empty 36px stripe. */}
                  {/* Rooms and Agent chats draw their own 36px column headers into the top band. */}
                  {layout.stackedSidebarOpen &&
                  layout.activeView !== 'automations' &&
                  layout.activeView !== 'artifacts' &&
                  layout.activeView !== 'super-factory' &&
                  !(
                    layout.activeView === 'terminal' &&
                    (activeProjectExtension === 'rooms' || activeProjectExtension === 'agent-chats')
                  ) ? (
                    <div className="titlebar">{titlebarMainStrip}</div>
                  ) : null}
                  {/* Why each area's state is provided here rather than inside either of its columns:
                    the collection column and the workspace column are siblings now, so this is the
                    lowest place that contains both. The flags turn the work on and off without
                    moving the elements, because moving them would remount the terminal workbench
                    below every time the reader left an area. */}
                  <RoomWorkspaceProvider enabled={collectionIsRoom}>
                    <div
                      className="relative flex flex-1 min-w-0 min-h-0 overflow-hidden"
                      style={layout.collectionHeaderInsetStyle}
                    >
                      <CollectionRegion
                        active={collectionActive}
                        collectionRef={responsive.collectionRef}
                        mode={responsive.policy.collectionMode}
                        overlayOpen={responsive.collectionOverlayOpen}
                        onOverlayOpenChange={responsive.setCollectionOverlayOpen}
                        overlayLabel={
                          collectionIsSubmenu
                            ? translate('agentStudio.leftSubmenu.show', 'Show {{title}}', {
                                title: submenuTitle ?? ''
                              })
                            : collectionIsRoom
                              ? translate('agentStudio.roomV2.showRoomList', 'Show Room list')
                              : translate('agentStudio.directory.openOverlay', 'Conversations')
                        }
                        closeLabel={
                          collectionIsSubmenu
                            ? translate('agentStudio.leftSubmenu.hide', 'Hide {{title}}', {
                                title: submenuTitle ?? ''
                              })
                            : collectionIsRoom
                              ? translate('agentStudio.roomV2.hideRoomList', 'Hide Room list')
                              : translate(
                                  'agentStudio.directory.closeOverlay',
                                  'Close conversations'
                                )
                        }
                      >
                        {collectionIsSubmenu ? (
                          <LeftSubmenuPane
                            embedded={responsive.policy.collectionMode === 'overlay'}
                          />
                        ) : collectionIsRoom ? (
                          <RoomListPane embedded={responsive.policy.collectionMode === 'overlay'} />
                        ) : (
                          <AgentChatCollection
                            embedded={responsive.policy.collectionMode === 'overlay'}
                          />
                        )}
                      </CollectionRegion>
                      {/* Why: match the RightSidebar header's 36px/top-0 so the toggle's vertical center is identical open vs closed — else the icon jitters. */}
                      {layout.workspaceChromeActive && !layout.rightSidebarOpen && (
                        <div
                          className="absolute top-0 z-40 flex items-center h-[36px]"
                          style={
                            {
                              // Why: --window-controls-width keeps the toggle clear of the fixed window-controls overlay (138px on custom chrome, 0px otherwise); no internal spacer — one would cover the pane-actions Ellipsis button with an unclickable div.
                              right: 'var(--window-controls-width)',
                              WebkitAppRegion: 'no-drag'
                            } as React.CSSProperties
                          }
                        >
                          {layout.showRightSidebarControls ? <RightSidebarToggle /> : null}
                        </div>
                      )}
                      <div
                        className={
                          easelActive
                            ? 'grid flex-1 min-w-0 min-h-0 grid-rows-[auto_minmax(0,1fr)_auto]'
                            : 'flex flex-1 min-w-0 min-h-0 flex-col'
                        }
                        style={easelActive ? easelGridStyle(easelLayout) : undefined}
                      >
                        {agentChatsActive ? <AgentChatHeader /> : null}
                        <AgentChatOverviewColumn active={agentChatsActive}>
                          {layout.shouldMountTerminalWorkbench ? (
                            <TerminalWorkbenchContainer
                              isVisible={layout.terminalWorkbenchVisible}
                              className={easelActive ? 'col-start-2 row-start-2' : undefined}
                            >
                              <Suspense fallback={null}>
                                <RecoverableRenderErrorBoundary
                                  boundaryId="terminal.workbench"
                                  surface="terminal-workbench"
                                  resetKey="terminal"
                                  title={translate(
                                    'auto.App.5a9519aef0',
                                    'The workspace workbench hit an error.'
                                  )}
                                  description={translate(
                                    'auto.App.98d4ea2823',
                                    'Terminal, browser, or editor rendering failed in this workspace. Retry to remount it.'
                                  )}
                                >
                                  <Terminal />
                                </RecoverableRenderErrorBoundary>
                              </Suspense>
                            </TerminalWorkbenchContainer>
                          ) : null}
                          <Suspense fallback={null}>
                            <RecoverableRenderErrorBoundary
                              boundaryId={`page.${layout.activeView}`}
                              surface="page"
                              resetKey={`${layout.activeView}.${activeProjectExtension ?? 'none'}`}
                              title={translate('auto.App.b7a714db1e', 'This page hit an error.')}
                              description={translate(
                                'auto.App.03a14f6b5b',
                                'Retry the page or navigate to another Orca surface.'
                              )}
                            >
                              <ActivePage layout={layout} />
                            </RecoverableRenderErrorBoundary>
                          </Suspense>
                        </AgentChatOverviewColumn>
                      </div>
                    </div>
                  </RoomWorkspaceProvider>
                </div>
              </div>
            </div>
            {/* Why: keep the shell mounted for layout stability (heavy panels disconnect while closed); unmount on the distraction-free tasks view. */}
            <RightSidebarSuppressedNotice responsive={responsive} />
            <div
              className={responsive.policy.suppressRightSidebar ? 'hidden' : 'contents'}
              data-agent-chat-right-suppressed={String(responsive.policy.suppressRightSidebar)}
            >
              {layout.showRightSidebarControls ? (
                <RecoverableRenderErrorBoundary
                  boundaryId="right-sidebar"
                  surface="right-sidebar"
                  resetKey={
                    layout.rightSidebarTab === 'explorer'
                      ? `${layout.rightSidebarTab}:${layout.rightSidebarExplorerView}`
                      : layout.rightSidebarTab
                  }
                  title={translate('auto.App.ed6b168d00', 'The right sidebar hit an error.')}
                  description={translate(
                    'auto.App.8d1e160ed1',
                    'Retry the sidebar or switch tabs to reload this surface.'
                  )}
                >
                  <RightSidebar />
                </RecoverableRenderErrorBoundary>
              ) : null}
            </div>
          </div>
        </ManagedAgentDirectoryProvider>
      </RecoverableRenderErrorBoundary>
    </BusinessDetailsProvider>
  )
}
