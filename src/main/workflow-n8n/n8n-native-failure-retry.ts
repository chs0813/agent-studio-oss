import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { N8nWorkflowCreateSchema } from '../../shared/workflow-n8n-engine-types'
import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { migrateN8nEaselOutputRetry } from './n8n-easel-output-retry-graph'

type Graph = N8nExecutionSnapshot['workflowData']
const failureParameters = { errorMessage: '={{ "native_task_" + $json.item.status }}' }
const edge = (node: string) => ({ node, type: 'main', index: 0 })
const object = z.record(z.string(), z.unknown())

/** Preserve every saved field except the generated terminal reader and its return edge. */
export function migrateN8nNativeFailures<T extends Graph>(workflow: T): T {
  const connections = object.parse(workflow.connections)
  let changed = false
  const nodes = workflow.nodes.map((node) => {
    if (node.type !== 'n8n-nodes-base.stopAndError' || !/^(.*: )?Native failure$/.test(node.name)) {
      return node
    }
    const prefix = node.name.slice(0, -'Native failure'.length)
    const named = (suffix: string) =>
      workflow.nodes.filter((entry) => entry.name === prefix + suffix)
    const [receipt] = named('Read native receipt')
    const selector = prefix
      ? `$(${JSON.stringify(`${prefix}Native task identity`)})`
      : "$('Native task identity')"
    if (
      named('Read native receipt').length !== 1 ||
      named('Completed?').length !== 1 ||
      named('Native task identity').length !== 1 ||
      named('Still running?').length !== 1 ||
      node.id !== (prefix ? `${prefix.slice(0, -2)}-stop` : 'stop') ||
      node.typeVersion !== 1 ||
      (!isDeepStrictEqual(node.parameters, failureParameters) &&
        !isDeepStrictEqual(node.parameters, { errorType: 'errorMessage', ...failureParameters })) ||
      node.credentials !== undefined ||
      connections[node.name] !== undefined ||
      receipt?.type !== 'n8n-nodes-base.httpRequest' ||
      receipt.typeVersion !== 4.4 ||
      typeof receipt.parameters.url !== 'string' ||
      !/^http:\/\/127\.0\.0\.1:\d+\/tasks\/status$/.test(receipt.parameters.url) ||
      receipt.parameters.method !== 'POST' ||
      receipt.parameters.authentication !== 'genericCredentialType' ||
      receipt.parameters.genericAuthType !== 'httpHeaderAuth' ||
      !receipt.credentials?.httpHeaderAuth?.id ||
      receipt.parameters.jsonBody !== `={{ JSON.stringify({...${selector}.first().json }) }}` ||
      !isDeepStrictEqual(connections[`${prefix}Read native receipt`], {
        main: [[edge(`${prefix}Completed?`)]]
      }) ||
      !isDeepStrictEqual(connections[`${prefix}Still running?`], {
        main: [[edge(`${prefix}Await native receipt`)], [edge(node.name)]]
      })
    ) {
      throw new Error('n8n_native_task_retry_definition_changed')
    }
    changed = true
    return {
      ...node,
      type: receipt.type,
      typeVersion: receipt.typeVersion,
      credentials: structuredClone(receipt.credentials),
      parameters: {
        ...structuredClone(receipt.parameters),
        url: receipt.parameters.url.replace(/\/status$/, '/poll')
      }
    }
  })
  if (!changed) {
    return workflow
  }
  return {
    ...workflow,
    nodes,
    connections: {
      ...connections,
      ...Object.fromEntries(
        nodes
          .filter((node, index) => node !== workflow.nodes[index])
          .map((node) => [
            node.name,
            { main: [[edge(`${node.name.slice(0, -'Native failure'.length)}Completed?`)]] }
          ])
      )
    }
  }
}

/** Retries may change only this exact generated graph fragment, including all saved metadata. */
export function sameN8nNativeRetryGraph(current: Graph, parent: Graph): boolean {
  if (isDeepStrictEqual(current, parent)) {
    return true
  }
  try {
    return isDeepStrictEqual(
      migrateN8nEaselOutputRetry(current),
      migrateN8nEaselOutputRetry(migrateN8nNativeFailures(parent))
    )
  } catch {
    return false
  }
}

function draftOf(workflow: Record<string, unknown>) {
  return N8nWorkflowCreateSchema.parse({
    name: workflow.name,
    nodes: workflow.nodes,
    connections: workflow.connections,
    settings: workflow.settings,
    staticData: workflow.staticData ?? null,
    pinData: workflow.pinData ?? {},
    nodeGroups: workflow.nodeGroups ?? []
  })
}

async function sourceVersion(
  client: Partial<Pick<N8nEngineClient, 'getExecutionSnapshot'>>,
  execution: N8nExecutionSnapshot
) {
  let current = execution
  const seen = new Set<string>()
  for (let step = 0; step < 32; step++) {
    if (current.workflowVersionId) {
      return current.workflowVersionId
    }
    if (!current.retryOf || seen.has(current.id) || !client.getExecutionSnapshot) {
      break
    }
    seen.add(current.id)
    const parent = await client.getExecutionSnapshot(current.retryOf)
    if (
      parent.workflowId !== execution.workflowId ||
      !isDeepStrictEqual(parent.workflowData, current.workflowData)
    ) {
      break
    }
    current = parent
  }
  throw new Error('n8n_native_task_retry_definition_changed')
}

/** A cached stop node needs n8n's loadWorkflow; arbitrary edited definitions remain refused. */
export async function prepareN8nNativeFailureRetry(
  client: Partial<
    Pick<
      N8nEngineClient,
      'getWorkflow' | 'saveWorkflowDraft' | 'getWorkflowVersion' | 'getExecutionSnapshot'
    >
  >,
  execution: N8nExecutionSnapshot,
  sourceVersionId?: string,
  easelStage?: string
): Promise<boolean> {
  const failed = execution.workflowData.nodes.find(
    (node) => node.name === execution.data?.resultData.lastNodeExecuted
  )
  if (
    !easelStage &&
    (failed?.type !== 'n8n-nodes-base.stopAndError' || !/^(.*: )?Native failure$/.test(failed.name))
  ) {
    return false
  }
  const migrate = (graph: Graph) => {
    const native = migrateN8nNativeFailures(graph)
    return easelStage ? migrateN8nEaselOutputRetry(native, easelStage) : native
  }
  const migrated = migrate(execution.workflowData)
  if (!client.getWorkflow || !client.saveWorkflowDraft) {
    throw new Error('n8n_native_retry_migration_unavailable')
  }
  const current = await client.getWorkflow(execution.workflowId)
  let source = draftOf(execution.workflowData)
  let desired = draftOf(migrated)
  if (
    !isDeepStrictEqual(draftOf(current), source) &&
    !isDeepStrictEqual(draftOf(current), desired)
  ) {
    // The engine expands node defaults in execution snapshots. Compare the immutable source version,
    // rather than stripping arbitrary parameter differences from the current draft.
    const versionId = sourceVersionId ?? (await sourceVersion(client, execution))
    if (!client.getWorkflowVersion) {
      throw new Error('n8n_native_task_retry_definition_changed')
    }
    const version = await client.getWorkflowVersion(execution.workflowId, versionId)
    if (version.workflowId !== execution.workflowId || version.versionId !== versionId) {
      throw new Error('n8n_native_task_retry_definition_changed')
    }
    const original = {
      ...execution.workflowData,
      nodes: version.nodes,
      connections: version.connections
    }
    const savedGraph = {
      ...execution.workflowData,
      nodes: current.nodes,
      connections: current.connections
    }
    if (!sameN8nNativeRetryGraph(savedGraph, original)) {
      throw new Error('n8n_native_task_retry_definition_changed')
    }
    source = draftOf(savedGraph)
    desired = draftOf(migrate(savedGraph))
  }
  if (
    current.id !== execution.workflowId ||
    current.isArchived ||
    (!isDeepStrictEqual(draftOf(current), source) && !isDeepStrictEqual(draftOf(current), desired))
  ) {
    throw new Error('n8n_native_task_retry_definition_changed')
  }
  if (isDeepStrictEqual(draftOf(current), desired)) {
    return true
  }
  const saved = await client.saveWorkflowDraft(current.id, desired)
  const verified = await client.getWorkflow(current.id)
  if (
    saved.id !== current.id ||
    !saved.versionId ||
    verified.id !== current.id ||
    verified.versionId !== saved.versionId ||
    verified.active !== current.active ||
    (verified.activeVersionId ?? null) !== (current.activeVersionId ?? null) ||
    !isDeepStrictEqual(draftOf(verified), desired)
  ) {
    throw new Error('n8n_native_retry_migration_unverified')
  }
  return true
}
