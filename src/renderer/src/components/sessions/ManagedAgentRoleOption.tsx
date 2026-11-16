import type { ManagedAgentRole } from '../../../../shared/managed-agent-directory-types'

/**
 * One role checkbox in an agent profile. Why the description is clamped: role descriptions are
 * full operating instructions, and printing every one in full turned the profile into pages of
 * text. The whole description stays on hover and in the role library.
 */
export function ManagedAgentRoleOption({
  role,
  checked,
  onToggle
}: {
  role: ManagedAgentRole
  checked: boolean
  onToggle: (checked: boolean) => void
}): React.JSX.Element {
  return (
    <label className="flex items-start gap-2 text-sm" title={role.responsibilities}>
      <input
        type="checkbox"
        aria-label={role.name}
        data-agent-profile-role={role.id}
        checked={checked}
        onChange={(event) => onToggle(event.target.checked)}
        className="mt-0.5 size-4 accent-primary"
      />
      <span className="min-w-0">
        <span className="block">{role.name}</span>
        {role.responsibilities && (
          <span
            className={`block text-xs text-muted-foreground ${checked ? 'line-clamp-2' : 'line-clamp-1'}`}
          >
            {role.responsibilities}
          </span>
        )}
      </span>
    </label>
  )
}
