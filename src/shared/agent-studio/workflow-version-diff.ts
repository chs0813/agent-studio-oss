import type { WorkflowDefinitionV2Record } from './workflow-v2-types'

export type WorkflowVersionDiff = Readonly<{
  fromVersion: number
  toVersion: number
  titleChanged: boolean
  inputSchemaChanged: boolean
  outputSchemaChanged: boolean
  planHashChanged: boolean
  addedNodeIds: readonly string[]
  removedNodeIds: readonly string[]
  changedNodeIds: readonly string[]
}>

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`
  }
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export function diffWorkflowVersions(
  from: WorkflowDefinitionV2Record,
  to: WorkflowDefinitionV2Record
): WorkflowVersionDiff {
  const fromNodes = new Map(from.definition.nodes.map((node) => [node.id, node]))
  const toNodes = new Map(to.definition.nodes.map((node) => [node.id, node]))
  const addedNodeIds = [...toNodes.keys()].filter((id) => !fromNodes.has(id)).sort()
  const removedNodeIds = [...fromNodes.keys()].filter((id) => !toNodes.has(id)).sort()
  const changedNodeIds = [...toNodes.keys()]
    .filter((id) => {
      const before = fromNodes.get(id)
      const after = toNodes.get(id)
      return before && after && stableJson(before) !== stableJson(after)
    })
    .sort()
  return {
    fromVersion: from.definition.version,
    toVersion: to.definition.version,
    titleChanged: from.definition.title !== to.definition.title,
    inputSchemaChanged:
      stableJson(from.definition.inputSchema) !== stableJson(to.definition.inputSchema),
    outputSchemaChanged:
      stableJson(from.definition.outputSchema) !== stableJson(to.definition.outputSchema),
    planHashChanged: from.planHash !== to.planHash,
    addedNodeIds,
    removedNodeIds,
    changedNodeIds
  }
}
