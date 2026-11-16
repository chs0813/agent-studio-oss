import { easelPrefixFixture } from './n8n-easel-prefix-recovery.fixture'
import { businessApprovalRefAt } from './n8n-execution-snapshot'

export async function easelApprovedDesignFixture(agent = 'codex') {
  const f = await easelPrefixFixture(agent)
  const data = f.execution.data!.resultData.runData!
  for (const task of f.tasks.slice(1, 4)) {
    const receipt = { ...f.receipt, nodeId: task.nodeId, queueItemId: `queue-${task.nodeId}` }
    data[`${task.nodeId}: Native task identity`] = [
      {
        data: {
          main: [
            [
              {
                json: {
                  executionId: f.execution.id,
                  nodeId: task.nodeId,
                  requestId: 'first',
                  managedAgentId: task.binding.managedAgentId,
                  engineConnectionId: f.sourceLaunch.engineConnectionId
                }
              }
            ]
          ]
        }
      }
    ]
    data[`${task.nodeId}: Read native output`] = [
      { data: { main: [[{ json: { output: receipt } }]] } }
    ]
  }
  const feedback = {
    decision: 'approved',
    approvalRef: '',
    notes: '批准设计，继续搭建 {{ literal }}'
  }
  const gate = 'design-table: Human approval'
  data[gate] = [
    {
      metadata: { resumeUrl: 'http://127.0.0.1:5678/webhook-waiting/14?signature=private' },
      source: [
        {
          previousNode: 'design-table: Read native output',
          previousNodeOutput: 0,
          previousNodeRun: 0
        }
      ],
      data: { main: [[{ json: { body: feedback } }]] }
    }
  ]
  feedback.approvalRef = businessApprovalRefAt(f.execution, gate, 0)!
  return { ...f, launch: { ...f.sourceLaunch, inputReceipts: 1 as const }, feedback }
}
