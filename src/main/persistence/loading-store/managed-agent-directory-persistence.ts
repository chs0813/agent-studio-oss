import { withClaudeAiConnectorChoice } from '../../../shared/claude-ai-connectors'
import { commitManagedAgentDirectory } from './managed-agent-directory-commit'
import { newManagedAgentProfile, prepareManagedAgentCreation } from './managed-agent-create-profile'
import { projectRoutineAutomations } from '../../automations/routine-automation-persistence'
import type { StudioWorkshopBindingWrite } from '../../../shared/studio-workshop-template'
import type { AutomationStorageAuthority } from '../scheduling-automations/automation-owner-projection'
import { commitManagedAgentWorkspaceMigration } from './managed-agent-workspace-migration'
import type { StudioAgentWorkspaceMigrationCommit } from '../../../shared/studio-agent-workspace-migration'
import { randomUUID } from 'node:crypto'
import type { PersistedState } from '../../../shared/persisted-state-types'
import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'
import {
  emptyDirectoryGovernance,
  ManagedAgentProfileWriteSchema,
  ManagedAgentRoleWriteSchema,
  StudioDirectoryGovernanceSchema,
  type ManagedAgentDirectorySnapshot,
  type StudioDirectoryGovernance
} from '../../../shared/managed-agent-directory-types'
import { managedAgentNameKey } from '../../../shared/managed-agent-name'
import { MANAGED_AGENT_ROLE_TEMPLATE_RUNTIME } from '../../../shared/managed-agent-role-template-catalog'
import { ManagedAgentDirectoryChanges } from './managed-agent-directory-changes'
import { assertDirectoryStructure } from '../../../shared/managed-agent-structure-validation'
import { prepareManagedAgentDeletion } from './managed-agent-deletion'
import { prepareStructureWrite } from './managed-agent-structure-writes'
import type { ManagedAgentPersistence } from './managed-agent-persistence'
import {
  assertOrganizationViewShape,
  assertOrganizationRelations
} from '../../../shared/managed-agent-organization-validation'
import {
  prepareOrganizationWrite,
  assertProfileOrganizationReferences
} from './managed-agent-organization-writes'
import { validateManagedAgentTemplate } from './managed-agent-role-template-validation'
import { validateAssignments } from './managed-agent-assignment-validation'
import { withSeatLeads } from './managed-agent-seat-leads'
import { prepareRoleTemplateWrite } from './managed-agent-role-library-writes'
import { prepareModelTierWrite } from './managed-agent-model-tier-writes'
import { prepareApprovalPolicyWrite } from './studio-approval-policy-writes'
import {
  ManagedAgentRoleTemplateApplicationSchema,
  type ManagedAgentRoleTemplateApplication
} from '../../../shared/managed-agent-role-template-types'

type DirectoryCallbacks = {
  automationStorageAuthority?: AutomationStorageAuthority
  scheduleSave: () => void
  flushOrThrow: () => void
  getProjects: () => { id: string; displayName: string }[]
}

export class ManagedAgentDirectoryPersistence {
  private readonly changes = new ManagedAgentDirectoryChanges()

  onChanged(listener: () => void): () => void {
    return this.changes.subscribe(listener)
  }

  constructor(
    private readonly state: PersistedState,
    private readonly agents: ManagedAgentPersistence,
    private readonly callbacks: DirectoryCallbacks
  ) {
    if (
      this.state.studioDirectoryGovernance?.organizationUnits?.some((unit) => unit.routines?.length)
    ) {
      this.commit(this.read(false))
    }
  }

  private read(projectRoutines = true): StudioDirectoryGovernance {
    if (this.state.studioDirectoryGovernance === undefined) {
      return emptyDirectoryGovernance()
    }
    const parsed = StudioDirectoryGovernanceSchema.safeParse(this.state.studioDirectoryGovernance)
    if (
      !parsed.success ||
      new Set(parsed.data.roles.map((role) => role.id)).size !== parsed.data.roles.length ||
      new Set(parsed.data.profiles.map((profile) => profile.agentId)).size !==
        parsed.data.profiles.length
    ) {
      throw new Error('managed_agent_directory_schema_unsupported')
    }
    const views = parsed.data.organizationViews ?? []
    if (new Set(views.map((view) => view.projectId)).size !== views.length) {
      throw new Error('managed_agent_directory_schema_unsupported')
    }
    for (const view of views) {
      assertOrganizationViewShape(view)
      assertOrganizationRelations(
        view,
        new Set(
          view.relations.flatMap((relation) => [relation.sourceAgentId, relation.targetAgentId])
        )
      )
    }
    assertDirectoryStructure(parsed.data)
    return projectRoutines
      ? projectRoutineAutomations(parsed.data, this.state.automations ?? [])
      : parsed.data
  }

  migrateWorkspace(input: StudioAgentWorkspaceMigrationCommit): ManagedAgentInstance {
    return commitManagedAgentWorkspaceMigration(this.read().revision, this.agents, input)
  }

  snapshot(): ManagedAgentDirectorySnapshot {
    const projects = this.callbacks
      .getProjects()
      .map(({ id, displayName }) => ({ id, displayName }))
    return {
      ...this.read(),
      projects,
      ...MANAGED_AGENT_ROLE_TEMPLATE_RUNTIME
    }
  }

  saveProfile(value: unknown): ManagedAgentDirectorySnapshot {
    const parsed = ManagedAgentProfileWriteSchema.safeParse(value)
    if (!parsed.success) {
      throw new Error('invalid_managed_agent_profile')
    }
    const data = parsed.data
    const { agentId, expectedRevision, assignments, mcpServerRefs } = data
    const agent = this.agents.getInstances().find((entry) => entry.id === agentId)
    if (!agent) {
      throw new Error('managed_agent_instance_not_found')
    }
    const current = this.read()
    const previous = current.profiles.find((profile) => profile.agentId === agentId)
    if ((previous?.revision ?? 0) !== expectedRevision) {
      throw new Error('managed_agent_profile_revision_conflict')
    }
    validateAssignments(this.callbacks.getProjects(), assignments, current)
    const { modelTier: previousTier, ...kept } = previous ?? {}
    const modelTier = data.modelTier === undefined ? previousTier : data.modelTier
    const profile = withClaudeAiConnectorChoice(
      {
        ...kept,
        agentId,
        revision: this.nextRevision(expectedRevision),
        assignments,
        ...(data.roleTemplate !== undefined ? { roleTemplate: data.roleTemplate } : {}),
        ...(data.templateCustomization !== undefined
          ? { templateCustomization: data.templateCustomization }
          : {}),
        ...(modelTier ? { modelTier } : {}),
        ...(mcpServerRefs ? { mcpServerRefs } : {})
      },
      data.claudeAiConnectorsEnabled
    )
    validateManagedAgentTemplate(agent.system, profile.roleTemplate, current.roleTemplates)
    const next = {
      ...current,
      revision: this.nextRevision(current.revision),
      profiles: [...current.profiles.filter((entry) => entry.agentId !== agentId), profile]
    }
    assertProfileOrganizationReferences(next, this.agents.getInstances())
    this.commit(withSeatLeads(next, agentId, assignments))
    return this.snapshot()
  }

  saveOrganization(value: unknown): ManagedAgentDirectorySnapshot {
    const next = prepareOrganizationWrite(
      value,
      this.read(),
      this.agents.getInstances(),
      this.callbacks.getProjects()
    )
    this.commit(next)
    return this.snapshot()
  }

  recordTemplateApplication(agentId: string, application: ManagedAgentRoleTemplateApplication) {
    const parsed = ManagedAgentRoleTemplateApplicationSchema.parse(application)
    const current = this.read()
    const profile = current.profiles.find((entry) => entry.agentId === agentId)
    const agent = this.agents.getInstances().find((entry) => entry.id === agentId)
    if (!profile || !agent) {
      throw new Error('managed_agent_role_template_binding_changed')
    }
    validateManagedAgentTemplate(agent.system, parsed, current.roleTemplates)
    const previous = profile.templateApplications ?? []
    if (
      previous.some(
        (entry) => entry.sessionId === parsed.sessionId && entry.turnId === parsed.turnId
      )
    ) {
      return
    }
    this.commit({
      ...current,
      revision: this.nextRevision(current.revision),
      profiles: current.profiles.map((entry) =>
        entry.agentId !== agentId
          ? entry
          : {
              ...entry,
              templateApplications: [...previous.slice(-29), parsed]
            }
      )
    })
  }

  saveRole(value: unknown): ManagedAgentDirectorySnapshot {
    const parsed = ManagedAgentRoleWriteSchema.safeParse(value)
    if (!parsed.success) {
      throw new Error('invalid_managed_agent_role')
    }
    const { id, name, responsibilities, expectedRevision } = parsed.data
    const current = this.read()
    if (current.revision !== expectedRevision) {
      throw new Error('managed_agent_directory_revision_conflict')
    }
    if (id && !current.roles.some((role) => role.id === id)) {
      throw new Error('managed_agent_role_not_found')
    }
    if (
      current.roles.some(
        (role) => role.id !== id && managedAgentNameKey(role.name) === managedAgentNameKey(name)
      )
    ) {
      throw new Error('managed_agent_role_name_conflict')
    }
    if (!id && current.roles.length >= 200) {
      throw new Error('managed_agent_role_catalog_full')
    }
    const role = {
      ...current.roles.find((entry) => entry.id === id),
      id: id ?? `studio-role-${randomUUID()}`,
      name,
      responsibilities
    }
    this.commit({
      ...current,
      revision: this.nextRevision(current.revision),
      roles: [...current.roles.filter((entry) => entry.id !== role.id), role]
    })
    return this.snapshot()
  }

  private prepareCreation(value: unknown) {
    return prepareManagedAgentCreation(
      value,
      this.read(),
      this.agents,
      this.callbacks.getProjects()
    )
  }

  previewCreation(value: unknown) {
    const { parsed, prepared } = this.prepareCreation(value)
    return { ...parsed.data, instance: prepared.instance }
  }

  createWithProfile(value: unknown): ManagedAgentInstance {
    const { parsed, current, prepared } = this.prepareCreation(value)
    this.commit(
      withSeatLeads(
        {
          ...current,
          revision: this.nextRevision(current.revision),
          profiles: [...current.profiles, newManagedAgentProfile(prepared.instance.id, parsed.data)]
        },
        prepared.instance.id,
        parsed.data.assignments
      ),
      prepared.instances
    )
    return prepared.instance
  }

  /** Creates a custom role, or adds a version when its text changes. */
  saveRoleTemplate(value: unknown): ManagedAgentDirectorySnapshot {
    this.commit(prepareRoleTemplateWrite(value, this.read(), Date.now()))
    return this.snapshot()
  }

  saveModelTiers(value: unknown): ManagedAgentDirectorySnapshot {
    this.commit(prepareModelTierWrite(value, this.read()))
    return this.snapshot()
  }

  saveApprovalPolicy(value: unknown): ManagedAgentDirectorySnapshot {
    this.commit(prepareApprovalPolicyWrite(value, this.read()))
    return this.snapshot()
  }

  saveStructure(
    value: unknown,
    workshopBinding?: StudioWorkshopBindingWrite
  ): ManagedAgentDirectorySnapshot {
    const instances = this.agents.getInstances()
    const projects = this.callbacks.getProjects()
    const next = prepareStructureWrite(value, this.read(), instances, projects, workshopBinding)
    assertProfileOrganizationReferences(next, instances)
    this.commit(next)
    return this.snapshot()
  }

  /** Removes a disabled Agent with its profile, appointments and org-chart traces in one commit. */
  deleteAgent(agentId: unknown): ManagedAgentDirectorySnapshot {
    if (typeof agentId !== 'string' || agentId.length === 0) {
      throw new Error('invalid_managed_agent_delete')
    }
    const prepared = prepareManagedAgentDeletion(agentId, this.read(), this.agents.getInstances())
    this.commit(prepared.directory, prepared.instances)
    return this.snapshot()
  }

  private nextRevision(value: number): number {
    if (value >= Number.MAX_SAFE_INTEGER) {
      throw new Error('managed_agent_directory_revision_exhausted')
    }
    return value + 1
  }

  private commit(next: StudioDirectoryGovernance, agents?: ManagedAgentInstance[]) {
    commitManagedAgentDirectory(this.state, next, this.callbacks, agents)
    this.changes.notify()
  }
}
