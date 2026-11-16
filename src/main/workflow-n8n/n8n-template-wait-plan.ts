import { z } from 'zod'
import type { N8nWorkflowDetail } from '../../shared/workflow-n8n-engine-types'

export type N8nTemplateScope = {
  connectionId: string
  engineConnectionId: string
  credentialId: string
  bridgeUrl: string
}
const Assignments = z.object({
  assignments: z.object({
    assignments: z.array(z.object({ name: z.string(), value: z.unknown() }))
  })
})
const Credential = z.object({ httpHeaderAuth: z.object({ id: z.string() }) })
const Edges = z.object({ main: z.array(z.array(z.object({ node: z.string() }))) })
const Imported = z.object({
  studioSource: z.object({
    schemaVersion: z.literal(2),
    sourceNodeId: z.string().min(1)
  })
})

function importedNodeId(workflow: N8nWorkflowDetail): string | undefined {
  const notes = workflow.nodes[0]?.notes
  if (typeof notes !== 'string') {
    return undefined
  }
  try {
    return Imported.parse(JSON.parse(notes)).studioSource.sourceNodeId
  } catch {
    return undefined
  }
}

/** Select only the saved Studio native receipt chain, never an arbitrary or webhook Wait. */
export function planN8nTemplateWaits(workflow: N8nWorkflowDetail, scope: N8nTemplateScope) {
  const waits: { node: string; seconds: number }[] = []
  let recognized = false
  const imported = importedNodeId(workflow)
  const next = (name: string) => {
    const edges = Edges.safeParse(workflow.connections[name])
    if (!edges.success || edges.data.main.length !== 1 || edges.data.main[0].length !== 1) {
      return
    }
    return workflow.nodes.find((node) => node.name === edges.data.main[0][0].node)
  }
  const nativeHttp = (node: N8nWorkflowDetail['nodes'][number] | undefined, route: string) => {
    if (!node || node.type !== 'n8n-nodes-base.httpRequest') {
      return false
    }
    const credential = Credential.safeParse(node.credentials)
    return (
      credential.success &&
      credential.data.httpHeaderAuth.id === scope.credentialId &&
      node.parameters.method === 'POST' &&
      node.parameters.url === `${scope.bridgeUrl}${route}` &&
      node.parameters.authentication === 'genericCredentialType' &&
      node.parameters.genericAuthType === 'httpHeaderAuth'
    )
  }
  for (const identity of workflow.nodes) {
    if (identity.type !== 'n8n-nodes-base.set') {
      continue
    }
    const parsed = Assignments.safeParse(identity.parameters)
    if (!parsed.success) {
      continue
    }
    const fields = new Map(
      parsed.data.assignments.assignments.map((field) => [field.name, field.value])
    )
    if (
      fields.get('nodeId') !== 'studio-native-agent' &&
      (!imported || fields.get('nodeId') !== imported)
    ) {
      continue
    }
    if (
      fields.get('executionId') !== '={{ $execution.id }}' ||
      fields.get('requestId') !== 'first' ||
      typeof fields.get('managedAgentId') !== 'string'
    ) {
      continue
    }
    if (
      fields.has('engineConnectionId') &&
      fields.get('engineConnectionId') !== scope.engineConnectionId
    ) {
      continue
    }
    const submit = next(identity.name)
    const wait = submit && next(submit.name)
    const receipt = wait && next(wait.name)
    if (
      !nativeHttp(submit, '/tasks') ||
      !nativeHttp(receipt, '/tasks/status') ||
      wait?.type !== 'n8n-nodes-base.wait' ||
      (wait.parameters.resume !== undefined && wait.parameters.resume !== 'timeInterval')
    ) {
      continue
    }
    const interval = z
      .object({
        amount: z.number().finite().nonnegative(),
        unit: z.enum(['seconds', 'minutes', 'hours', 'days'])
      })
      .safeParse(wait.parameters)
    if (!interval.success) {
      continue
    }
    recognized = true
    const multiplier = { seconds: 1, minutes: 60, hours: 3600, days: 86400 }
    const seconds = interval.data.amount * multiplier[interval.data.unit]
    if (seconds < 65) {
      waits.push({ node: wait.name, seconds })
    }
  }
  if (!recognized) {
    throw new Error('n8n_template_not_recognized')
  }
  return { waits, enableProgress: workflow.settings.saveExecutionProgress !== true }
}
