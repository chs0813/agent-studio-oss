import { roleTemplateCopy } from '@/i18n/managed-agent-role-template-copy'
import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type {
  ManagedAgentRoleTemplateApplication,
  ManagedAgentRoleTemplateSelection
} from '../../../../shared/managed-agent-role-template-types'
import {
  currentRoleTemplates,
  findRoleTemplate,
  roleTemplateUpdate,
  type RoleLibraryEntry
} from '../../../../shared/role-library'
import { ManagedAgentRolePicker } from './ManagedAgentRolePicker'
import { ManagedAgentRolePreview } from './ManagedAgentRolePreview'

const noApplications: readonly ManagedAgentRoleTemplateApplication[] = []

function selectionOf(entry: RoleLibraryEntry | null): ManagedAgentRoleTemplateSelection | null {
  return entry
    ? { templateId: entry.id, version: entry.version, contentHash: entry.contentHash }
    : null
}

/**
 * An existing Agent's role, edited with the same picker as creation. The pinned version stays until
 * the user takes the offered update; the last applied context shows the role is actually in use.
 */
export function ManagedAgentRoleAssignment({
  snapshot,
  supported,
  selection,
  customization,
  applications = noApplications,
  disabled,
  onChange
}: {
  snapshot: ManagedAgentDirectorySnapshot
  supported: boolean
  selection: ManagedAgentRoleTemplateSelection | null
  customization: string
  applications?: readonly ManagedAgentRoleTemplateApplication[]
  disabled: boolean
  onChange: (selection: ManagedAgentRoleTemplateSelection | null, customization: string) => void
}): React.JSX.Element {
  const custom = snapshot.roleTemplates
  const role = selection
    ? (findRoleTemplate(selection.templateId, selection.version, custom) ?? null)
    : null
  const update = roleTemplateUpdate(selection, custom)
  const last = applications.at(-1)
  return (
    <section className="grid gap-3" data-agent-role-assignment>
      <span className="text-sm font-medium">{copy('role')}</span>
      {supported ? (
        <ManagedAgentRolePicker
          roles={currentRoleTemplates(custom)}
          selected={role}
          disabled={disabled}
          onSelect={(entry) => onChange(selectionOf(entry), customization)}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{copy('roleUnavailable')}</p>
      )}
      <ManagedAgentRolePreview
        role={role}
        update={supported ? update : null}
        onUpdate={(entry) => onChange(selectionOf(entry), customization)}
        customization={customization}
        onCustomization={(value) => onChange(selection, value)}
        disabled={disabled || !supported}
      />
      <p className="text-xs text-muted-foreground" data-agent-role-template-application>
        {roleTemplateCopy(
          last ? (last.evidence === 'native-completed' ? 'nativeCompleted' : 'accepted') : 'pending'
        )}
        {last
          ? ` · ${copy('version', { version: last.version })} · ${new Date(last.acceptedAt).toLocaleString()}`
          : ''}
      </p>
    </section>
  )
}
