import {
  Archive,
  ArchiveRestore,
  Copy,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Users
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'

export function RoomHeaderActions({
  refreshing,
  mutating,
  archived,
  onRefresh,
  onEdit,
  onMembers,
  onDuplicate,
  onArchive
}: {
  refreshing: boolean
  mutating: boolean
  archived: boolean
  onRefresh: () => void
  onEdit: () => void
  /** Opens member management (add, remove, 換新會話). */
  onMembers: () => void
  onDuplicate: () => void
  /** Archives an open Room, or restores an archived one. */
  onArchive: () => void
}): React.JSX.Element {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onRefresh}
        aria-label={translate('agentStudio.roomV2.refresh', '刷新 Room')}
      >
        <RefreshCw className={cn(refreshing && 'animate-spin')} />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={translate('agentStudio.roomV2.moreActions', '更多 Room 操作')}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {/* Why every change to the Room lives here: the details pane only shows facts. */}
          <DropdownMenuItem disabled={mutating} onSelect={onEdit}>
            <Pencil />
            {translate('agentStudio.roomV2.edit', '编辑 Room')}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={mutating} onSelect={onMembers} data-room-members-entry>
            <Users />
            {translate('agentStudio.roomV2.manageMembers', '成员管理')}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={mutating} onSelect={onDuplicate}>
            <Copy />
            {translate('agentStudio.roomV2.duplicate', '复制 Room')}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={mutating} onSelect={onArchive}>
            {archived ? <ArchiveRestore /> : <Archive />}
            {archived
              ? translate('agentStudio.listArchive.restore', '恢复')
              : translate('agentStudio.roomV2.archive', '归档 Room')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
