import type { N8nWorkflowDraft } from './n8n-native-task-workflow'

export type N8nNativeOutputBinding = { bindingName: string; outputNode: string }

/** n8n's delimiter scanner sees raw {{/}} even inside JS string literals. */
function expressionString(value: string): string {
  return JSON.stringify(value).replaceAll('{', '\\u007b').replaceAll('}', '\\u007d')
}

export function n8nNativeTaskName(name: string, label?: string): string {
  return label ? `${label}: ${name}` : name
}

/** Only generated node names change; user prompt bytes are never rewritten as selectors. */
export function scopeN8nNativeTaskNodes(
  workflow: N8nWorkflowDraft,
  label?: string
): N8nWorkflowDraft {
  if (!label) {
    return workflow
  }
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({
      ...node,
      id: `${label}-${node.id}`,
      name: n8nNativeTaskName(node.name, label)
    })),
    connections: Object.fromEntries(
      Object.entries(workflow.connections).map(([name, connections]) => [
        n8nNativeTaskName(name, label),
        {
          main: connections.main.map((edges) =>
            edges.map((edge) => ({ ...edge, node: n8nNativeTaskName(edge.node, label) }))
          )
        }
      ])
    )
  }
}

/** The expression selects one materialized value; values remain data even when they contain {{ }}. */
export function n8nNativeTaskPromptExpression(
  prompt: string,
  binding?: N8nNativeOutputBinding
): string {
  if (!binding) {
    return expressionString(prompt)
  }
  const token = `{{${binding.bindingName}}}`
  if (!prompt.includes(token) || prompt.split(token).join('').includes('{{')) {
    throw new Error('n8n_review_draft_binding_unsupported')
  }
  return `(() => {
    const refs = $(${expressionString(binding.outputNode)}).first().json.output?.valueRefs;
    if (refs?.length !== 1 || refs[0].kind !== 'inline_json' || refs[0].value === undefined) {
      throw new Error('n8n_review_draft_output_missing');
    }
    const value = refs[0].value;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return ${expressionString(prompt)}.split(${expressionString(token)}).join(text);
  })()`
}
