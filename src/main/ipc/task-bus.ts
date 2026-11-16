import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import {
  readWorkflowAuthority,
  mergeWorkflowAuthorities
} from '../workflow/workflow-execution-authority-read'
import { ipcMain } from 'electron'

import type { Store } from '../persistence'
import { createTaskBusReadModel } from '../task-bus/task-bus-read-model'
import { querySessionArtifacts } from '../task-bus/session-artifact-query'
import { WorkflowV2DefinitionService } from '../workflow-v2/workflow-v2-definition-service'
import { buildWorkflowExecutionDetail } from '../../shared/agent-studio/workflow-execution-detail'
import { registerWorkflowReviewHandlers } from './workflow-review'
import { registerWorkflowV2AuthoringHandlers } from './workflow-v2-authoring'
import { registerStudioWorkshopHandlers } from './studio-workshops'
import { registerWorkflowV2ExecutionHandlers } from './workflow-v2-execution'
import { registerN8nReviewTaskHandlers } from './n8n-review-tasks'
import {
  WorkflowRegressionConfirmRequestSchema,
  WorkflowRegressionEvaluateRequestSchema,
  WorkflowRegressionPreviewRequestSchema,
  WorkflowRegressionRejectRequestSchema,
  buildWorkflowRegressionPreview
} from '../../shared/agent-studio/workflow-regression-case'
import type { StudioOrchestrationOwner } from '../startup/studio-orchestration-owner'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'

type WorkflowRunReaderSink = Readonly<{
  setWorkflowRunReader: (reader: () => WorkflowRunRecord[]) => void
}>

/**
 * Task Bus history and original native workflow boundary. New work has no independent Task Bus writer.
 */
export function registerTaskBusHandlers(
  store: Pick<
    Store,
    | 'getWorkflowRuns'
    | 'getManagedAgentInstances'
    | 'getTaskBusRecords'
    | 'getManagedAgentDirectory'
    | 'saveManagedAgentStructure'
  >,
  orchestration: StudioOrchestrationOwner | null,
  workflowRunReaderSink?: WorkflowRunReaderSink
): () => void {
  const readModel = createTaskBusReadModel(store)
  // Why: the kernel, data plane and execution authority belong to the process
  // owner, so attaching a window cannot compose a second authority over the same
  // orchestration DB and re-run restart reconciliation on live runs.
  const collaborationKernel = orchestration?.collaborationKernel
  const workflowDataPlane = orchestration?.workflowDataPlane ?? null
  const nativeWorkflowAuthority = orchestration?.nativeWorkflowAuthority ?? null
  const executionReader = orchestration?.reviewExecutionAuthority ?? nativeWorkflowAuthority
  const listRuns = () =>
    mergeWorkflowAuthorities(store.getWorkflowRuns(), executionReader?.list() ?? [])
  const readRun = (id: string) =>
    readWorkflowAuthority(
      store.getWorkflowRuns().find((run) => run.workflowRunId === id) ?? null,
      executionReader?.get(id) ?? null
    )
  const workflowV2Definitions = collaborationKernel
    ? new WorkflowV2DefinitionService({ repository: collaborationKernel.repository })
    : null
  // Why: trigger history must reconcile from the native owner after a reload;
  // it cannot infer native terminal state from the legacy Task Bus projection.
  workflowRunReaderSink?.setWorkflowRunReader(listRuns)
  let closeWorkflowTickets = () => {}
  ipcMain.handle('taskBus:list', () => readModel.listTasks())
  ipcMain.handle('taskBus:listSessionArtifacts', (_event, input: unknown) =>
    querySessionArtifacts(store, input)
  )
  ipcMain.handle('workflow:list', async () => {
    return listRuns()
  })
  ipcMain.handle('workflow:get', (_event, workflowRunId: string) => readRun(workflowRunId))
  ipcMain.handle('workflow:getDetail', async (_event, workflowRunId: string) => {
    const run = readRun(workflowRunId)
    return run ? buildWorkflowExecutionDetail(run, readModel.listTasks()) : null
  })
  ipcMain.handle('workflow:cancel', async (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    if (!executionReader) {
      throw new Error('workflow_native_execution_authority_unavailable')
    }
    return executionReader.cancel(input)
  })
  ipcMain.handle('workflow:readResultMaterialization', (_event, input: unknown) =>
    workflowDataPlane ? workflowDataPlane.readProviderResultMaterialization(input) : null
  )

  registerN8nReviewTaskHandlers(orchestration?.reviewTasks ?? null)
  registerWorkflowReviewHandlers(orchestration, (workflowRunId) => {
    const native = executionReader?.get(workflowRunId) ?? null
    // Why: a native-looking legacy record is not proof of native ownership.
    readWorkflowAuthority(
      store.getWorkflowRuns().find((run) => run.workflowRunId === workflowRunId) ?? null,
      native
    )
    return native
  })

  ipcMain.handle('workflow:regressionList', () => {
    if (!collaborationKernel) {
      return []
    }
    return collaborationKernel.repository.listWorkflowRegressionCases()
  })
  ipcMain.handle('workflow:regressionPreview', async (_event, input: unknown) => {
    if (!collaborationKernel) {
      throw new Error('workflow_regression_unavailable')
    }
    const request = WorkflowRegressionPreviewRequestSchema.parse(input)
    const run = readRun(request.workflowRunId)
    if (!run) {
      return null
    }
    const preview = buildWorkflowRegressionPreview(run, request.nodeId)
    return collaborationKernel.repository.upsertWorkflowRegressionPreview(preview).record
  })
  ipcMain.handle('workflow:regressionConfirm', (_event, input: unknown) => {
    if (!collaborationKernel) {
      throw new Error('workflow_regression_unavailable')
    }
    const request = WorkflowRegressionConfirmRequestSchema.parse(input)
    if (request.actorId !== 'studio:local-user') {
      throw new Error('workflow_regression_actor_unavailable')
    }
    return collaborationKernel.repository.confirmWorkflowRegressionCase({
      ...request,
      confirmedAt: new Date().toISOString()
    }).record
  })
  ipcMain.handle('workflow:regressionReject', (_event, input: unknown) => {
    if (!collaborationKernel) {
      throw new Error('workflow_regression_unavailable')
    }
    const request = WorkflowRegressionRejectRequestSchema.parse(input)
    if (request.actorId !== 'studio:local-user') {
      throw new Error('workflow_regression_actor_unavailable')
    }
    return collaborationKernel.repository.rejectWorkflowRegressionCase({
      ...request,
      rejectedAt: new Date().toISOString()
    }).record
  })
  ipcMain.handle('workflow:regressionEvaluate', (_event, input: unknown) => {
    if (!collaborationKernel) {
      throw new Error('workflow_regression_unavailable')
    }
    const request = WorkflowRegressionEvaluateRequestSchema.parse(input)
    return collaborationKernel.repository.evaluateWorkflowRegressionCase({
      ...request,
      evaluatedAt: new Date().toISOString()
    }).record
  })
  if (workflowV2Definitions) {
    closeWorkflowTickets = registerWorkflowV2ExecutionHandlers(orchestration?.workflowRuns ?? null)
    registerWorkflowV2AuthoringHandlers(workflowV2Definitions)
    registerStudioWorkshopHandlers(store, workflowV2Definitions, Promise.resolve())
    ipcMain.handle('workflow:v2List', async () => {
      return workflowV2Definitions.list()
    })
    ipcMain.handle('workflow:v2Get', async (_event, input: unknown) => {
      return workflowV2Definitions.get(input)
    })
  }
  return () => {
    closeWorkflowTickets()
  }
}
