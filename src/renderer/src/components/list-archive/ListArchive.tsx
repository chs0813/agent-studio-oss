import { Archive, ArchiveRestore } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'

/**
 * A list row's archive (or restore) action, shown when the row is hovered or focused. It sits
 * beside the row's own button rather than inside it, since a button cannot hold another.
 */
export function ListRowArchiveButton({
  archived,
  name,
  onClick
}: {
  archived: boolean
  name: string
  onClick: () => void
}): React.JSX.Element {
  const label = archived
    ? translate('agentStudio.listArchive.restore', '恢复')
    : translate('agentStudio.listArchive.archive', '归档')
  const Icon = archived ? ArchiveRestore : Archive
  return (
    <button
      type="button"
      data-list-row-archive={archived ? 'restore' : 'archive'}
      onClick={onClick}
      title={label}
      aria-label={`${label} ${name}`}
      className={cn(
        'absolute bottom-2 right-2 z-10 flex size-6 items-center justify-center rounded-md border border-sidebar-border bg-sidebar text-muted-foreground shadow-xs transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-sidebar-ring',
        archived ? 'opacity-100' : 'opacity-0 group-hover/list-row:opacity-100'
      )}
    >
      <Icon className="size-3.5" />
    </button>
  )
}

/**
 * The list header's 「已归档」 switch, the same in every agent system and in Rooms: pressed, the
 * list shows that collection's archived rows; pressed again, the rows in use. It stays in the
 * header so a long list never has to be scrolled to reach it, and it is always there, archived
 * rows or not, so every list looks the same.
 */
export function ArchivedViewToggle({
  pressed,
  count,
  onPressedChange
}: {
  pressed: boolean
  count: number
  onPressedChange: (pressed: boolean) => void
}): React.JSX.Element {
  const label = translate('agentStudio.listArchive.archived', '已归档（{{count}}）', { count })
  return (
    <button
      type="button"
      data-archived-view-toggle
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        'flex size-7 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring',
        pressed
          ? 'bg-sidebar-accent text-foreground ring-1 ring-sidebar-border'
          : 'text-muted-foreground hover:bg-sidebar-accent hover:text-foreground'
      )}
    >
      <Archive className="size-3.5" />
    </button>
  )
}

/** Shown above the archived rows so the reader knows which view the list is in. */
export function ArchivedViewBanner({ count }: { count: number }): React.JSX.Element {
  return (
    <div
      data-archived-view-banner
      className="flex items-center gap-1.5 px-2.5 pb-1 text-xs text-muted-foreground"
    >
      <Archive className="size-3.5" />
      {translate('agentStudio.listArchive.archived', '已归档（{{count}}）', { count })}
    </div>
  )
}
