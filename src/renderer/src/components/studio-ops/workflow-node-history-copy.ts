import { translate } from '@/i18n/i18n'
import type { StudioWorkflowNodeHistoryResponse } from '../../../../shared/studio-workflow-node-history'
type Reason = Extract<StudioWorkflowNodeHistoryResponse, { available: false }>['reason']
export function workflowNodeHistoryReason(reason: Reason): string {
  const copy: Record<Reason, string> = {
    workflow_binding_unverified: translate(
      'agentStudio.cockpitOperations.historyBinding',
      'The original work order and run binding is unverified.'
    ),
    workflow_node_not_found: translate(
      'agentStudio.cockpitOperations.historyNodeMissing',
      'The original workflow node was not found.'
    ),
    workflow_node_not_started: translate(
      'agentStudio.cockpitOperations.historyNodeNotStarted',
      'This original node has no confirmed session yet.'
    ),
    workflow_session_remote: translate(
      'agentStudio.cockpitOperations.historyRemote',
      'The original remote session has no supported passive history reader.'
    ),
    workflow_history_unsupported: translate(
      'agentStudio.cockpitOperations.historyUnsupported',
      'This provider has no supported passive history reader.'
    ),
    workflow_history_not_found: translate(
      'agentStudio.cockpitOperations.historyNotFound',
      'The original session transcript was not found.'
    ),
    workflow_history_read_failed: translate(
      'agentStudio.cockpitOperations.historyReadFailed',
      'The original session transcript could not be read.'
    ),
    workflow_session_changed: translate(
      'agentStudio.cockpitOperations.historySourceChanged',
      'The original session history source changed.'
    )
  }
  return copy[reason]
}
