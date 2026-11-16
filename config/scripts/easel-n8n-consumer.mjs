import { createHash } from 'node:crypto'
import { hasRuntimeRpcErrorCode } from '../../src/shared/runtime-rpc-error-code.ts'

// A consumer of the existing host API, not an engine, scheduler or state store.
export function createEaselN8nConsumer(api, input) {
  if (
    !api ||
    ['start', 'get'].some((name) => typeof api.runs?.[name] !== 'function') ||
    ['getControls', 'getOutputs', 'cancel'].some(
      (name) => typeof api.executions?.[name] !== 'function'
    )
  ) {
    throw new Error('scoped_n8n_consumer_unavailable')
  }
  const text = JSON.stringify(input.definition)
  const request = {
    connectionId: input.connectionId,
    engineConnectionId: input.engineConnectionId,
    text,
    sourceHash: `sha256:${createHash('sha256').update(text).digest('hex')}`,
    workflowRunId: input.workflowRunId,
    correlationId: input.correlationId
  }
  const nodeId = input.nodeId ?? 'image'
  const launchScope = {
    connectionId: request.connectionId,
    workflowRunId: request.workflowRunId
  }
  let attempted
  const validateLaunch = (launch) => {
    if (
      launch &&
      (launch.connectionId !== request.connectionId ||
        launch.engineConnectionId !== request.engineConnectionId ||
        launch.workflowRunId !== request.workflowRunId)
    ) {
      throw new Error('saved_n8n_launch_scope_mismatch')
    }
    return launch
  }
  const locate = async () => validateLaunch(await api.runs.get(launchScope))
  const start = () => {
    attempted ??= (async () => {
      try {
        return {
          launch: validateLaunch(await api.runs.start(request)),
          deliveryUnverifiable: false
        }
      } catch (error) {
        if (!hasRuntimeRpcErrorCode(error, 'n8n_automation_delivery_unverifiable')) {
          throw error
        }
        // Only the owner can reconcile an accepted request. Never submit it again.
        return { launch: null, deliveryUnverifiable: true }
      }
    })()
    return attempted
  }
  const tasks = (controls) => [
    controls.nativeTask,
    ...(controls.nativeTasks?.map((entry) => entry.task) ?? [])
  ]
  const unknown = (task) =>
    task.state === 'unverifiable' || (task.state === 'known' && task.status === 'unknown')
  const live = (task) =>
    task.state === 'known' &&
    ['queued', 'dispatching', 'submitted', 'working'].includes(task.status)
  const controlsFor = async (launch) => {
    const scope = { connectionId: request.connectionId, executionId: launch.executionId }
    const controls = await api.executions.getControls(scope)
    if (
      controls.execution.id !== scope.executionId ||
      (launch.engineWorkflow && controls.execution.workflowId !== launch.engineWorkflow.workflowId)
    ) {
      throw new Error('saved_n8n_control_scope_mismatch')
    }
    return { scope, controls }
  }
  const read = async () => {
    const launch = await locate()
    if (!launch?.executionId) {
      return { state: 'pending', launch }
    }
    const { scope, controls } = await controlsFor(launch)
    const base = { launch, controls }
    if (tasks(controls).some(unknown)) {
      return { ...base, state: 'unverifiable' }
    }
    if (controls.cancellationPending || tasks(controls).some(live)) {
      return { ...base, state: 'pending' }
    }
    if (
      ['error', 'canceled', 'crashed'].includes(controls.execution.status) ||
      tasks(controls).some(
        (task) =>
          task.state === 'known' && ['failed', 'interrupted', 'cancelled'].includes(task.status)
      )
    ) {
      return { ...base, state: 'failed' }
    }
    if (controls.execution.status !== 'success') {
      return { ...base, state: 'pending' }
    }
    const outputs = await api.executions.getOutputs(scope)
    if (
      outputs.execution.id !== scope.executionId ||
      outputs.execution.workflowId !== controls.execution.workflowId ||
      outputs.execution.status !== 'success' ||
      outputs.outputs.some(
        (entry) =>
          entry.receipt.executionId !== scope.executionId || entry.receipt.nodeId !== nodeId
      )
    ) {
      throw new Error('saved_n8n_output_scope_mismatch')
    }
    if (!outputs.outputs.length) {
      throw new Error('saved_n8n_output_missing')
    }
    return {
      ...base,
      state: 'succeeded',
      outputs,
      artifactRefs: outputs.outputs.flatMap((entry) => entry.receipt.artifactRefs)
    }
  }
  const cancel = async () => {
    const launch = await locate()
    if (!launch?.executionId) {
      return null
    }
    const { scope, controls } = await controlsFor(launch)
    if (controls.cancellationPending || tasks(controls).some(unknown)) {
      return null
    }
    if (
      ['running', 'waiting', 'new'].includes(controls.execution.status) ||
      tasks(controls).some(live)
    ) {
      return api.executions.cancel(scope)
    }
    return null
  }
  return { start, read, cancel }
}
