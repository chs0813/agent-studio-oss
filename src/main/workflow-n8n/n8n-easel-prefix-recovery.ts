import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import type { N8nEaselResumeSchema, N8nWorkflowStartSchema } from '../../shared/workflow-n8n-launch'
import type { N8nLaunchJournal } from '../collaboration-kernel/n8n-launch-journal'
import type { N8nWorkflowLaunchClient } from './n8n-workflow-launch-transport'
import {
  easelVideoStages,
  EASEL_SOURCE_VIDEO_TEMPLATE_ID
} from '../../shared/media/easel-source-video-pipeline'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import { assertN8nWorkflowRetryOrigin } from './n8n-workflow-retry-origin'
import { nativeIdentitiesFromExecution, type N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { outputsFromN8nExecution } from './n8n-execution-outputs'
import { convertStudioNativeLinearFlow } from './n8n-studio-flow-conversion'
import { n8nEaselTaskPrompt, n8nEaselPredecessorApprovals } from './n8n-easel-task-inputs'
import { matchesN8nEaselTaskText } from './n8n-easel-native-retry'

export async function restoreN8nEaselPrefix(input: {
  request: z.infer<typeof N8nWorkflowStartSchema>
  converted: ReturnType<typeof convertStudioNativeLinearFlow>
  connection: Parameters<typeof convertStudioNativeLinearFlow>[1]
  tasks: NonNullable<N8nWorkflowLaunch['tasks']>
  existing: N8nWorkflowLaunch | null
  journal: N8nLaunchJournal<N8nWorkflowLaunch>
  readTask: N8nNativeHost['readTask']
  client: N8nWorkflowLaunchClient
  bridgeConnectionId: string
}) {
  if (!input.request.easelResume) {
    return undefined
  }
  const resume = input.request.easelResume
  let outputs = input.existing?.reusedOutputs
  let approvals = input.existing?.reusedApprovals
  if (!outputs) {
    const sourceLaunch = input.journal.get(resume.sourceWorkflowRunId)
    if (!sourceLaunch?.executionId || sourceLaunch.workflowRunId === input.request.workflowRunId) {
      throw new Error('n8n_easel_resume_source_unverifiable')
    }
    const execution = await input.client.getExecutionSnapshot(sourceLaunch.executionId)
    outputs = await recoverN8nEaselPrefix({
      ...input,
      source: input.converted.source,
      resume,
      sourceLaunch,
      execution,
      engineConnectionId: input.request.engineConnectionId
    })
    const contexts = await n8nEaselPredecessorApprovals(
      sourceLaunch,
      execution,
      resume.resumeAtStage,
      input.client
    )
    if (contexts.length) {
      approvals = contexts
    }
  }
  input.converted.draft = convertStudioNativeLinearFlow(
    input.converted.source,
    input.connection,
    outputs,
    approvals
  ).draft
  return {
    easelResume: resume,
    reusedOutputs: outputs,
    ...(approvals ? { reusedApprovals: approvals } : {})
  }
}

/** Reuse original bytes; crossing the first human gate also requires its accepted snapshot. */
export async function recoverN8nEaselPrefix(input: {
  resume: z.infer<typeof N8nEaselResumeSchema>
  source: WorkflowDefinitionV2
  tasks: NonNullable<N8nWorkflowLaunch['tasks']>
  sourceLaunch: N8nWorkflowLaunch
  execution: N8nExecutionSnapshot
  readTask: N8nNativeHost['readTask']
  client: Pick<N8nWorkflowLaunchClient, 'getExecutionSnapshot'>
  engineConnectionId: string
  bridgeConnectionId: string
}) {
  const { resume, source, tasks, sourceLaunch, execution } = input
  const count = easelVideoStages.indexOf(resume.resumeAtStage)
  if (
    source.sourceTemplateId !== EASEL_SOURCE_VIDEO_TEMPLATE_ID ||
    count < 1 ||
    count > 4 ||
    tasks.length !== 10 ||
    sourceLaunch.tasks?.length !== 10 ||
    tasks.some(
      (task, index) =>
        task.nodeId !== easelVideoStages[index] ||
        sourceLaunch.tasks?.[index]?.nodeId !== task.nodeId
    )
  ) {
    throw new Error('n8n_easel_resume_prefix_unsupported')
  }
  if (
    sourceLaunch.workflowRunId !== resume.sourceWorkflowRunId ||
    sourceLaunch.engineConnectionId !== input.engineConnectionId ||
    sourceLaunch.bridge.connectionId !== input.bridgeConnectionId
  ) {
    throw new Error('n8n_easel_resume_owner_changed')
  }
  if (sourceLaunch.executionId !== execution.id) {
    throw new Error('n8n_workflow_execution_mismatch')
  }
  await assertN8nWorkflowRetryOrigin(input.client, sourceLaunch, execution)
  if (!['success', 'error', 'canceled', 'crashed'].includes(execution.status)) {
    throw new Error('n8n_easel_resume_execution_not_terminal')
  }
  await n8nEaselPredecessorApprovals(sourceLaunch, execution, resume.resumeAtStage, input.client)
  if (
    tasks.some(
      (task, index) => !isDeepStrictEqual(task.binding, sourceLaunch.tasks?.[index]?.binding)
    )
  ) {
    throw new Error('n8n_easel_resume_binding_changed')
  }
  const identities = nativeIdentitiesFromExecution(execution)
  const items = new Map<string, Awaited<ReturnType<N8nNativeHost['readTask']>>>()
  for (const identity of identities) {
    if (identity.engineConnectionId !== input.engineConnectionId) {
      throw new Error('n8n_easel_resume_owner_changed')
    }
    const item = await input.readTask(identity)
    if (
      !item ||
      item.awaitingApproval ||
      !['completed', 'failed', 'cancelled', 'interrupted'].includes(item.status)
    ) {
      throw new Error('n8n_easel_resume_native_not_terminal')
    }
    items.set(JSON.stringify([identity.executionId, identity.nodeId]), item)
  }
  const outputs = outputsFromN8nExecution(execution)
  return Promise.all(
    tasks.slice(0, count).map(async (task, index) => {
      if (!isDeepStrictEqual(task, sourceLaunch.tasks?.[index])) {
        throw new Error('n8n_easel_resume_binding_changed')
      }
      const matches = outputs.filter((output) => output.receipt.nodeId === task.nodeId)
      const receipt = matches.length === 1 ? matches[0]?.receipt : undefined
      const item = receipt
        ? items.get(JSON.stringify([receipt.executionId, task.nodeId]))
        : undefined
      const prompt = await n8nEaselTaskPrompt(sourceLaunch, execution, task.nodeId, input.client)
      // An inherited legacy receipt was certified before input handoff existed.
      const inheritedLegacy = sourceLaunch.reusedOutputs?.some((value) =>
        isDeepStrictEqual(value, receipt)
      )
      if (
        !receipt ||
        !item ||
        item.status !== 'completed' ||
        item.id !== receipt.queueItemId ||
        item.turnId !== receipt.nativeTurnId ||
        (!(await matchesN8nEaselTaskText(item, prompt, task.prompt, task.nodeId)) &&
          !(inheritedLegacy && !item.easelRetry && item.text === task.prompt)) ||
        !isDeepStrictEqual(item.binding, task.binding) ||
        receipt.resultRef.kind !== 'provider_message' ||
        receipt.resultRef.ownerAgentId !== task.binding.managedAgentId ||
        receipt.resultRef.sessionId !== task.binding.sessionId
      ) {
        throw new Error('n8n_easel_resume_output_unverifiable')
      }
      return receipt
    })
  )
}
