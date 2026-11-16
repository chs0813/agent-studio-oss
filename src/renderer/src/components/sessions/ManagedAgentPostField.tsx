import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'

const selectClass =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring'

/** "Group / Department / Team" for a unit, stopping at a broken or cyclic parent chain. */
function unitPath(snapshot: ManagedAgentDirectorySnapshot, unitId: string | null | undefined) {
  const units = snapshot.organizationUnits ?? []
  const names: string[] = []
  const seen = new Set<string>()
  let current = units.find((unit) => unit.id === unitId)
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    names.unshift(current.name)
    current = units.find((unit) => unit.id === current?.parentId)
  }
  return names.join(' / ')
}

/** Organization-wide seats already filled in a post. */
export function postSeatCount(snapshot: ManagedAgentDirectorySnapshot, postId: string): number {
  return snapshot.profiles.filter((profile) =>
    profile.assignments.some(
      (assignment) => assignment.projectId === null && assignment.roleIds.includes(postId)
    )
  ).length
}

/**
 * Where the new Agent sits in the org chart. Taking a seat is what lets a squad route work to it;
 * the first seat in a post leads it.
 */
export function ManagedAgentPostField({
  snapshot,
  value,
  onChange,
  disabled
}: {
  snapshot: ManagedAgentDirectorySnapshot
  value: string | null
  onChange: (postId: string | null) => void
  disabled?: boolean
}): React.JSX.Element {
  const posts = snapshot.roles
    .map((post) => ({ post, path: unitPath(snapshot, post.organizationUnitId) }))
    .toSorted((a, b) => a.path.localeCompare(b.path) || a.post.name.localeCompare(b.post.name))
  const seats = value ? postSeatCount(snapshot, value) : 0
  return (
    <label className="grid content-start gap-1.5 text-sm">
      <span className="font-medium">
        {copy('placement')}{' '}
        <span className="font-normal text-muted-foreground">{copy('optional')}</span>
      </span>
      <select
        aria-label={copy('placement')}
        data-create-agent-post
        className={selectClass}
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">{copy('noPost')}</option>
        {posts.map(({ post, path }) => (
          <option key={post.id} value={post.id}>
            {path ? `${path} / ${post.name}` : post.name}
          </option>
        ))}
      </select>
      <span className="text-xs text-muted-foreground">
        {value
          ? seats === 0
            ? copy('becomesLead')
            : copy('becomesSeat', { count: seats + 1 })
          : copy('placeLater')}
      </span>
    </label>
  )
}
