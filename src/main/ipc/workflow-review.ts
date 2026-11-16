import { isDeepStrictEqual } from 'node:util'
import { ipcMain } from 'electron'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import { resolveWorkflowReviewRunBinding } from '../workflow/workflow-review-run-binding'
import { assertWorkflowReviewEvidenceScope } from '../workflow/workflow-review-evidence'
import type { StudioOrchestrationOwner } from '../startup/studio-orchestration-owner'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { readWorkflowReviewDeliveryView } from '../workflow/workflow-review-delivery-view-reader'
import { readWorkflowReviewAcceptedArtifact } from '../workflow/workflow-review-accepted-artifact-read'
import {
  WorkflowReviewContractIdRequestSchema,
  WorkflowReviewContractIpcCreateRequestSchema,
  WorkflowReviewContractIpcTransitionRequestSchema,
  type WorkflowReviewParticipant,
  type WorkflowReviewContract
} from '../../shared/agent-studio/workflow-review-contract'

export function registerWorkflowReviewHandlers(
  orchestration: StudioOrchestrationOwner | null,
  readRun: (workflowRunId: string) => WorkflowRunRecord | null
): void {
  const collaborationKernel = orchestration?.collaborationKernel
  const requireReviewRepository = () => {
    if (!collaborationKernel) {
      throw new Error('workflow_review_unavailable')
    }
    return collaborationKernel.repository
  }
  ipcMain.handle('workflow:reviewList', () =>
    requireReviewRepository().listWorkflowReviewContracts()
  )
  ipcMain.handle('workflow:reviewGet', (_event, input: unknown) => {
    const request = WorkflowReviewContractIdRequestSchema.parse(input)
    return requireReviewRepository().getWorkflowReviewContract(request.contractId)
  })
  // Why these two are separate, read-only channels rather than extra fields on reviewList/reviewGet:
  // a viewer asks "what version was delivered" without also receiving the participants' session and
  // owner identity, which it has no use for. Both are pure reads over the durable rows, so they carry
  // no trusted-renderer requirement and can never mutate a contract.
  ipcMain.handle('workflow:reviewDeliveryList', () => {
    const repository = requireReviewRepository()
    return repository
      .listWorkflowReviewContracts()
      .map((contract) =>
        readWorkflowReviewDeliveryView(
          { repository, run: readRun(contract.workflowRunId) },
          contract
        )
      )
      .filter((view) => view !== null)
  })
  ipcMain.handle('workflow:reviewDeliveryGet', (_event, input: unknown) => {
    const request = WorkflowReviewContractIdRequestSchema.parse(input)
    const repository = requireReviewRepository()
    const contract = repository.getWorkflowReviewContract(request.contractId)
    return contract
      ? readWorkflowReviewDeliveryView(
          { repository, run: readRun(contract.workflowRunId) },
          contract
        )
      : null
  })
  // Why a separate channel from reviewDeliveryGet: this one reads the accepted file's CONTENT and
  // proves it against the accepted hash, so it is a stronger action than listing identities. It still
  // takes only a contract id — main resolves the artifact and the bytes.
  ipcMain.handle('workflow:reviewDeliveryReadArtifact', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    const request = WorkflowReviewContractIdRequestSchema.parse(input)
    return readWorkflowReviewAcceptedArtifact(
      { repository: requireReviewRepository(), readRun },
      request.contractId
    )
  })
  ipcMain.handle('workflow:reviewCreate', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    const request = WorkflowReviewContractIpcCreateRequestSchema.parse(input)
    const run = readRun(request.workflowRunId)
    const workflowBinding = resolveWorkflowReviewRunBinding(
      request,
      run,
      (
        orchestration?.reviewExecutionAuthority ?? orchestration?.nativeWorkflowAuthority
      )?.getExecutionIdentity(request.workflowRunId) ?? null
    )
    if (!run) {
      throw new Error('workflow_review_run_not_found')
    }
    assertWorkflowReviewEvidenceScope({
      refId: request.draftRefId,
      executorAgentId: request.participantAgentIds.executor,
      workflowRun: run,
      repository: requireReviewRepository(),
      readNodeIdentity: (runId, nodeId) => readNativeNodeIdentity(orchestration, runId, nodeId)
    })
    const { participantAgentIds, ...durableRequest } = request
    const room = orchestration?.ensureRoomV2()
    if (!room) {
      throw new Error('workflow_review_room_binding_unavailable')
    }
    return requireReviewRepository().createWorkflowReviewContract({
      ...durableRequest,
      workflowBinding,
      participants: {
        coordinator: localReviewParticipant(),
        executor: room.reviewParticipant(request.roomId, participantAgentIds.executor),
        reviewer: room.reviewParticipant(request.roomId, participantAgentIds.reviewer)
      }
    })
  })
  ipcMain.handle('workflow:reviewSubmit', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return unavailableReviewRoleMutation(input)
  })
  ipcMain.handle('workflow:reviewRequestRework', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return unavailableReviewRoleMutation(input)
  })
  ipcMain.handle('workflow:reviewResubmit', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return unavailableReviewRoleMutation(input)
  })
  ipcMain.handle('workflow:reviewAccept', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    return unavailableReviewRoleMutation(input)
  })
  ipcMain.handle('workflow:reviewDeliver', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    const request = WorkflowReviewContractIpcTransitionRequestSchema.parse(input)
    const repository = requireReviewRepository()
    const contract = repository.getWorkflowReviewContract(request.contractId)
    if (!contract) {
      throw new Error('workflow_review_contract_not_found')
    }
    assertCurrentReviewRoomBindings(orchestration, contract)
    if (contract.roomId) {
      if (!orchestration?.nativeWorkflowAuthority) {
        throw new Error('workflow_review_native_authority_unavailable')
      }
      const run = readRun(contract.workflowRunId)
      if (!run) {
        throw new Error('workflow_review_run_not_found')
      }
      assertWorkflowReviewEvidenceScope({
        refId: contract.draftRefId,
        executorAgentId: contract.participants.executor.roomBinding?.agentId ?? '',
        workflowRun: run,
        repository,
        readNodeIdentity: (runId, nodeId) => readNativeNodeIdentity(orchestration, runId, nodeId)
      })
    }
    // Binding equality and content checks cannot certify authenticated producer/reviewer turns.
    // A coordinator-authenticated delivery writer is not connected to this operator IPC.
    throw new Error('workflow_review_delivery_certification_unavailable')
  })
}

function readNativeNodeIdentity(
  orchestration: StudioOrchestrationOwner | null,
  runId: string,
  nodeId: string
) {
  const authority =
    orchestration?.reviewExecutionAuthority ?? orchestration?.nativeWorkflowAuthority
  return typeof authority?.getNodeExecutionIdentity === 'function'
    ? authority.getNodeExecutionIdentity(runId, nodeId)
    : null
}

function assertCurrentReviewRoomBindings(
  orchestration: StudioOrchestrationOwner | null,
  contract: WorkflowReviewContract
): void {
  if (!contract.roomId) {
    return
  }
  const room = orchestration?.ensureRoomV2()
  if (!room) {
    throw new Error('workflow_review_room_binding_unavailable')
  }
  for (const role of ['executor', 'reviewer'] as const) {
    const participant = contract.participants[role]
    const agentId = participant.roomBinding?.agentId
    if (
      !agentId ||
      !isDeepStrictEqual(room.reviewParticipant(contract.roomId, agentId), participant)
    ) {
      throw new Error('workflow_review_room_binding_changed')
    }
  }
}

function unavailableReviewRoleMutation(input: unknown): never {
  WorkflowReviewContractIpcTransitionRequestSchema.parse(input)
  throw new Error('workflow_review_role_authentication_unavailable')
}

function localReviewParticipant(): WorkflowReviewParticipant {
  return { actorId: 'studio:local-user', systemId: 'studio', sessionId: 'local-session' }
}
