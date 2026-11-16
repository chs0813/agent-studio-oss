import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { WorkflowTaskSpecSchema } from '../../shared/agent-studio/workflow-types'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { n8nEaselOutputContract } from './n8n-easel-output-contract'
import { n8nNativeTaskName } from './n8n-native-task-bindings'

type Graph = N8nExecutionSnapshot['workflowData']
const edge = (node: string) => ({ node, type: 'main', index: 0 })
const connectionsSchema = z.record(z.string(), z.unknown())

function outputNode(node: Graph['nodes'][number]) {
  const match = /^(?:(.+): )?Read native output$/.exec(node.name)
  if (!match || node.type !== 'n8n-nodes-base.httpRequest') {
    return null
  }
  const label = match[1]
  const selector = label
    ? `$(${JSON.stringify(`${label}: Native task identity`)})`
    : "$('Native task identity')"
  const prefix = `={{ JSON.stringify({...${selector}.first().json, output: `
  const ending = ' }) }}'
  const body = node.parameters.jsonBody
  if (typeof body !== 'string' || !body.startsWith(prefix) || !body.endsWith(ending)) {
    return null
  }
  const reference = `$(${JSON.stringify(node.name)})`
  const legacyReask = `, expectedReceipt: $runIndex > 0 ? ${reference}.first(0, 0).json.output : undefined`
  const pendingReask = `, expectedReceipt: $runIndex > 0 ? (${reference}.first(0, $runIndex - 1).json.output ?? undefined) : undefined`
  const reask = [legacyReask, pendingReask].find((suffix) => body.endsWith(suffix + ending))
  const schemaEnd = -(ending.length + (reask?.length ?? 0))
  let parsed: unknown
  try {
    parsed = JSON.parse(body.slice(prefix.length, schemaEnd))
  } catch {
    return null
  }
  const output = WorkflowTaskSpecSchema.shape.output.safeParse(parsed)
  if (!output.success) {
    return null
  }
  let contract: ReturnType<typeof n8nEaselOutputContract>
  try {
    contract = n8nEaselOutputContract(output.data, label ?? 'ingest')
  } catch {
    return null
  }
  const baseBody = prefix + JSON.stringify(output.data, null, 2)
  if (
    body !== baseBody + (reask ?? '') + ending ||
    node.id !== (label ? `${label}-Read native output` : 'Read native output') ||
    node.typeVersion !== 4.4 ||
    node.parameters.method !== 'POST' ||
    node.parameters.authentication !== 'genericCredentialType' ||
    node.parameters.genericAuthType !== 'httpHeaderAuth' ||
    !node.credentials?.httpHeaderAuth?.id ||
    typeof node.parameters.url !== 'string' ||
    !/^http:\/\/127\.0\.0\.1:\d+\/tasks\/(?:output|easel-output)$/.test(node.parameters.url)
  ) {
    throw new Error('n8n_native_task_retry_definition_changed')
  }
  return {
    label,
    stage: contract.schema.properties.stage.enum[0],
    reask,
    legacyReask,
    pendingReask,
    nextBody: baseBody + (reask ? pendingReask : '') + ending,
    deliveryBody: `${
      baseBody
    }, expectedReceipt: ${reference}.first(${reask ? '0, 0' : ''}).json.output${ending}`,
    nextDeliveryBody: `${baseBody}, expectedReceipt: ${reference}.first().json.output${ending}`
  }
}

function readyNode(node: Graph['nodes'][number], label?: string) {
  const position = z.tuple([z.number(), z.number()]).parse(node.position)
  const name = n8nNativeTaskName('Easel output ready?', label)
  return {
    id: label ? `${label}-easel-output-ready` : 'easel-output-ready',
    name,
    type: 'n8n-nodes-base.if',
    typeVersion: 2.3,
    position: [position[0] + 120, position[1]],
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: 'easel-output-ready',
            leftValue: '={{ $json.output !== null }}',
            rightValue: '',
            operator: { type: 'boolean', operation: 'true', singleValue: true }
          }
        ],
        combinator: 'and'
      },
      looseTypeValidation: false,
      options: {}
    }
  }
}

/** Only a generated Easel output reader gains a pending branch back to its original polling loop. */
export function migrateN8nEaselOutputRetry<T extends Graph>(workflow: T, stage?: string): T {
  let graph = workflow
  for (const node of workflow.nodes) {
    const parsed = outputNode(node)
    if (!parsed || (stage && parsed.stage !== stage)) {
      continue
    }
    const name = (suffix: string) => n8nNativeTaskName(suffix, parsed.label)
    const connections = connectionsSchema.parse(graph.connections)
    const ready = readyNode(node, parsed.label)
    const existing = graph.nodes.filter((entry) => entry.name === ready.name)
    const target = ['design-table', 'preview'].includes(parsed.stage)
      ? name('Human approval')
      : name('Native result')
    const delivery =
      target === name('Human approval')
        ? graph.nodes.find((entry) => entry.name === name('Read delivery receipt'))
        : undefined
    const migratedReader =
      typeof node.parameters.url === 'string' && node.parameters.url.endsWith('/easel-output')
    if (
      target === name('Human approval') &&
      (!delivery ||
        delivery.type !== 'n8n-nodes-base.httpRequest' ||
        !isDeepStrictEqual(delivery.credentials, node.credentials) ||
        delivery.parameters.jsonBody !==
          (migratedReader ? parsed.nextDeliveryBody : parsed.deliveryBody))
    ) {
      throw new Error('n8n_native_task_retry_definition_changed')
    }
    if (
      !graph.nodes.some(
        (entry) =>
          entry.name === name('Await native receipt') && entry.type === 'n8n-nodes-base.wait'
      ) ||
      !graph.nodes.some(
        (entry) => entry.name === name('Completed?') && entry.type === 'n8n-nodes-base.if'
      ) ||
      !isDeepStrictEqual(connections[name('Completed?')], {
        main: [[edge(node.name)], [edge(name('Still running?'))]]
      })
    ) {
      throw new Error('n8n_native_task_retry_definition_changed')
    }
    if (migratedReader) {
      const saved = existing[0]
      if (
        node.parameters.jsonBody !== parsed.nextBody ||
        existing.length !== 1 ||
        !saved ||
        !Object.entries(ready).every(([key, value]) => isDeepStrictEqual(saved[key], value)) ||
        !isDeepStrictEqual(connections[node.name], { main: [[edge(ready.name)]] }) ||
        !isDeepStrictEqual(connections[ready.name], {
          main: [[edge(target)], [edge(name('Await native receipt'))]]
        })
      ) {
        throw new Error('n8n_native_task_retry_definition_changed')
      }
      continue
    }
    if (
      existing.length ||
      connections[ready.name] !== undefined ||
      !isDeepStrictEqual(connections[node.name], { main: [[edge(target)]] })
    ) {
      throw new Error('n8n_native_task_retry_definition_changed')
    }
    graph = {
      ...graph,
      nodes: graph.nodes.flatMap((entry) =>
        entry === node
          ? [
              {
                ...entry,
                parameters: {
                  ...entry.parameters,
                  jsonBody: parsed.nextBody,
                  url: String(entry.parameters.url).replace(/\/output$/, '/easel-output')
                }
              },
              ready
            ]
          : [
              entry === delivery
                ? {
                    ...entry,
                    parameters: { ...entry.parameters, jsonBody: parsed.nextDeliveryBody }
                  }
                : entry
            ]
      ),
      connections: {
        ...connections,
        [node.name]: { main: [[edge(ready.name)]] },
        [ready.name]: { main: [[edge(target)], [edge(name('Await native receipt'))]] }
      }
    }
  }
  return graph
}
