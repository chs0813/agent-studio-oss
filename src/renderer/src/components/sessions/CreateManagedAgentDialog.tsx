import { ManagedAgentCreationPlacementFields } from './ManagedAgentCreationPlacementFields'
import { resolveManagedAgentCreationTarget } from './managed-agent-worktree'
import { useState } from 'react'
import { ManagedAgentWorkspaceSection } from './ManagedAgentWorkspaceSection'
import type { ManagedAgentWorkspaceOption } from './managed-agent-workspace-catalog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { RuntimeSystem } from './types'
import { isManagedAgentSystem } from '../../../../shared/managed-agent-types'
import type { ManagedAgentCreationProfile } from '../../../../shared/managed-agent-directory-types'
import { ManagedAgentCodexPolicyField } from './ManagedAgentCodexPolicyField'
import { ManagedAgentSystemPicker } from './ManagedAgentSystemPicker'
import { ManagedAgentRolePicker } from './ManagedAgentRolePicker'
import { ManagedAgentRolePreview } from './ManagedAgentRolePreview'
import { WorkBuddyExpertField } from './WorkBuddyExpertField'
import { useManagedAgentCreationProfile } from './use-managed-agent-creation-profile'
import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import type { RoleLibraryEntry } from '../../../../shared/role-library'
import { profileCopy } from '@/i18n/managed-agent-profile-copy'
import { AGENT_SESSION_SYSTEM_LABELS } from './agent-session-systems'
import { assertManagedAgentNameAvailable } from '../../../../shared/managed-agent-name'
import { managedAgentRegistryFailure } from './managed-agent-name-feedback'
import {
  createManagedAgentInstance,
  effectiveManagedAgentWorkspaceMode,
  suggestManagedAgentName,
  type ManagedAgentWorkspaceMode,
  readManagedAgentInstances,
  type ManagedAgentInstance
} from './managed-agent-registry'

export function CreateManagedAgentDialog(props: Parameters<typeof CreateManagedAgentForm>[0]) {
  return <CreateManagedAgentForm key={`${props.defaultSystem}:${props.open}`} {...props} />
}

function CreateManagedAgentForm({
  open,
  defaultSystem,
  workspaceId,
  workspacePath,
  workspaces,
  canCreateIndependentWorktree,
  onCreateIndependentWorktree,
  onOpenChange,
  onCreated,
  presetPostId,
  onManageRoles
}: {
  open: boolean
  defaultSystem: RuntimeSystem
  workspaceId: string
  workspacePath: string | null
  workspaces?: readonly ManagedAgentWorkspaceOption[]
  canCreateIndependentWorktree: boolean
  onCreateIndependentWorktree?: (args: {
    workspaceId: string
    system: RuntimeSystem
    displayName: string
  }) => Promise<{ workspaceId: string; workspacePath: string | null }>
  onOpenChange: (open: boolean) => void
  /** Opened from a post in the org chart: the Agent takes a seat there. */
  presetPostId?: string | null
  onManageRoles?: () => void
  onCreated: (
    instance: ManagedAgentInstance,
    openImmediately: boolean,
    profile?: ManagedAgentCreationProfile
  ) => Promise<void>
}): React.JSX.Element {
  const profileSupported = typeof window.api?.managedAgents?.getDirectory === 'function'
  const [creationId] = useState(() => `managed-agent-${crypto.randomUUID()}`)
  const [system, setSystem] = useState<RuntimeSystem>(defaultSystem)
  const [typedName, setDisplayName] = useState('')
  const [openImmediately, setOpenImmediately] = useState(true)
  const [selectedMode, setWorkspaceMode] = useState<ManagedAgentWorkspaceMode | null>(null)
  const [creating, setCreating] = useState(false)
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(workspaceId)
  const selectedWorkspace = workspaces?.find((entry) => entry.id === selectedWorkspaceId)
  const independentWorktreeSupported = workspaces
    ? Boolean(selectedWorkspace?.repoId)
    : canCreateIndependentWorktree
  const [codexSandboxMode, setCodexSandboxMode] = useState<'read-only' | undefined>()
  const [nameEdited, setNameEdited] = useState(false)
  const creation = useManagedAgentCreationProfile(system, presetPostId, profileSupported)
  const { profile, codexPolicySupported } = creation
  const workspaceMode = effectiveManagedAgentWorkspaceMode(
    selectedMode,
    creation.supportsDepartmentWorkspace
  )
  // A post's suggested role arrives without a click, so its name is derived rather than typed.
  const displayName =
    nameEdited || typedName
      ? typedName
      : suggestManagedAgentName(creation.role?.name, AGENT_SESSION_SYSTEM_LABELS[system])
  const suggestName = (role: RoleLibraryEntry | null, nextSystem: RuntimeSystem) => {
    if (!nameEdited) {
      setDisplayName(suggestManagedAgentName(role?.name, AGENT_SESSION_SYSTEM_LABELS[nextSystem]))
    }
  }

  const handleCreate = async () => {
    if (creating || !isManagedAgentSystem(system)) {
      return
    }
    setCreating(true)
    try {
      if (profileSupported && !profile) {
        throw new Error(profileCopy('loading'))
      }
      if (creation.department.kind === 'new' && !creation.department.name.trim()) {
        throw new Error(copy('newDepartmentName'))
      }
      const instances = window.api?.managedAgents
        ? await window.api.managedAgents.list()
        : readManagedAgentInstances()
      assertManagedAgentNameAvailable(instances, { id: '', displayName: displayName.trim() })
      if (workspaceMode !== 'department' && workspaces && !selectedWorkspace) {
        throw new Error(
          translate(
            'agentStudio.workflow.workspaceUnavailable',
            'Target workspace was deleted or is currently unreachable'
          )
        )
      }
      if (workspaceMode === 'worktree' && !independentWorktreeSupported) {
        throw new Error(
          translate(
            'agentStudio.createAgent.noWorktreeProject',
            'No project currently selected that supports creating a worktree'
          )
        )
      }
      const placedProfile = profileSupported
        ? await creation.resolveProfile(
            workspaceMode === 'department',
            workspaceMode === 'worktree' ? selectedWorkspace?.repoId : undefined
          )
        : null
      const target = await resolveManagedAgentCreationTarget({
        mode: workspaceMode,
        workspaceId: selectedWorkspaceId,
        workspacePath: selectedWorkspace ? selectedWorkspace.path : workspacePath,
        system,
        displayName,
        workspacePreparation: placedProfile?.workspacePreparation,
        createIndependent: onCreateIndependentWorktree
      })
      const instance = createManagedAgentInstance({
        id: creationId,
        system,
        displayName,
        workspaceId: target.workspaceId,
        workspacePath: target.workspacePath,
        ...(system === 'codex' && codexPolicySupported && codexSandboxMode
          ? { codexSandboxMode }
          : {})
      })
      await (placedProfile
        ? onCreated(instance, openImmediately, placedProfile)
        : onCreated(instance, openImmediately))
      onOpenChange(false)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? managedAgentRegistryFailure(error)
          : translate('agentStudio.createAgent.error', 'Unable to create Agent')
      )
    } finally {
      setCreating(false)
    }
  }

  const workspaceLabel = selectedWorkspace?.displayName ?? workspacePath ?? ''
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-create-managed-agent-dialog
        className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1000px]"
      >
        <DialogHeader className="border-b border-border px-6 py-4">
          <DialogTitle>
            {translate('agentStudio.createAgent.title', 'New Agent instance')}
          </DialogTitle>
          <DialogDescription>{copy('summary')}</DialogDescription>
        </DialogHeader>

        <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row">
          <section className="grid min-w-0 flex-1 content-start gap-5 p-5">
            <div className="grid gap-2">
              <span className="text-sm font-medium">{copy('system')}</span>
              <ManagedAgentSystemPicker
                value={system}
                disabled={creating}
                onChange={(next) => {
                  setSystem(next)
                  suggestName(creation.role, next)
                }}
              />
              {system === 'codex' && codexPolicySupported && (
                <ManagedAgentCodexPolicyField
                  value={codexSandboxMode}
                  onChange={setCodexSandboxMode}
                />
              )}
            </div>

            {profileSupported ? (
              <div className="grid gap-2">
                <span className="text-sm font-medium">
                  {copy('role')}{' '}
                  <span className="font-normal text-muted-foreground">· {copy('roleHint')}</span>
                </span>
                {creation.snapshot ? (
                  creation.roleSupported ? (
                    <ManagedAgentRolePicker
                      roles={creation.roles}
                      selected={creation.role}
                      disabled={creating}
                      onManage={onManageRoles}
                      onSelect={(role) => {
                        creation.setRole(role)
                        suggestName(role, system)
                      }}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">{copy('roleUnavailable')}</p>
                  )
                ) : (
                  <ProfileLoading governance={creation.governance} />
                )}
              </div>
            ) : null}

            {system === 'workbuddy' && creation.snapshot && creation.roleSupported ? (
              <WorkBuddyExpertField
                snapshot={creation.snapshot}
                disabled={creating}
                onSave={creation.governance.saveRoleTemplate}
                onSelect={(role) => {
                  creation.setRole(role)
                  suggestName(role, system)
                }}
              />
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid content-start gap-1.5 text-sm">
                <label className="grid gap-1.5">
                  <span className="font-medium">
                    {translate('agentStudio.createAgent.name', 'Agent name')}
                  </span>
                  <Input
                    data-create-agent-name
                    autoFocus
                    value={displayName}
                    onChange={(event) => {
                      setNameEdited(true)
                      setDisplayName(event.target.value)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        void handleCreate()
                      }
                    }}
                    placeholder={`${translate('agentStudio.createAgent.example', 'Example:')}${AGENT_SESSION_SYSTEM_LABELS[system]} ${translate('agentStudio.createAgent.codeAssistant', 'Code assistant')}`}
                    maxLength={80}
                  />
                </label>
                <span className="text-xs text-muted-foreground">{copy('nameHint')}</span>
              </div>
              <ManagedAgentCreationPlacementFields
                creation={creation}
                presetPostId={presetPostId}
                system={system}
                disabled={creating}
              />
            </div>

            <ManagedAgentWorkspaceSection
              creation={creation}
              agent={{ id: creationId, system, displayName }}
              workspaceLabel={workspaceLabel}
              repoId={selectedWorkspace?.repoId}
              field={{
                mode: workspaceMode,
                onModeChange: setWorkspaceMode,
                workspaces,
                workspaceId: selectedWorkspaceId,
                onWorkspaceChange: (id) => {
                  setSelectedWorkspaceId(id)
                  setWorkspaceMode('current')
                },
                workspacePath: selectedWorkspace ? selectedWorkspace.path : workspacePath,
                canUseDepartmentDefault: creation.supportsDepartmentWorkspace,
                canCreateIndependentWorktree: independentWorktreeSupported,
                disabled: creating
              }}
            />
          </section>

          {profileSupported ? (
            <aside className="border-t border-border bg-muted/30 p-5 md:w-80 md:shrink-0 md:border-t-0 md:border-l">
              <ManagedAgentRolePreview
                role={creation.role}
                customization={creation.customization}
                onCustomization={creation.setCustomization}
                disabled={creating}
              />
            </aside>
          ) : null}
        </div>

        <DialogFooter className="items-center border-t border-border px-6 py-3 sm:justify-between">
          <label className="flex items-center gap-2 text-sm">
            <input
              data-create-agent-open-immediately
              type="checkbox"
              checked={openImmediately}
              onChange={(event) => setOpenImmediately(event.target.checked)}
              className="size-4 accent-primary"
            />
            {copy('openChat')}
          </label>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {translate('agentStudio.createAgent.cancel', 'Cancel')}
            </Button>
            <Button
              data-create-agent-submit
              onClick={() => void handleCreate()}
              disabled={!displayName.trim() || creating || !isManagedAgentSystem(system)}
            >
              {creating
                ? translate('agentStudio.createAgent.creating', 'Creating…')
                : translate('agentStudio.createAgent.create', 'Create Agent')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ProfileLoading({
  governance
}: {
  governance: ReturnType<typeof useManagedAgentCreationProfile>['governance']
}) {
  return (
    <div className="flex items-center gap-2">
      <p role={governance.error ? 'alert' : 'status'} className="text-xs text-muted-foreground">
        {governance.error || profileCopy('loading')}
      </p>
      {governance.error ? (
        <Button type="button" size="sm" variant="outline" onClick={() => void governance.reload()}>
          {profileCopy('refresh')}
        </Button>
      ) : null}
    </div>
  )
}
