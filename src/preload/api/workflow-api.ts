import type { ResultRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { StudioTicket } from '../../shared/studio-ticket'
import type {
  StudioWorkflowCreateTicket,
  StudioWorkflowTicketRef,
  StudioWorkflowRunRequest,
  StudioWorkflowStartRequest,
  StudioWorkflowPreview
} from '../../shared/agent-studio/studio-workflow-execution'
import type {
  StudioWorkflowDraftWrite,
  StudioWorkflowPublish,
  StudioWorkflowTemplateCopy
} from '../../shared/agent-studio/studio-workflow-authoring'
import type {
  WorkflowCancelRequest,
  WorkflowRunRecord
} from '../../shared/agent-studio/workflow-types'
import type {
  WorkflowDefinitionV2Record,
  WorkflowDefinitionV2Summary
} from '../../shared/agent-studio/workflow-v2-types'
import type { WorkflowExecutionDetail } from '../../shared/agent-studio/workflow-execution-detail'
import type { WorkflowReviewDeliveryView } from '../../shared/agent-studio/workflow-review-delivery-view'
import type { WorkflowReviewAcceptedArtifactRead } from '../../shared/agent-studio/workflow-review-accepted-artifact-read'
import type {
  WorkflowRegressionCase,
  WorkflowRegressionConfirmRequest,
  WorkflowRegressionEvaluateRequest,
  WorkflowRegressionPreviewRequest,
  WorkflowRegressionRejectRequest
} from '../../shared/agent-studio/workflow-regression-case'

export type WorkflowApi = {
  list: () => Promise<WorkflowRunRecord[]>
  get: (workflowRunId: string) => Promise<WorkflowRunRecord | null>
  getDetail: (workflowRunId: string) => Promise<WorkflowExecutionDetail | null>
  cancel: (request: WorkflowCancelRequest) => Promise<WorkflowRunRecord>
  readResultMaterialization: (reference: ResultRef) => Promise<string | null>
  listReviewDeliveries: () => Promise<WorkflowReviewDeliveryView[]>
  getReviewDelivery: (request: { contractId: string }) => Promise<WorkflowReviewDeliveryView | null>
  readReviewDeliveryArtifact: (request: {
    contractId: string
  }) => Promise<WorkflowReviewAcceptedArtifactRead>
  listRegressionCases: () => Promise<WorkflowRegressionCase[]>
  previewRegression: (
    request: WorkflowRegressionPreviewRequest
  ) => Promise<WorkflowRegressionCase | null>
  confirmRegression: (request: WorkflowRegressionConfirmRequest) => Promise<WorkflowRegressionCase>
  rejectRegression: (request: WorkflowRegressionRejectRequest) => Promise<WorkflowRegressionCase>
  evaluateRegression: (
    request: WorkflowRegressionEvaluateRequest
  ) => Promise<WorkflowRegressionCase>
  listV2: () => Promise<WorkflowDefinitionV2Summary[]>
  createTicketV2?: (request: StudioWorkflowCreateTicket) => Promise<StudioTicket>
  getTicketV2?: (request: StudioWorkflowTicketRef) => Promise<StudioTicket | null>
  onTicketChangedV2?: (listener: () => void) => () => void
  previewStartV2?: (request: StudioWorkflowRunRequest) => Promise<StudioWorkflowPreview>
  startV2?: (request: StudioWorkflowStartRequest) => Promise<WorkflowRunRecord>
  saveDraftV2?: (request: StudioWorkflowDraftWrite) => Promise<WorkflowDefinitionV2Record>
  publishV2?: (request: StudioWorkflowPublish) => Promise<WorkflowDefinitionV2Record>
  createFromTemplateV2?: (
    request: StudioWorkflowTemplateCopy
  ) => Promise<WorkflowDefinitionV2Record>
  getV2: (request: {
    workflowId: string
    version?: number
  }) => Promise<WorkflowDefinitionV2Record | null>
}
