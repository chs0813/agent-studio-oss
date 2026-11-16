import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { profileCopy as copy, profileFailure } from '@/i18n/managed-agent-profile-copy'
import {
  emptyAgentAssignments,
  type ManagedAgentAssignment,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import { useManagedAgentDirectoryGovernance } from './use-managed-agent-directory-governance'
import { ManagedAgentProfileFields } from './ManagedAgentProfileFields'
import { ManagedAgentAccessPanel } from './ManagedAgentAccessPanel'
import { ManagedAgentRoleAssignment } from './ManagedAgentRoleAssignment'
import type { ManagedAgentRoleTemplateSelection } from '../../../../shared/managed-agent-role-template-types'
import { managedAgentRoleTemplateRuntimeSupports } from '../../../../shared/managed-agent-role-template-catalog'
import { tierModel, type ModelTier } from '../../../../shared/studio-model-tiers'
import { ManagedAgentModelTierField } from './ManagedAgentModelTierField'

export function ManagedAgentProfileEditor({
  agentId,
  system = ''
}: {
  agentId: string
  system?: string
}) {
  const governance = useManagedAgentDirectoryGovernance()
  const [draft, setDraft] = useState<{
    assignments: ManagedAgentAssignment[]
    revision: number
    roleTemplate: ManagedAgentRoleTemplateSelection | null
    templateCustomization: string
    modelTier: ModelTier | null
  } | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const profile = governance.snapshot?.profiles.find((entry) => entry.agentId === agentId)
  const current = draft ?? {
    assignments: profile?.assignments ?? emptyAgentAssignments(),
    revision: profile?.revision ?? 0,
    roleTemplate: profile?.roleTemplate ?? null,
    templateCustomization: profile?.templateCustomization ?? '',
    modelTier: profile?.modelTier ?? null
  }
  const accept = (snapshot: ManagedAgentDirectorySnapshot) => {
    const latest = snapshot.profiles.find((entry) => entry.agentId === agentId)
    setDraft({
      assignments: latest?.assignments ?? emptyAgentAssignments(),
      revision: latest?.revision ?? 0,
      roleTemplate: latest?.roleTemplate ?? null,
      templateCustomization: latest?.templateCustomization ?? '',
      modelTier: latest?.modelTier ?? null
    })
  }
  const save = async () => {
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const next = await governance.saveProfile({
        agentId,
        expectedRevision: current.revision,
        assignments: current.assignments,
        ...(current.modelTier !== (profile?.modelTier ?? null)
          ? { modelTier: current.modelTier }
          : {}),
        ...(governance.snapshot?.roleTemplateApplicationMode ||
        governance.snapshot?.roleTemplateSystems
          ? {
              roleTemplate: current.roleTemplate,
              templateCustomization: current.templateCustomization
            }
          : {})
      })
      accept(next)
      setSaved(true)
    } catch (cause) {
      setError(profileFailure(cause))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="grid gap-4 border-t border-border p-5" data-agent-profile-editor>
      {!governance.snapshot ? (
        <p
          role={governance.error && governance.error !== copy('unavailable') ? 'alert' : 'status'}
          className="text-sm text-muted-foreground"
        >
          {governance.error || copy('loading')}
        </p>
      ) : (
        <>
          <ManagedAgentProfileFields
            snapshot={governance.snapshot}
            assignments={current.assignments}
            disabled={saving || governance.loading}
            onChange={(assignments) => {
              setDraft({ ...current, assignments })
              setSaved(false)
            }}
          />
          <ManagedAgentRoleAssignment
            snapshot={governance.snapshot}
            supported={managedAgentRoleTemplateRuntimeSupports(governance.snapshot, system)}
            selection={current.roleTemplate}
            customization={current.templateCustomization}
            applications={profile?.templateApplications}
            disabled={saving || governance.loading}
            onChange={(roleTemplate, templateCustomization) => {
              setDraft({ ...current, roleTemplate, templateCustomization })
              setSaved(false)
            }}
          />
          <ManagedAgentModelTierField
            value={current.modelTier}
            model={
              current.modelTier
                ? tierModel(governance.snapshot.modelTiers, system, current.modelTier)
                : null
            }
            disabled={saving || governance.loading}
            onChange={(modelTier) => {
              setDraft({ ...current, modelTier })
              setSaved(false)
            }}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <ManagedAgentAccessPanel
            agentId={agentId}
            access={governance.snapshot.access}
            loading={governance.loading}
            onRefresh={() => void governance.reload()}
          />
          {saved && (
            <p role="status" className="text-sm text-muted-foreground">
              {copy('saved')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              data-agent-profile-save
              disabled={saving || governance.loading}
              onClick={() => void save()}
            >
              {copy(saving ? 'saving' : 'save')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={saving || governance.loading}
              onClick={async () => {
                const latest = await governance.reload()
                if (latest) {
                  accept(latest)
                  setError('')
                  setSaved(false)
                }
              }}
            >
              {copy('reload')}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
