import { describe, expect, it } from 'vitest'
import { easelApprovedDesignFixture } from './n8n-easel-approved-design.fixture'
import { recoverN8nEaselPrefix } from './n8n-easel-prefix-recovery'
import { n8nEaselPredecessorApprovals, n8nEaselTaskPrompt } from './n8n-easel-task-inputs'
import { convertStudioNativeLinearFlow } from './n8n-studio-flow-conversion'
import { N8nWorkflowLaunchSchema } from './n8n-workflow-launch-types'

async function fixture() {
  const f = await easelApprovedDesignFixture()
  return {
    ...f,
    sourceLaunch: f.launch,
    resume: { sourceWorkflowRunId: f.launch.workflowRunId, resumeAtStage: 'scaffold' as const },
    readTask: async (identity: { nodeId: string }) => ({
      ...f.item,
      id: identity.nodeId === 'ingest' ? 'queue' : `queue-${identity.nodeId}`,
      text: await n8nEaselTaskPrompt(f.launch, f.execution, identity.nodeId, f.client)
    })
  }
}

describe('recovery after an approved Easel design', () => {
  it('recertifies the four original outputs and carries the accepted review to scaffold', async () => {
    const f = await fixture()
    const outputs = await recoverN8nEaselPrefix(f)
    const approvals = await n8nEaselPredecessorApprovals(
      f.launch,
      f.execution,
      'scaffold',
      f.client
    )
    expect(outputs.map((receipt) => receipt.nodeId)).toEqual([
      'ingest',
      'transcribe',
      'scenes',
      'design-table'
    ])
    const converted = convertStudioNativeLinearFlow(
      f.source,
      {
        url: f.launch.bridge.url,
        credential: { kind: 'credential', ...f.launch.bridge.credential },
        engineConnectionId: f.launch.engineConnectionId
      },
      outputs,
      approvals
    )
    const names = converted.draft.nodes.map((node) => node.name)
    expect(names).not.toContain('design-table: Human approval')
    expect(names).toContain('preview: Human approval')
    expect(names).not.toContain('design-table: Submit native task')
    expect(names).toContain('scaffold: Submit native task')
    const launch = N8nWorkflowLaunchSchema.parse({
      ...f.launch,
      easelResume: f.resume,
      reusedOutputs: outputs,
      reusedApprovals: approvals
    })
    const execution = structuredClone(f.execution)
    execution.workflowData.nodes = converted.draft.nodes
    const prompt = await n8nEaselTaskPrompt(launch, execution, 'scaffold', f.client)
    expect(prompt).toContain(f.feedback.approvalRef)
    expect(prompt).not.toContain('signature=private')
    expect(
      N8nWorkflowLaunchSchema.safeParse({ ...launch, reusedApprovals: undefined }).success
    ).toBe(false)
    expect(
      N8nWorkflowLaunchSchema.safeParse({
        ...launch,
        reusedApprovals: [{ ...approvals[0], decision: 'rejected' }]
      }).success
    ).toBe(false)
    expect(
      N8nWorkflowLaunchSchema.safeParse({
        ...launch,
        reusedApprovals: [{ ...approvals[0], receipt: { ...outputs[3], nativeTurnId: 'changed' } }]
      }).success
    ).toBe(false)
  })

  it.each(['rejected', 'wrong-reference', 'wrong-source'])(
    'rejects a %s review before restoring any output',
    async (change) => {
      const f = await fixture()
      if (change === 'rejected') {
        f.feedback.decision = 'rejected'
      }
      if (change === 'wrong-reference') {
        f.feedback.approvalRef = 'another-review'
      }
      if (change === 'wrong-source') {
        f.execution.data!.resultData.runData!['design-table: Human approval']![0]!.source = [
          { previousNode: 'scenes: Read native output', previousNodeOutput: 0, previousNodeRun: 0 }
        ]
      }
      await expect(recoverN8nEaselPrefix(f)).rejects.toThrow()
    }
  )
})
