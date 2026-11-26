import { useState } from 'react'
import { useAppStore } from '@/store'
import { Loader2, Plus, Search } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { translate } from '@/i18n/i18n'
import { translateProjectExtension } from '@/i18n/project-extension-copy'
import { cn } from '@/lib/utils'
import { RoomCreateDialog } from './RoomCreateDialog'
import RoomListItem from './RoomListItem'
import {
  ArchivedViewBanner,
  ArchivedViewToggle,
  ListRowArchiveButton
} from '../list-archive/ListArchive'
import { createIdempotencyKey } from './use-room-mutation'
import { usePendingApprovalTargets } from '../native-chat/use-pending-native-approvals'
import { useRoomListWidth } from './use-room-list-width'
import { useRoomWorkspace } from './room-workspace-context'

/**
 * The Room list, i.e. the collection column for the Room area.
 *
 * Why it is a component of its own rather than the left half of the workspace page: the list is what
 * the global navigation selected — the Rooms inside the Room area — and the conversation is the
 * workspace for whichever of them is chosen. They used to be two halves of one component, which
 * left the collection column empty for this area and put the list beside a list for the
 * Agent-session area.
 *
 * `embedded` mirrors the Agent-session directory: the shell passes it when the column has degraded
 * to an overlay, where the overlay owns the width and the edge, so the list stops sizing itself and
 * stops drawing its own resize handle.
 */
export function RoomListPane({
  embedded = false
}: {
  embedded?: boolean
}): React.JSX.Element | null {
  const workspace = useRoomWorkspace()
  const roomDirectoryMode = useAppStore((state) => state.roomDirectoryMode)
  const { listWidth, beginResize } = useRoomListWidth()
  const pendingApprovals = usePendingApprovalTargets()
  const [showArchived, setShowArchived] = useState(false)
  if (!workspace) {
    return null
  }
  const { model, query, setQuery, visibleRooms, createOpen, setCreateOpen, directory } = workspace
  const activeRooms = visibleRooms.filter(({ room }) => room.status !== 'archived')
  const archivedRooms = visibleRooms.filter(({ room }) => room.status === 'archived')
  const listedRooms = showArchived ? archivedRooms : activeRooms

  return (
    <aside
      className={cn(
        'relative flex h-full min-h-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground',
        // Why the edge is conditional: in overlay mode the shell's column already draws the border
        // that separates it from the conversation, and a second one here reads as a two-pixel seam.
        embedded ? 'w-full flex-1' : 'shrink-0 border-r border-sidebar-border'
      )}
      style={embedded ? undefined : { width: listWidth }}
      data-room-list-pane
      aria-label={translate('agentStudio.roomV2.roomList', 'Room 列表')}
    >
      {!embedded ? (
        <button
          type="button"
          data-room-list-resize-handle
          aria-label={translate('agentStudio.roomV2.resizeList', '调整 Room 列表宽度')}
          title={translate('agentStudio.roomV2.resizeList', '调整 Room 列表宽度')}
          onPointerDown={beginResize}
          className="group absolute right-0 top-0 z-20 flex h-full w-3 cursor-col-resize items-stretch justify-end"
        >
          <span className="h-full w-px bg-transparent transition-colors group-hover:bg-ring/50" />
        </button>
      ) : null}
      {/* Why the right padding grows when embedded: the overlay draws its own close button over
          this header's top-right corner (`right-2`, `size-8`), and the create control is the
          rightmost thing here. The directory collection measured the same collision at 28px of
          overlap, which makes the create control unpressable; this header reserves the same 40px
          rather than relying on the create button happening to be narrower. */}
      <header
        className={cn(
          // 36px: this column's part of the window's one top bar (see the Agent directory).
          'flex h-9 shrink-0 items-center gap-2 border-b border-sidebar-border',
          embedded ? 'pl-3 pr-10' : 'pl-3 pr-2'
        )}
        style={
          !embedded
            ? { paddingLeft: 'calc(0.75rem + var(--collection-header-left-inset, 0px))' }
            : undefined
        }
      >
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <h1 className="truncate text-sm font-semibold">
            {roomDirectoryMode === 'discussion'
              ? translate('agentStudio.navigation.discussions', '讨论')
              : translateProjectExtension('rooms')}
          </h1>
        </div>
        <ArchivedViewToggle
          pressed={showArchived}
          count={archivedRooms.length}
          onPressedChange={setShowArchived}
        />
        {/* Why the create entry is a control on the collection's own header row rather than a
            full-width row at the top of the list: a chat list is where the eye already is when
            the reader decides to start something, but a row spent on a control the reader only
            sometimes wants is a row every visit pays for. It is present even when the list is
            empty, so an empty list needs no call to action of its own. */}
        <Button
          variant="ghost"
          size="icon-sm"
          data-room-create-entry
          onClick={() => setCreateOpen(true)}
          disabled={!model.ready}
          aria-label={translate('agentStudio.roomV2.newGroupChat', '新建群聊')}
        >
          <Plus />
        </Button>
      </header>
      <div className="border-b border-sidebar-border p-3">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-8 bg-sidebar pl-8 text-xs"
            placeholder={translate('agentStudio.roomV2.searchCount', '搜索 {{count}} 个 Room…', {
              count: listedRooms.length
            })}
          />
        </div>
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-2">
        {model.loading && visibleRooms.length === 0 ? (
          <div className="flex justify-center py-10 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : (
          <div className="space-y-0.5">
            {showArchived ? <ArchivedViewBanner count={listedRooms.length} /> : null}
            {showArchived && listedRooms.length === 0 ? (
              <div className="px-2 py-10 text-center text-xs text-muted-foreground">
                {translate('agentStudio.listArchive.emptyArchived', '没有已归档的会话')}
              </div>
            ) : null}
            {listedRooms.map((overview) => (
              <div key={overview.room.id} className="group/list-row relative">
                <RoomListItem
                  overview={overview}
                  current={overview.room.id === model.selectedRoomId}
                  onSelect={() => model.selectRoom(overview.room.id)}
                  awaitingApproval={(overview.conversationSessionIds ?? []).some((id) =>
                    pendingApprovals.sessionIds.has(id)
                  )}
                />
                <ListRowArchiveButton
                  archived={showArchived}
                  name={overview.room.title}
                  onClick={() =>
                    void model
                      .updateRoom({
                        roomId: overview.room.id,
                        status: showArchived ? 'active' : 'archived',
                        idempotencyKey: createIdempotencyKey('room-archive')
                      })
                      .catch(() => undefined)
                  }
                />
              </div>
            ))}
          </div>
        )}
      </div>
      <RoomCreateDialog
        defaultMode={roomDirectoryMode ?? 'group'}
        open={createOpen}
        agents={model.managedAgents}
        discovered={directory.discoveredAgents}
        discovering={directory.discoveringAgents}
        busy={model.mutating}
        error={model.error}
        onOpenChange={setCreateOpen}
        onCreate={model.createRoom}
        onCreated={model.refresh}
      />
    </aside>
  )
}
