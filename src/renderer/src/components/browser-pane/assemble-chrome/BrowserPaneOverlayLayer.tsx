import { memo, useCallback, useMemo } from 'react'
import { registerBrowserOverlaySlotViewport } from '../host-guest/browser-page-viewport'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../../store'
import type { BrowserTab as BrowserTabState } from '../../../../../shared/browser-workspace-types'
import type { Tab, TabGroup } from '../../../../../shared/tab-types'
import BrowserPane from './browser-workspace-pane'
import { DeferredBrowserContent } from './DeferredBrowserContent'
import type { BrowserChromeShortcutScope } from '../describe-page/browser-page-types'
import { tabGroupBodyAnchorName } from '../../tab-group/tab-group-body-anchor'
import {
  collectBrowserPageIds,
  useBrowserGuestPaintRetention
} from '../host-guest/browser-guest-paint-retention'
import {
  isClientHostedBrowserRowSelectionLive,
  useClientHostedBrowserRowSelection,
  useClientHostedBrowserRows
} from '@/lib/pane-manager/client-hosted-browser-row-state'
import { ClientHostedBrowserHostRowPane } from '../client-hosted-browser-host-row-pane'
import { useAnyBrowserPageMountAdmission } from '../host-guest/browser-page-mount-admission'
import {
  useBrowserPageHostClaim,
  useBrowserWorktreeHostVisibility
} from '../page-layer/browser-page-hosts'
import {
  browserSlotPlacementKey,
  browserSlotStyle,
  resolveBrowserSlotPlacement
} from '../page-layer/browser-slot-placement'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/constants'

// Why: Electron <webview> destroys its guest on DOM reparent, so every BrowserPane renders once
// in the app-level page layer; showing it somewhere else (another group, the floating panel,
// the chat side panel) only swaps the slot's CSS position-anchor.

type BrowserOverlayAssignment = {
  groupId: string
  isActiveInGroup: boolean
}

const EMPTY_BROWSER_TABS: readonly BrowserTabState[] = []
const EMPTY_UNIFIED_TABS: readonly Tab[] = []
const EMPTY_GROUPS: readonly TabGroup[] = []

type BrowserOverlaySlotProps = {
  browserTab: BrowserTabState
  isWorktreeActive: boolean
  // Why: undefined = orphan tab (in browserTabs but not referenced by any group's unified-tab list); it is never aligned to a group.
  groupId: string | undefined
  /** The tab is its group's active tab and that group is on screen. */
  isActiveInVisibleGroup: boolean
  groupShortcutScope: BrowserChromeShortcutScope
  // Why: the layer is not inside the group layout, so pane focus doesn't bubble to TabGroupPanel; re-sync it here or split-view clicks leave activeGroupIdByWorktree stale.
  onFocusOwningGroup: ((groupId: string) => void) | undefined
}

// Why: memoize each slot so unrelated worktree mutations don't cascade a re-render into every BrowserPane subtree.
const BrowserOverlaySlot = memo(function BrowserOverlaySlot({
  browserTab,
  isWorktreeActive,
  groupId,
  isActiveInVisibleGroup,
  groupShortcutScope,
  onFocusOwningGroup
}: BrowserOverlaySlotProps): React.JSX.Element {
  // Why: persistent page viewports (webview guests) live under this root so they survive BrowserPane chrome unmounts without reparenting.
  const setSlotViewportRef = useCallback(
    (node: HTMLDivElement | null): void => {
      registerBrowserOverlaySlotViewport(browserTab.id, node)
    },
    [browserTab.id]
  )
  const hostClaim = useBrowserPageHostClaim(browserTab.id)
  const browserPageIds = useMemo(() => collectBrowserPageIds([browserTab]), [browserTab])
  const needsGuestPaint = useBrowserGuestPaintRetention(browserPageIds)
  const isMountAdmitted = useAnyBrowserPageMountAdmission(browserPageIds)
  // Why: a host that claims the page (chat side panel, floating panel) wins over the tab group;
  // the group body hosts it only while that group is on screen and shows this tab.
  const placement = resolveBrowserSlotPlacement({
    hostClaim,
    groupAnchorName:
      isActiveInVisibleGroup && groupId !== undefined ? tabGroupBodyAnchorName(groupId) : null,
    retainPaint: needsGuestPaint || isMountAdmitted
  })
  const placementKey = browserSlotPlacementKey(placement)
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- the key encodes every field of placement.
  const style = useMemo(() => browserSlotStyle(placement), [placementKey])
  const isShown = placement.kind === 'hosted'
  const isPaintable = placement.kind !== 'hidden'
  const chromeShortcutScope: BrowserChromeShortcutScope = !isShown
    ? 'inactive'
    : hostClaim
      ? 'focused'
      : groupShortcutScope
  const handleFocus = useCallback(() => {
    if (!hostClaim && groupId !== undefined && onFocusOwningGroup) {
      onFocusOwningGroup(groupId)
    }
  }, [hostClaim, groupId, onFocusOwningGroup])

  return (
    <div
      style={style}
      className="flex min-h-0 flex-col"
      data-browser-overlay-tab-id={browserTab.id}
      data-browser-slot-placement={placement.kind}
      data-browser-slot-host={hostClaim?.kind ?? (isShown ? 'group' : undefined)}
      onPointerDown={handleFocus}
      onFocusCapture={handleFocus}
    >
      <div ref={setSlotViewportRef} className="absolute inset-0 flex min-h-0 flex-col" />
      <DeferredBrowserContent mountEligible={isPaintable} retainMounted={isWorktreeActive}>
        <BrowserPane
          browserTab={browserTab}
          isWorktreeActive={isWorktreeActive}
          isActive={isShown}
          chromeShortcutScope={chromeShortcutScope}
        />
      </DeferredBrowserContent>
    </div>
  )
})

// Why: memoize so parent re-renders on props this layer doesn't consume don't rerun its selector or assignments mapping (focused-split state comes from the store selector below, not props).
const WorktreeBrowserPages = memo(function WorktreeBrowserPages({
  worktreeId
}: {
  worktreeId: string
}): React.JSX.Element {
  const { browserTabs, unifiedTabs, groups, focusedGroupId } = useAppStore(
    useShallow((state) => ({
      browserTabs: state.browserTabsByWorktree[worktreeId] ?? EMPTY_BROWSER_TABS,
      unifiedTabs: state.unifiedTabsByWorktree[worktreeId] ?? EMPTY_UNIFIED_TABS,
      groups: state.groupsByWorktree[worktreeId] ?? EMPTY_GROUPS,
      // Why: the focused split within this worktree; gates the browser Find shortcut so a focused terminal in the same split keeps Cmd/Ctrl+F (#11348).
      focusedGroupId: state.activeGroupIdByWorktree[worktreeId]
    }))
  )
  const visibility = useBrowserWorktreeHostVisibility(worktreeId)
  // Why: the floating workspace is mounted for the app's lifetime, so its pages stay retained.
  const isWorktreeActive = worktreeId === FLOATING_TERMINAL_WORKTREE_ID || visibility.worktreeActive
  const focusGroup = useAppStore((state) => state.focusGroup)
  const knownFocusedGroupId = useMemo(
    () =>
      focusedGroupId !== undefined && groups.some((group) => group.id === focusedGroupId)
        ? focusedGroupId
        : undefined,
    [focusedGroupId, groups]
  )

  // Why: stable identity so BrowserOverlaySlot's memo holds; groupId is passed at call time so one callback serves every slot.
  const focusOwningGroup = useCallback(
    (groupId: string) => focusGroup(worktreeId, groupId),
    [focusGroup, worktreeId]
  )

  // Why: build this lookup outside the zustand selector — a fresh object inside it would break useShallow equality and re-render on every unrelated mutation.
  const groupActiveTabById = useMemo(() => {
    const lookup: Record<string, string | null | undefined> = {}
    for (const group of groups) {
      lookup[group.id] = group.activeTabId
    }
    return lookup
  }, [groups])

  // Map each browser tab to its owning group; tabs not in any group's unified-tab list are transient mid-move "orphans", not a steady state.
  const assignments = useMemo(() => {
    const entries = new Map<string, BrowserOverlayAssignment>()
    for (const tab of unifiedTabs) {
      if (tab.contentType !== 'browser') {
        continue
      }
      entries.set(tab.entityId, {
        groupId: tab.groupId,
        isActiveInGroup: groupActiveTabById[tab.groupId] === tab.id
      })
    }
    return entries
  }, [groupActiveTabById, unifiedTabs])

  return (
    <>
      {browserTabs.map((browserTab) => {
        const assignment = assignments.get(browserTab.id)
        const isActiveInVisibleGroup = Boolean(
          visibility.groupsVisible && assignment && assignment.isActiveInGroup
        )
        const groupShortcutScope: BrowserChromeShortcutScope =
          knownFocusedGroupId === undefined
            ? 'owned-target'
            : assignment?.groupId === knownFocusedGroupId
              ? 'focused'
              : 'inactive'
        return (
          <BrowserOverlaySlot
            key={browserTab.id}
            browserTab={browserTab}
            isWorktreeActive={isWorktreeActive}
            groupId={assignment?.groupId}
            isActiveInVisibleGroup={isActiveInVisibleGroup}
            groupShortcutScope={groupShortcutScope}
            onFocusOwningGroup={focusOwningGroup}
          />
        )
      })}
      {/* Why: last in DOM order so the placeholder paints over whichever guest the group was
          showing — the group's own active tab is untouched, since a client-hosted row owns no
          unified tab to become active. */}
      <ClientHostedBrowserRowOverlaySlot
        worktreeId={worktreeId}
        groups={groups}
        groupsVisible={visibility.groupsVisible}
      />
    </>
  )
})

function ClientHostedBrowserRowOverlaySlot({
  worktreeId,
  groups,
  groupsVisible
}: {
  worktreeId: string
  groups: readonly TabGroup[]
  groupsVisible: boolean
}): React.JSX.Element | null {
  const rows = useClientHostedBrowserRows(worktreeId)
  const selection = useClientHostedBrowserRowSelection()
  const liveSelection =
    selection?.worktreeId === worktreeId && isClientHostedBrowserRowSelectionLive(selection, groups)
      ? selection
      : null
  const selectedRow = liveSelection
    ? rows.find((row) => row.browserPageId === liveSelection.browserPageId)
    : undefined
  const anchorName =
    selectedRow && liveSelection ? tabGroupBodyAnchorName(liveSelection.groupId) : undefined
  const style = useMemo<React.CSSProperties | null>(
    () => (anchorName ? browserSlotStyle({ kind: 'hosted', anchorName, zIndex: undefined }) : null),
    [anchorName]
  )
  if (!selectedRow || !style || !groupsVisible) {
    return null
  }
  return (
    <div
      style={style}
      className="flex min-h-0 flex-col"
      data-client-hosted-browser-host-row-pane={selectedRow.browserPageId}
    >
      <ClientHostedBrowserHostRowPane row={selectedRow} />
    </div>
  )
}

const NO_WORKTREE_IDS: readonly string[] = []

/**
 * The one place browser pages live. Rendered at the end of the app root so every host —
 * tab group bodies, the floating panel, the chat side panel — is laid out before it.
 */
export const BrowserPageLayer = memo(function BrowserPageLayer(): React.JSX.Element {
  const worktreeIds = useAppStore(
    useShallow((state) => {
      const ids = Object.keys(state.browserTabsByWorktree).filter(
        (id) => (state.browserTabsByWorktree[id]?.length ?? 0) > 0
      )
      return ids.length > 0 ? ids : NO_WORKTREE_IDS
    })
  )
  const clientHostedWorktreeIds = useAppStore(
    useShallow((state) => {
      const ids = Object.keys(state.groupsByWorktree)
      return ids.length > 0 ? ids : NO_WORKTREE_IDS
    })
  )
  const ids = useMemo(
    () => Array.from(new Set([...worktreeIds, ...clientHostedWorktreeIds])),
    [worktreeIds, clientHostedWorktreeIds]
  )
  return (
    <div className="contents" data-browser-page-layer="">
      {ids.map((worktreeId) => (
        <WorktreeBrowserPages key={worktreeId} worktreeId={worktreeId} />
      ))}
    </div>
  )
})
export default WorktreeBrowserPages
