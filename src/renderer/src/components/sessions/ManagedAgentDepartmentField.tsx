import { Input } from '@/components/ui/input'
import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import { departmentPostSeats } from '../../../../shared/studio-department-seat'
import type { StudioDepartmentChoice } from '../../../../shared/studio-agent-workspace'

export type DepartmentChoice = StudioDepartmentChoice

const selectClass =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring'
const NEW = '__new__'

/** The department's lead post, for the "reports to" hint; null while that post is empty. */
function departmentLead(snapshot: ManagedAgentDirectorySnapshot, unitId: string): string | null {
  const leadPostId = snapshot.organizationUnits?.find((unit) => unit.id === unitId)?.leadRoleId
  if (!leadPostId || departmentPostSeats(snapshot, leadPostId) === 0) {
    return null
  }
  return snapshot.roles.find((role) => role.id === leadPostId)?.name ?? null
}

/**
 * Which department the new Agent joins — an existing one, a new one, or none yet. The reporting
 * line is not asked for: it follows from the department (see planDepartmentSeat).
 */
export function ManagedAgentDepartmentField({
  snapshot,
  value,
  onChange,
  postId,
  onPostChange,
  disabled
}: {
  snapshot: ManagedAgentDirectorySnapshot
  value: DepartmentChoice
  onChange: (choice: DepartmentChoice) => void
  /** An existing post in the chosen department; null lets the department decide. */
  postId: string | null
  onPostChange: (postId: string | null) => void
  disabled?: boolean
}): React.JSX.Element {
  const departments = (snapshot.organizationUnits ?? []).filter((unit) => unit.kind !== 'group')
  const lead = value.kind === 'existing' ? departmentLead(snapshot, value.unitId) : null
  const posts =
    value.kind === 'existing'
      ? snapshot.roles.filter((role) => role.organizationUnitId === value.unitId)
      : []
  const chosenPost = posts.find((post) => post.id === postId)
  const chosenSeats = chosenPost ? departmentPostSeats(snapshot, chosenPost.id) : 0
  const hint = chosenPost
    ? chosenSeats === 0
      ? copy('becomesLead')
      : copy('becomesSeat', { count: chosenSeats + 1 })
    : value.kind === 'none'
      ? copy('departmentLater')
      : value.kind === 'new'
        ? copy('leadsNewDepartment')
        : lead
          ? copy('joinsDepartment', { lead })
          : copy('leadsDepartment')
  return (
    <div className="grid content-start gap-1.5 text-sm">
      <label className="grid gap-1.5">
        <span className="font-medium">
          {copy('department')}{' '}
          <span className="font-normal text-muted-foreground">{copy('optional')}</span>
        </span>
        <select
          aria-label={copy('department')}
          data-create-agent-department
          className={selectClass}
          value={value.kind === 'existing' ? value.unitId : value.kind === 'new' ? NEW : ''}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value
            onPostChange(null)
            onChange(
              next === NEW
                ? { kind: 'new', name: '' }
                : next
                  ? { kind: 'existing', unitId: next }
                  : { kind: 'none' }
            )
          }}
        >
          <option value="">{copy('noDepartment')}</option>
          {departments.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.name}
            </option>
          ))}
          <option value={NEW}>{copy('newDepartment')}</option>
        </select>
      </label>
      {posts.length ? (
        <select
          aria-label={copy('post')}
          data-create-agent-department-post
          className={selectClass}
          value={chosenPost?.id ?? ''}
          disabled={disabled}
          onChange={(event) => onPostChange(event.target.value || null)}
        >
          <option value="">{copy('postAuto')}</option>
          {posts.map((post) => (
            <option key={post.id} value={post.id}>
              {post.name}
              {departmentPostSeats(snapshot, post.id) === 0 ? ` · ${copy('postVacant')}` : ''}
            </option>
          ))}
        </select>
      ) : null}
      {value.kind === 'new' ? (
        <Input
          aria-label={copy('newDepartmentName')}
          data-create-agent-new-department
          placeholder={copy('newDepartmentName')}
          value={value.name}
          maxLength={80}
          disabled={disabled}
          onChange={(event) => onChange({ kind: 'new', name: event.target.value })}
        />
      ) : null}
      <span className="text-xs text-muted-foreground">{hint}</span>
    </div>
  )
}
