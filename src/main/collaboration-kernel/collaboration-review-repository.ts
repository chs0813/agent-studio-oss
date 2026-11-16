import type { CollaborationDatabase } from './collaboration-kernel-database'
import { N8N_TERMINAL_EXECUTION_STATUSES } from '../../shared/workflow-n8n-execution-controls'
import { WorkflowReviewContractStore } from './workflow-review-contract-store'
import { WorkflowReviewRoundStore } from './workflow-review-round-store'
import { WorkflowReviewIntentStore } from './workflow-review-intent-store'
import { WorkflowReviewNativePromotionStore } from './workflow-review-native-promotion-store'
import { WorkflowReviewRoundInputStore } from './workflow-review-round-input-store'
import { N8nReviewNativeAdmissionStore } from './n8n-review-native-admission-store'
import { N8nReviewLaunchStore } from './n8n-review-launch-store'
import { N8nLaunchJournal } from './n8n-launch-journal'
import { N8nWorkflowLaunchSchema } from '../workflow-n8n/n8n-workflow-launch-types'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { WorkflowReviewContract } from '../../shared/agent-studio/workflow-review-contract'
import type { WorkflowReviewRoundInput } from '../../shared/agent-studio/workflow-review-round-input'
import type { TicketMemberTaskState } from '../../shared/studio-ticket-member-task'

/** Review persistence facade over the kernel owner's existing connection. */
export class CollaborationReviewRepository {
  getN8nWorkflowLaunchJournal() {
    return new N8nLaunchJournal(this.db, 'workflow', N8nWorkflowLaunchSchema.parse)
  }
  private readonly workflowReviewContracts: WorkflowReviewContractStore
  private readonly workflowReviewRounds: WorkflowReviewRoundStore
  private readonly workflowReviewIntents: WorkflowReviewIntentStore
  private readonly workflowReviewNativePromotions: WorkflowReviewNativePromotionStore
  private readonly workflowReviewRoundInputs: WorkflowReviewRoundInputStore
  private readonly n8nReviewNativeAdmissions: N8nReviewNativeAdmissionStore
  private readonly n8nReviewLaunches: N8nReviewLaunchStore

  constructor(protected readonly db: CollaborationDatabase) {
    this.workflowReviewContracts = new WorkflowReviewContractStore(db)
    this.workflowReviewRounds = new WorkflowReviewRoundStore(db)
    this.workflowReviewIntents = new WorkflowReviewIntentStore(db)
    this.workflowReviewNativePromotions = new WorkflowReviewNativePromotionStore(db)
    this.workflowReviewRoundInputs = new WorkflowReviewRoundInputStore(db)
    this.n8nReviewNativeAdmissions = new N8nReviewNativeAdmissionStore(db)
    this.n8nReviewLaunches = new N8nReviewLaunchStore(db)
  }

  putN8nReviewLaunch(input: unknown) {
    return this.n8nReviewLaunches.put(input)
  }
  getN8nReviewLaunch(workflowRunId: string) {
    return this.n8nReviewLaunches.get(workflowRunId)
  }
  listN8nReviewLaunches() {
    return this.n8nReviewLaunches.list()
  }
  hasPendingN8nReviewCallbacks(connectionId: string): boolean {
    const statuses = N8N_TERMINAL_EXECUTION_STATUSES.map(() => '?').join(', ')
    return Boolean(
      this.db
        .prepare(`SELECT 1 FROM n8n_launches
      WHERE owner_kind = 'review' AND json_extract(launch_json, '$.triggerRequestedAt') IS NOT NULL
      AND json_extract(launch_json, '$.bridge.connectionId') = ?
      AND COALESCE(json_extract(launch_json, '$.engineEvidence.id') = json_extract(launch_json, '$.execution.executionId')
        AND json_extract(launch_json, '$.engineEvidence.status') IN (${statuses}), 0) = 0 LIMIT 1`)
        .get(connectionId, ...N8N_TERMINAL_EXECUTION_STATUSES)
    )
  }

  putN8nReviewNativeAdmission(input: unknown) {
    return this.n8nReviewNativeAdmissions.put(input)
  }

  getN8nReviewNativeAdmission(key: string) {
    return this.n8nReviewNativeAdmissions.get(key)
  }

  putWorkflowReviewRoundInput(input: {
    workflowRunId: string
    roundInput: unknown
    createdAt: string
  }): { replayed: boolean; roundInput: WorkflowReviewRoundInput } {
    return this.workflowReviewRoundInputs.put(input)
  }

  getWorkflowReviewRoundInput(workflowRunId: string): WorkflowReviewRoundInput | null {
    return this.workflowReviewRoundInputs.get(workflowRunId)
  }

  reserveWorkflowReviewRound(input: unknown) {
    return this.workflowReviewRounds.reserve(input)
  }

  getWorkflowReviewRound(contractId: string, round: number) {
    return this.workflowReviewRounds.get(contractId, round)
  }

  listWorkflowReviewRounds(contractId: string) {
    return this.workflowReviewRounds.list(contractId)
  }

  createWorkflowReviewIntent(input: unknown): {
    replayed: boolean
    intent: WorkflowReviewDispatchIntent
  } {
    return this.workflowReviewIntents.create(input)
  }

  countOrganizationTasks(grantId: string): number {
    return this.workflowReviewIntents.countOrganizationTasks(grantId)
  }

  getWorkflowReviewIntent(intentId: string): WorkflowReviewDispatchIntent | null {
    return this.workflowReviewIntents.get(intentId)
  }

  getWorkflowReviewIntentByContractRound(
    contractId: string,
    round: number
  ): WorkflowReviewDispatchIntent | null {
    return this.workflowReviewIntents.getByContractRound(contractId, round)
  }

  listWorkflowReviewIntents(): WorkflowReviewDispatchIntent[] {
    return this.workflowReviewIntents.list()
  }

  updateTicketMemberTaskState(
    intentId: string,
    state:
      | TicketMemberTaskState
      | ((current: WorkflowReviewDispatchIntent) => TicketMemberTaskState),
    updatedAt: string
  ) {
    return this.workflowReviewIntents.updateTicketState(intentId, state, updatedAt)
  }

  getWorkflowReviewNativePromotion(intentId: string): WorkflowReviewContract | null {
    return this.workflowReviewNativePromotions.get(intentId)
  }

  claimWorkflowReviewIntent(input: unknown): {
    replayed: boolean
    intent: WorkflowReviewDispatchIntent
  } {
    return this.workflowReviewIntents.claim(input)
  }

  promoteNativeWorkflowReview(input: unknown) {
    return this.workflowReviewNativePromotions.promote(input)
  }

  transitionWorkflowReviewIntent(input: unknown): {
    replayed: boolean
    intent: WorkflowReviewDispatchIntent
  } {
    return this.workflowReviewIntents.transition(input)
  }

  createWorkflowReviewContract(input: unknown): {
    replayed: boolean
    contract: WorkflowReviewContract
  } {
    return this.workflowReviewContracts.create(input)
  }

  getWorkflowReviewContract(contractId: string): WorkflowReviewContract | null {
    return this.workflowReviewContracts.get(contractId)
  }

  listWorkflowReviewContracts(): WorkflowReviewContract[] {
    return this.workflowReviewContracts.list()
  }

  submitWorkflowReview(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.workflowReviewContracts.submitForReview(input)
  }

  requestWorkflowRework(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.workflowReviewContracts.requestRework(input)
  }

  resubmitWorkflowReview(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.workflowReviewContracts.resubmitForReview(input)
  }

  acceptWorkflowReview(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.workflowReviewContracts.accept(input)
  }

  deliverWorkflowReview(input: unknown): { replayed: boolean; contract: WorkflowReviewContract } {
    return this.workflowReviewContracts.deliver(input)
  }
}
