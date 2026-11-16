import { expect, it } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { WorkflowDataPlane } from './workflow-data-plane'
import {
  agentTask,
  downstreamNode,
  NOW,
  resultRef,
  runWith,
  sourceNode
} from './workflow-data-plane-test-fixtures'
import { workflowPromptHash } from './workflow-prompt-evidence'

it('appends literal ticket context after binding substitution and includes it in exact prompt evidence', async () => {
  const repository = new CollaborationKernelRepository(':memory:')
  try {
    repository.putReference(resultRef())
    repository.putWorkflowResultMaterialization({
      resultRef: resultRef(),
      value: 'Original answer',
      updatedAt: NOW
    })
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] }
    })
    const task = {
      ...agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
      workContext: 'Ticket goal preserves {{literal}} and {{answer}} exactly'
    }
    const resolved = await plane.resolvePromptWithEvidence({
      task,
      run: runWith([sourceNode(), downstreamNode()]),
      node: downstreamNode()
    })
    expect(resolved.prompt).toBe(
      'Ticket goal preserves {{literal}} and {{answer}} exactly\n\nSummarize Original answer'
    )
    expect(resolved.promptSha256).toBe(workflowPromptHash(resolved.prompt))
  } finally {
    repository.close()
  }
})
