import { dirname } from 'node:path'
import type { StudioWorkshopBindingWrite } from '../../../shared/studio-workshop-template'
import type { StudioAgentWorkspaceMigrationCommit } from '../../../shared/studio-agent-workspace-migration'
import { assertStudioAgentMigrationRegistration } from '../../studio-workspaces/studio-agent-workspace-registration'
import {
  setMigrationUnsupportedPty,
  setMigrationUnsupportedPtyPersistenceListener
} from '../../agent-hooks/migration-unsupported-pty-state'
import { agentHookServer } from '../../agent-hooks/server'
import { ActiveViewPreference } from '../../active-view-preference'
import { registerPersistedPaneKeyAlias } from '../restoring-sessions/pane-alias-normalization'
import { normalizePersistedPaneIdentityState } from '../restoring-sessions/workspace-pane-normalization'
import { StoreRuntimeState, type StoreRuntimeOptions } from './store-runtime-state'
import {
  createStoreDomains,
  installStoreDomainContexts,
  STORE_DOMAIN_OPERATION_CLASSES,
  type StoreDomains
} from './store-domain-composition'
import type { PersistedState } from '../../../shared/persisted-state-types'
import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'
import type { ManagedAgentRoleTemplateApplication } from '../../../shared/managed-agent-role-template-types'
import type {
  TaskBusDurableCommit,
  TaskBusRecord
} from '../../../shared/agent-studio/task-bus-types'
import {
  WorkflowRunRecordSchema,
  type WorkflowRunRecord
} from '../../../shared/agent-studio/workflow-types'
import { scheduleSave } from './write-scheduling'
import type { WriteSchedulingOperations } from './write-scheduling'
import type { PrimaryStateWriteOperations } from './primary-state-writes'
import type { ProjectCollectionOperations } from './project-collection-operations'
import type { RepoLifecycleOperations } from './repo-lifecycle-operations'
import type { MobileTabSelectionPersistence } from './mobile-tab-selection-persistence'
import type { SparsePresetPersistence } from './sparse-preset-persistence'
import type { AutomationPersistence } from './automation-persistence'
import type { MetadataLineageOperations } from './metadata-lineage-operations'
import type { ProfilePreferences } from './profile-preferences'
import type { SessionHostPartitionOperations } from './session-host-partitions'
import type { SessionSnapshotOperations } from './session-snapshot-operations'
import type { PtyBindingPersistenceOperations } from './pty-binding-persistence'
import type { SshProfileOperations } from './ssh-profile-operations'
import type { RetiredWorktreeNamePersistence } from './retired-worktree-name-persistence'
import type { SshLeaseRecoveryOperations } from './ssh-lease-recovery-operations'
import type { WriteFlushBarrierOperations } from './write-flush-barriers'
import {
  writeToDiskAsync as writeStoreToDiskAsync,
  writeToDiskSync as writeStoreToDiskSync
} from './primary-state-writes'
import { TaskBusPersistence } from './task-bus-persistence'
import { ManagedAgentPersistence } from './managed-agent-persistence'
import { ManagedAgentDirectoryPersistence } from './managed-agent-directory-persistence'

const MAX_WORKFLOW_RUNS = 500

export type StoreOptions = StoreRuntimeOptions
export type PtyBindingSourceExpectation = {
  worktreeId?: string
  tabId: string
  leafId: string
  ptyId: string
  incarnationId?: string
}

/** Concrete composition root for profile persistence. */
// oxlint-disable-next-line typescript-eslint/no-unsafe-declaration-merging -- Store installs the exact concrete domain class descriptors and contexts below
export class Store {
  private readonly runtime: StoreRuntimeState
  private readonly domains: StoreDomains
  private readonly state: PersistedState
  private readonly taskBusPersistence: TaskBusPersistence
  private readonly managedAgentPersistence: ManagedAgentPersistence
  private readonly managedAgentDirectoryPersistence: ManagedAgentDirectoryPersistence

  constructor(options: StoreOptions = {}) {
    this.runtime = new StoreRuntimeState(options)
    this.domains = createStoreDomains(this.runtime)
    installStoreDomainContexts(this, this.domains)
    this.runtime.flushOrThrow = () => this.flushOrThrow()
    const loaded = this.domains.loader.load()
    const normalized = normalizePersistedPaneIdentityState(loaded)
    this.state = normalized.state
    this.runtime.state = this.state
    this.taskBusPersistence = new TaskBusPersistence(this.state, this.runtime, {
      scheduleSave: () => scheduleSave(this.domains.scheduling),
      writeToDiskSync: () => this.writeToDiskSync()
    })
    this.managedAgentPersistence = new ManagedAgentPersistence(this.state, {
      scheduleSave: () => scheduleSave(this.domains.scheduling),
      flushOrThrow: () => this.flushOrThrow()
    })
    this.managedAgentDirectoryPersistence = new ManagedAgentDirectoryPersistence(
      this.state,
      this.managedAgentPersistence,
      {
        automationStorageAuthority: this.runtime.storageAuthority,
        scheduleSave: () => scheduleSave(this.domains.scheduling),
        flushOrThrow: () => this.flushOrThrow(),
        getProjects: () => this.getProjects()
      }
    )
    const migratedTaskBusVersions = this.taskBusPersistence.migrateHighWater()
    this.runtime.activeViewPreference = new ActiveViewPreference(
      this.runtime.dataFile,
      this.state.ui?.activeView
    )
    const adaptedProjectGroups = this.domains.adaptation.adaptFlatFolderScanProjectGroups()
    this.domains.adaptation.hydrateFolderWorkspaceDiffComments()
    // Load is the only place an orphaned repo id can be swept: every removal path needs the repo to
    // still be registered, so rows outlive their owner without one (#17776).
    const sweptRepoIds = this.domains.repos.sweepDeregisteredRepoResidue()
    for (const entry of normalized.migrationUnsupportedEntries) {
      setMigrationUnsupportedPty(entry)
    }
    for (const entry of normalized.legacyPaneKeyAliasEntries) {
      registerPersistedPaneKeyAlias(entry)
    }
    setMigrationUnsupportedPtyPersistenceListener((entries) => {
      this.state.migrationUnsupportedPtyEntries = entries
      scheduleSave(this.domains.scheduling)
    })
    agentHookServer.setPaneKeyAliasPersistenceListener((entries) => {
      this.state.legacyPaneKeyAliasEntries = entries
      scheduleSave(this.domains.scheduling)
    })
    if (
      normalized.changed ||
      migratedTaskBusVersions ||
      this.runtime.loadNeedsSave ||
      adaptedProjectGroups ||
      sweptRepoIds.length > 0
    ) {
      scheduleSave(this.domains.scheduling)
    }
  }

  getProfileStorageDirectory(): string {
    return dirname(this.runtime.dataFile)
  }

  getManagedAgentInstances(): ManagedAgentInstance[] {
    return this.managedAgentPersistence.getInstances()
  }

  getManagedAgentDirectory() {
    return this.managedAgentDirectoryPersistence.snapshot()
  }

  onManagedAgentDirectoryChanged(listener: () => void): () => void {
    const directory = this.managedAgentDirectoryPersistence.onChanged(listener)
    // Agents created, renamed or rebound anywhere change the directory windows show.
    const instances = this.managedAgentPersistence.onChanged(listener)
    return () => {
      directory()
      instances()
    }
  }

  saveManagedAgentProfile(value: unknown) {
    return this.managedAgentDirectoryPersistence.saveProfile(value)
  }

  saveManagedAgentRole(value: unknown) {
    return this.managedAgentDirectoryPersistence.saveRole(value)
  }

  saveManagedAgentOrganization(value: unknown) {
    return this.managedAgentDirectoryPersistence.saveOrganization(value)
  }

  saveManagedAgentStructure(value: unknown, workshopBinding?: StudioWorkshopBindingWrite) {
    return this.managedAgentDirectoryPersistence.saveStructure(value, workshopBinding)
  }

  saveManagedAgentRoleTemplate(value: unknown) {
    return this.managedAgentDirectoryPersistence.saveRoleTemplate(value)
  }

  saveManagedAgentModelTiers(value: unknown) {
    return this.managedAgentDirectoryPersistence.saveModelTiers(value)
  }

  saveStudioApprovalPolicy(value: unknown) {
    return this.managedAgentDirectoryPersistence.saveApprovalPolicy(value)
  }

  recordManagedAgentTemplateApplication(
    agentId: string,
    application: ManagedAgentRoleTemplateApplication
  ) {
    return this.managedAgentDirectoryPersistence.recordTemplateApplication(agentId, application)
  }

  previewManagedAgentCreation(value: unknown) {
    return this.managedAgentDirectoryPersistence.previewCreation(value)
  }

  createManagedAgentWithProfile(value: unknown): ManagedAgentInstance {
    return this.managedAgentDirectoryPersistence.createWithProfile(value)
  }

  deleteManagedAgent(agentId: unknown) {
    return this.managedAgentDirectoryPersistence.deleteAgent(agentId)
  }

  upsertManagedAgentInstance(value: unknown): ManagedAgentInstance {
    return this.managedAgentPersistence.upsert(value)
  }

  importManagedAgentInstances(value: unknown): ManagedAgentInstance[] {
    return this.managedAgentPersistence.importInstances(value)
  }

  migrateManagedAgentWorkspace(input: StudioAgentWorkspaceMigrationCommit): ManagedAgentInstance {
    assertStudioAgentMigrationRegistration(this, input)
    return this.managedAgentDirectoryPersistence.migrateWorkspace(input)
  }

  updateManagedAgentInstance(id: unknown, value: unknown): ManagedAgentInstance | null {
    return this.managedAgentPersistence.update(id, value)
  }

  getTaskBusRecords(): TaskBusRecord[] {
    return this.taskBusPersistence.getRecords()
  }

  upsertTaskBusRecord(value: unknown): TaskBusRecord {
    return this.taskBusPersistence.upsert(value)
  }

  commitTaskBusRecord(value: unknown): Promise<TaskBusDurableCommit> {
    return this.taskBusPersistence.commit(value)
  }

  verifyDurableTaskBusRecord(input: {
    taskId: string
    runId: string
    expectedVersion?: number
    expectedDigest?: string
  }) {
    return this.taskBusPersistence.verify(input)
  }

  getWorkflowRuns(): WorkflowRunRecord[] {
    const current = this.state.workflowRuns ?? []
    const normalized = current
      .map((entry) => WorkflowRunRecordSchema.safeParse(entry))
      .filter((result): result is { success: true; data: WorkflowRunRecord } => result.success)
      .map((result) => result.data)
      .slice(-MAX_WORKFLOW_RUNS)
    if (normalized.length !== current.length) {
      this.state.workflowRuns = normalized
      scheduleSave(this.domains.scheduling)
    }
    return structuredClone(normalized)
  }

  upsertWorkflowRun(value: unknown): WorkflowRunRecord {
    const record = WorkflowRunRecordSchema.parse(value)
    const current = this.getWorkflowRuns()
    const existing = current.find((entry) => entry.workflowRunId === record.workflowRunId)
    if (existing && existing.correlationId !== record.correlationId) {
      throw new Error('workflow_run_identity_conflict')
    }
    this.state.workflowRuns = [
      ...current.filter((entry) => entry.workflowRunId !== record.workflowRunId),
      record
    ].slice(-MAX_WORKFLOW_RUNS)
    scheduleSave(this.domains.scheduling)
    return structuredClone(record)
  }

  writeToDiskAsync(): Promise<void> {
    return writeStoreToDiskAsync(this)
  }

  private writeToDiskSync(): void {
    writeStoreToDiskSync(this)
  }

  freezeWrites(): void {
    this.runtime.writesFrozen = true
    if (this.runtime.writeTimer) {
      clearTimeout(this.runtime.writeTimer)
      this.runtime.writeTimer = null
    }
  }
}

// oxlint-disable-next-line typescript-eslint/consistent-type-definitions -- declaration merging derives Store's prototype API directly from the exact concrete domain classes installed below
export interface Store
  extends
    WriteSchedulingOperations,
    PrimaryStateWriteOperations,
    ProjectCollectionOperations,
    RepoLifecycleOperations,
    MobileTabSelectionPersistence,
    SparsePresetPersistence,
    AutomationPersistence,
    MetadataLineageOperations,
    ProfilePreferences,
    SessionHostPartitionOperations,
    SessionSnapshotOperations,
    PtyBindingPersistenceOperations,
    SshProfileOperations,
    RetiredWorktreeNamePersistence,
    SshLeaseRecoveryOperations,
    WriteFlushBarrierOperations {}

for (const OperationClass of STORE_DOMAIN_OPERATION_CLASSES) {
  const descriptors = Object.getOwnPropertyDescriptors(OperationClass.prototype)
  for (const [name, descriptor] of Object.entries(descriptors)) {
    if (name !== 'constructor') {
      Object.defineProperty(Store.prototype, name, descriptor)
    }
  }
}
