import { StudioAgentWakeBudget } from './studio-agent-wake-budget'
import type {
  ApprovalEnvelope,
  CollaborationCheckpoint,
  CollaborationReference,
  CollaborationScope,
  GrantAction,
  GrantEnvelope,
  WakeReceipt,
  WakeRequest,
  ResultRef,
  ValueRef,
  WorkflowArtifactMetadata
} from '../../shared/agent-studio/collaboration-kernel-types'
import { CollaborationCheckpointStore } from './collaboration-checkpoint-store'
import {
  CollaborationEnvelopeStore,
  type GrantDecision,
  type PersistResult
} from './collaboration-envelope-store'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { CollaborationReviewRepository } from './collaboration-review-repository'
import { CollaborationWakeStore, type WakeRequestResult } from './collaboration-wake-store'
import { CollaborationWorkflowDefinitionStore } from './workflow-definition-store'
import { WorkflowArtifactMetadataStore } from './workflow-artifact-metadata-store'
import { WorkflowResultMaterializationStore } from './workflow-result-materialization-store'
import { WorkflowRecoveryCommandStore } from './workflow-recovery-command-store'
import { WorkflowRegressionCaseStore } from './workflow-regression-case-store'
import { StudioTicketStore } from './studio-ticket-store'
import { StudioDirectMessageStore } from './studio-direct-message-store'
import type { WorkflowRegressionCase } from '../../shared/agent-studio/workflow-regression-case'
import type {
  JsonValue,
  WorkflowDefinitionV2Record,
  WorkflowDefinitionV2Summary
} from '../../shared/agent-studio/workflow-v2-types'
import type {
  WorkflowRecoveryReceipt,
  WorkflowRecoveryRequest,
  WorkflowRecoveryUncertainty
} from '../../shared/agent-studio/workflow-recovery-types'

export type { GrantDecision, PersistResult, WakeRequestResult }

/**
 * One public control-plane repository. Internal stores only split bounded SQL
 * ownership; callers still receive one lifecycle and one SQLite connection.
 */
export class CollaborationKernelRepository extends CollaborationReviewRepository {
  private readonly wakes: CollaborationWakeStore
  private readonly checkpoints: CollaborationCheckpointStore
  private readonly envelopes: CollaborationEnvelopeStore
  private readonly workflowDefinitions: CollaborationWorkflowDefinitionStore
  private readonly workflowResults: WorkflowResultMaterializationStore
  private readonly workflowArtifacts: WorkflowArtifactMetadataStore
  private readonly workflowRecoveryCommands: WorkflowRecoveryCommandStore
  private readonly workflowRegressionCases: WorkflowRegressionCaseStore
  /** Department tickets; their rules live in the ticket service, not here. */
  readonly tickets: StudioTicketStore
  readonly directMessages: StudioDirectMessageStore
  /** Shared by Room wakes and Agent private messages; see studio-agent-wake-budget.ts. */
  readonly wakeBudget = new StudioAgentWakeBudget()

  constructor(path: string) {
    super(openCollaborationDatabase(path))
    this.wakes = new CollaborationWakeStore(this.db, this.wakeBudget)
    this.checkpoints = new CollaborationCheckpointStore(this.db)
    this.envelopes = new CollaborationEnvelopeStore(this.db)
    this.workflowDefinitions = new CollaborationWorkflowDefinitionStore(this.db)
    this.workflowResults = new WorkflowResultMaterializationStore(this.db)
    this.workflowArtifacts = new WorkflowArtifactMetadataStore(this.db)
    this.workflowRecoveryCommands = new WorkflowRecoveryCommandStore(this.db)
    this.workflowRegressionCases = new WorkflowRegressionCaseStore(this.db)
    this.tickets = new StudioTicketStore(this.db)
    this.directMessages = new StudioDirectMessageStore(this.db)
  }

  close(): void {
    this.db.close()
  }

  requestWake(input: unknown): WakeRequestResult {
    return this.wakes.request(input)
  }

  recordWakeReceipt(input: unknown): WakeReceipt {
    return this.wakes.record(input)
  }

  getWakeReceipt(wakeId: string): WakeReceipt | null {
    return this.wakes.getReceipt(wakeId)
  }

  getWakeRequest(wakeId: string): WakeRequest | null {
    return this.wakes.getRequest(wakeId)
  }

  listWakeRequests(): WakeRequest[] {
    return this.wakes.listRequests()
  }

  listReconciliationWakes(): WakeRequest[] {
    return this.wakes.listReconciliation()
  }

  listUnknownRoomWakes(): WakeRequest[] {
    return this.wakes.listUnknownRoomWakes()
  }

  appendCheckpoint(input: unknown): CollaborationCheckpoint {
    return this.checkpoints.append(input)
  }

  getLatestCheckpoint(
    streamKind: CollaborationScope['kind'],
    streamId: string
  ): CollaborationCheckpoint | null {
    return this.checkpoints.getLatest(streamKind, streamId)
  }

  getCheckpoint(checkpointId: string): CollaborationCheckpoint | null {
    return this.checkpoints.get(checkpointId)
  }

  reserveWorkflowRecovery(
    request: WorkflowRecoveryRequest,
    actorId: string,
    createdAt: string
  ): { replayed: boolean; receipt: WorkflowRecoveryReceipt } {
    return this.workflowRecoveryCommands.reserve(request, actorId, createdAt)
  }

  getWorkflowRecovery(idempotencyKey: string): WorkflowRecoveryReceipt | null {
    return this.workflowRecoveryCommands.getByIdempotencyKey(idempotencyKey)
  }

  listWorkflowRecoveries(): WorkflowRecoveryReceipt[] {
    return this.workflowRecoveryCommands.list()
  }

  transitionWorkflowRecovery(
    commandId: string,
    expected: WorkflowRecoveryReceipt['status'],
    next: WorkflowRecoveryReceipt['status'],
    updatedAt: string,
    uncertainty?: WorkflowRecoveryUncertainty
  ): WorkflowRecoveryReceipt {
    return this.workflowRecoveryCommands.transition(
      commandId,
      expected,
      next,
      updatedAt,
      uncertainty
    )
  }

  terminateWorkflowRecovery(
    commandId: string,
    actorId: string,
    reason: string,
    updatedAt: string
  ): WorkflowRecoveryReceipt {
    return this.workflowRecoveryCommands.terminate(commandId, actorId, reason, updatedAt)
  }

  putReference(input: unknown): { replayed: boolean; reference: CollaborationReference } {
    return this.envelopes.putReference(input)
  }

  getReference(refId: string): CollaborationReference | null {
    return this.envelopes.getReference(refId)
  }

  putWorkflowResultMaterialization(input: {
    resultRef: ResultRef
    value: JsonValue
    updatedAt: string
  }): ValueRef {
    return this.workflowResults.put(input)
  }

  getWorkflowResultMaterialization(resultRefId: string): ValueRef | null {
    return this.workflowResults.get(resultRefId)
  }

  putArtifactMetadata(input: unknown): {
    replayed: boolean
    metadata: WorkflowArtifactMetadata
  } {
    return this.workflowArtifacts.put(input)
  }

  getArtifactMetadata(artifactId: string): WorkflowArtifactMetadata | null {
    return this.workflowArtifacts.get(artifactId)
  }

  getReferencedArtifactUris(uris: readonly string[], prefixes: readonly string[] = []): string[] {
    return this.workflowArtifacts.referencedUris(uris, prefixes)
  }

  putGrant(input: unknown): PersistResult<GrantEnvelope> {
    return this.envelopes.putGrant(input)
  }

  getGrant(grantId: string): GrantEnvelope | null {
    return this.envelopes.getGrant(grantId)
  }

  listGrants(scope: CollaborationScope, subjectAgentId: string): GrantEnvelope[] {
    return this.envelopes.listGrants(scope, subjectAgentId)
  }

  authorizeGrant(input: {
    grantId: string
    subjectAgentId: string
    scope: CollaborationScope
    action: GrantAction
    at: string
  }): GrantDecision {
    return this.envelopes.authorizeGrant(input)
  }

  putApproval(input: unknown): PersistResult<ApprovalEnvelope> {
    return this.envelopes.putApproval(input)
  }

  getApproval(approvalId: string): ApprovalEnvelope | null {
    return this.envelopes.getApproval(approvalId)
  }

  getWorkflowDefinitionDraft(workflowId: string): WorkflowDefinitionV2Record | null {
    return this.workflowDefinitions.getDraft(workflowId)
  }

  saveWorkflowDraft(input: unknown, expectedVersion: number | null): WorkflowDefinitionV2Record {
    return this.workflowDefinitions.saveDraft(input, expectedVersion)
  }

  publishWorkflowDraft(input: unknown, expectedVersion: number): WorkflowDefinitionV2Record {
    return this.workflowDefinitions.publishDraft(input, expectedVersion)
  }

  getPublishedWorkflowDefinition(
    workflowId: string,
    version?: number
  ): WorkflowDefinitionV2Record | null {
    return this.workflowDefinitions.getPublished(workflowId, version)
  }

  getWorkflowDefinition(workflowId: string, version?: number): WorkflowDefinitionV2Record | null {
    return this.workflowDefinitions.get(workflowId, version)
  }

  listWorkflowDefinitions(): WorkflowDefinitionV2Summary[] {
    return this.workflowDefinitions.list()
  }

  upsertWorkflowRegressionPreview(input: unknown): {
    replayed: boolean
    record: WorkflowRegressionCase
  } {
    return this.workflowRegressionCases.upsertPreview(input)
  }

  getWorkflowRegressionCase(caseId: string): WorkflowRegressionCase | null {
    return this.workflowRegressionCases.get(caseId)
  }

  listWorkflowRegressionCases(): WorkflowRegressionCase[] {
    return this.workflowRegressionCases.list()
  }

  confirmWorkflowRegressionCase(input: { caseId: string; actorId: string; confirmedAt: string }): {
    replayed: boolean
    record: WorkflowRegressionCase
  } {
    return this.workflowRegressionCases.confirm(input)
  }

  rejectWorkflowRegressionCase(input: {
    caseId: string
    rejectionCode: WorkflowRegressionCase['rejectionCode']
    rejectedAt: string
  }): { replayed: boolean; record: WorkflowRegressionCase } {
    if (!input.rejectionCode) {
      throw new Error('workflow_regression_rejection_code_required')
    }
    return this.workflowRegressionCases.reject({
      caseId: input.caseId,
      rejectionCode: input.rejectionCode,
      rejectedAt: input.rejectedAt
    })
  }

  evaluateWorkflowRegressionCase(input: { caseId: string; evaluatedAt: string }): {
    replayed: boolean
    record: WorkflowRegressionCase
  } {
    return this.workflowRegressionCases.evaluate(input)
  }
}
