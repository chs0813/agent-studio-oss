import { readStudioOrchestrationOwner } from './studio-orchestration-owner'
import { createExternalTaskRuntimeOwner } from '../studio-external-task-tickets/external-task-runtime-owner'
import { createStudioKnowledgeApprovalReader } from '../studio-messaging/studio-knowledge-approval-reader'
import { createStudioOrganizationRpcOwner } from '../organization/studio-organization-rpc-owner'
import type { Store } from '../persistence'

/** Install original resource readers and provider execution against this host's existing owners. */
export function createStudioSourceRpcOwners(
  readStore: () => Store | null,
  linear: Parameters<typeof createExternalTaskRuntimeOwner>[1]
) {
  return {
    readStudioKnowledgeApproval: createStudioKnowledgeApprovalReader(readStudioOrchestrationOwner),
    externalTaskSources: createExternalTaskRuntimeOwner(readStore, linear),
    ...createStudioOrganizationRpcOwner(readStore)
  }
}
