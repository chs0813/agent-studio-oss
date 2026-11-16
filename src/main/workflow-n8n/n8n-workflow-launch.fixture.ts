export function workflowLaunchSource(input?: {
  agentId: string
  prompt: string
  workspaceId?: string
}) {
  const source = {
    schemaVersion: 2,
    workflowId: 'source',
    version: 1,
    lifecycle: 'draft',
    title: 'Easel image',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    createdAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'image',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Image',
        config: {
          target: { mode: 'fixed_agent', agentId: input?.agentId ?? 'existing' },
          promptTemplate: input?.prompt ?? 'Use the existing image module.',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          ...(input?.workspaceId ? { legacyWorkspaceId: input.workspaceId } : {})
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'a',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'image', port: 'input' }
      },
      {
        id: 'b',
        source: { nodeId: 'image', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
  return source
}
