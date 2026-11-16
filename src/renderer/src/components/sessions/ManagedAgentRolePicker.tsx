import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import type { RoleLibraryEntry, RoleLibraryGroup } from '../../../../shared/role-library'

type Filter = 'all' | RoleLibraryGroup
const FILTERS: Filter[] = ['all', 'studio', 'edict', 'custom']
const GROUP_TAG: Record<RoleLibraryGroup, string> = {
  studio: 'bg-muted text-muted-foreground',
  edict: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  custom: 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
}

export function roleOptionKey(entry: { id: string; version: string }): string {
  return `${entry.id}@${entry.version}`
}

/**
 * Picks one role from the library. Offers the newest version of each role; a pinned older
 * version stays listed so the Agent's current choice is never hidden.
 */
export function ManagedAgentRolePicker({
  roles,
  selected,
  onSelect,
  disabled,
  onManage
}: {
  roles: readonly RoleLibraryEntry[]
  selected: RoleLibraryEntry | null
  onSelect: (entry: RoleLibraryEntry | null) => void
  disabled?: boolean
  onManage?: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const listed =
    selected && !roles.some((entry) => roleOptionKey(entry) === roleOptionKey(selected))
      ? [...roles, selected]
      : roles
  const needle = query.trim().toLowerCase()
  const visible = listed.filter(
    (entry) =>
      (filter === 'all' || entry.group === filter) &&
      (!needle ||
        entry.name.toLowerCase().includes(needle) ||
        entry.content.toLowerCase().includes(needle))
  )
  const groups = FILTERS.filter(
    (entry) => entry === 'all' || listed.some((role) => role.group === entry)
  )
  const option = (entry: RoleLibraryEntry | null) => {
    const active = entry
      ? selected !== null && roleOptionKey(entry) === roleOptionKey(selected)
      : selected === null
    return (
      <button
        key={entry ? roleOptionKey(entry) : 'none'}
        type="button"
        role="option"
        aria-selected={active}
        disabled={disabled}
        data-agent-role-option={entry ? roleOptionKey(entry) : ''}
        onClick={() => onSelect(entry)}
        className={cn(
          'flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm',
          active ? 'bg-accent ring-1 ring-ring' : 'hover:bg-accent/60'
        )}
      >
        <span className={cn('min-w-0 flex-1 truncate', entry && 'font-medium')}>
          {entry ? entry.name : copy('noRole')}
        </span>
        {entry ? (
          <span
            className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px]', GROUP_TAG[entry.group])}
          >
            {copy(entry.group)} · {copy('version', { version: entry.version })}
          </span>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">{copy('noRoleHint')}</span>
        )}
      </button>
    )
  }
  return (
    <div className="grid gap-2" data-agent-role-picker>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={copy('searchRoles')}
          placeholder={copy('searchRoles')}
          value={query}
          disabled={disabled}
          onChange={(event) => setQuery(event.target.value)}
          className="h-8 min-w-40 flex-1"
        />
        <div role="tablist" className="flex rounded-md bg-muted p-0.5">
          {groups.map((entry) => (
            <button
              key={entry}
              type="button"
              role="tab"
              aria-selected={filter === entry}
              onClick={() => setFilter(entry)}
              className={cn(
                'rounded px-2 py-1 text-xs',
                filter === entry ? 'bg-background shadow-sm' : 'text-muted-foreground'
              )}
            >
              {copy(entry)}
            </button>
          ))}
        </div>
        {onManage ? (
          <button
            type="button"
            className="text-xs text-primary underline-offset-2 hover:underline"
            onClick={onManage}
          >
            {copy('manageRoles')}
          </button>
        ) : null}
      </div>
      <div
        role="listbox"
        aria-label={copy('role')}
        className="scrollbar-sleek grid max-h-56 gap-0.5 overflow-y-auto rounded-md border border-border p-1"
      >
        {!needle && filter === 'all' ? option(null) : null}
        {visible.map((entry) => option(entry))}
        {visible.length === 0 ? (
          <p className="px-2.5 py-2 text-sm text-muted-foreground">{copy('noMatch')}</p>
        ) : null}
      </div>
    </div>
  )
}
