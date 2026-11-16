import { posix, resolve } from 'node:path'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import type {
  NativeChatEaselRetry,
  NativeChatQueueItem
} from '../../shared/native-chat-message-queue'
import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import { nativeChatQueueItemId } from '../native-chat/native-chat-message-queue-identity'
import { nativeQueueTextSha256 } from '../native-chat/native-chat-easel-retry'
import type { NativeHostDependencies } from './n8n-native-host-dependencies'
import type { N8nNativeTaskOutput } from './n8n-native-task-output'
import type { N8nAgentTaskIdentity } from './n8n-native-agent-task'
import { n8nEaselOutputContract, n8nEaselOutputDirectory } from './n8n-easel-output-contract'
import { prepareN8nEaselSourceRequest, readN8nEaselSourceRequest } from './n8n-easel-source-request'

export async function retryN8nEaselStage(
  deps: Pick<NativeHostDependencies, 'store' | 'queue'>,
  outputs: N8nNativeTaskOutput | undefined,
  identity: N8nAgentTaskIdentity,
  prompt: string,
  output: WorkflowTaskSpec['output'],
  binding: NativeSessionBinding
) {
  const owner = outputs
  if (!owner) {
    throw new Error('n8n_workflow_output_owner_unavailable')
  }
  easelWorkspace(deps.store, binding)
  const failure = await owner.easelBusinessFailure(identity, output, binding)
  if (!failure) {
    return null
  }
  const { item } = failure
  const contract = n8nEaselOutputContract(output, identity.nodeId)
  const baseReportPath = contract.schema.properties.artifactPath.enum[0]
  const id = nativeChatQueueItemId(nativeChatQueueScopeKey(item), `retry:${item.id}`)
  const directory = posix.join(posix.dirname(baseReportPath), 'attempts', id)
  const attemptReportPath = posix.join(directory, 'stage-report.json')
  if (!failure.reportSha256) {
    throw new Error('n8n_easel_report_hash_missing')
  }
  const proof = {
    reportSha256: failure.reportSha256,
    baseReportPath,
    failedReportPath: failure.reportPath,
    attemptReportPath
  }
  const text = await prepareN8nEaselText(
    deps.store,
    item.binding,
    n8nEaselRetryPrompt(prompt, proof),
    directory
  )
  return deps.queue.retryEaselStage(item, text, {
    parentTurnId: item.turnId ?? '',
    parentTextSha256: nativeQueueTextSha256(item.text),
    textSha256: nativeQueueTextSha256(text),
    ...proof
  })
}

export function n8nEaselRetryPrompt(
  prompt: string,
  proof: Pick<
    NativeChatEaselRetry,
    'baseReportPath' | 'attemptReportPath' | 'failedReportPath' | 'reportSha256'
  >
) {
  return `${prompt.replaceAll(posix.dirname(proof.baseReportPath), posix.dirname(proof.attemptReportPath))}\n\n当前阶段上次报告 ${proof.failedReportPath}（${proof.reportSha256}）明确失败。核对该文件后修复原因；保留它和所有前序产物，只在当前尝试目录写入新结果。`
}

/** Certification reads evidence without recreating a lost request file. */
export async function matchesN8nEaselTaskText(
  item: NativeChatQueueItem,
  prompt: string,
  frozenPrompt: string,
  nodeId: string
) {
  if (!item.easelRetry && item.text === prompt) {
    return true
  }
  if (!item.binding.cwd) {
    return false
  }
  try {
    const directory = n8nEaselOutputDirectory(frozenPrompt, nodeId)
    const proof = item.easelRetry
    if (
      proof &&
      (proof.baseReportPath !== posix.join(directory, 'stage-report.json') ||
        proof.attemptReportPath !==
          posix.join(directory, 'attempts', item.id, 'stage-report.json') ||
        proof.textSha256 !== nativeQueueTextSha256(item.text))
    ) {
      return false
    }
    const expected = await readN8nEaselSourceRequest({
      workspacePath: item.binding.cwd,
      text: proof ? n8nEaselRetryPrompt(prompt, proof) : prompt,
      outputDirectory: proof ? posix.dirname(proof.attemptReportPath) : directory
    })
    return item.text === expected.text
  } catch {
    return false
  }
}

function easelWorkspace(
  store: NativeHostDependencies['store'],
  binding: NativeSessionBinding
): string {
  const agent = store
    .getManagedAgentInstances()
    .find((value) => value.id === binding.managedAgentId)
  if (
    !agent ||
    agent.disabled ||
    !binding.cwd ||
    !agent.workspacePath ||
    managedAgentWorkspaceHost(agent.workspaceId, store) !== 'local' ||
    resolve(binding.cwd) !== resolve(agent.workspacePath)
  ) {
    throw new Error('n8n_easel_source_request_host_unverifiable')
  }
  return binding.cwd
}

export async function prepareN8nEaselText(
  store: NativeHostDependencies['store'],
  binding: NativeSessionBinding,
  text: string,
  directory: string
) {
  return (
    await prepareN8nEaselSourceRequest({
      workspacePath: easelWorkspace(store, binding),
      text,
      outputDirectory: directory
    })
  ).text
}
