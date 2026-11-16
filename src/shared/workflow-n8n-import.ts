import { z } from 'zod'
import { N8nWorkflowCreateSchema, type N8nWorkflowCreate } from './workflow-n8n-engine-types'

export type N8nImportPreview = {
  workflow: N8nWorkflowCreate
  nodeTypes: string[]
  credentialNeeds: { node: string; types: string[] }[]
  omittedFields: string[]
}

/** A new definition import never replays saved executions or source credential identities. */
export function previewN8nWorkflowImport(text: string): N8nImportPreview {
  const source = z
    .object({ name: z.string(), nodes: z.array(z.record(z.string(), z.unknown())) })
    .passthrough()
    .parse(JSON.parse(text))
  const credentialNeeds: N8nImportPreview['credentialNeeds'] = []
  const nodes = source.nodes.map((node) => {
    const { credentials, ...definition } = node
    if (credentials !== undefined) {
      const names = Object.keys(z.record(z.string(), z.unknown()).parse(credentials))
      if (names.length) {
        credentialNeeds.push({ node: z.string().parse(node.name), types: names })
      }
    }
    return definition
  })
  const workflow = N8nWorkflowCreateSchema.parse({
    name: source.name,
    nodes,
    connections: source.connections,
    settings: source.settings ?? {},
    ...(source.nodeGroups === undefined ? {} : { nodeGroups: source.nodeGroups })
  })
  return {
    workflow,
    nodeTypes: [...new Set(workflow.nodes.map((node) => node.type))],
    credentialNeeds,
    omittedFields: Object.keys(source).filter(
      (key) => !['name', 'nodes', 'connections', 'settings', 'nodeGroups'].includes(key)
    )
  }
}
