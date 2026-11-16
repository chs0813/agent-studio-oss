import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { NativeWorkflowInputReceiptSchema } from '../../shared/agent-studio/workflow-input-receipt'
import { nativeFixture } from './workflow-review-intent-native.fixture'
import { dispatcherFixture } from './workflow-review-intent-dispatcher.fixture'
import { workflowPromptHash } from './workflow-prompt-evidence'

async function completed(title?: string) {
  const f = nativeFixture()
  if (title) {
    f.provider.draft.title = title
  }
  f.dispatcher.prepare(f.f.intent)
  const { workflowRunId } = await f.dispatcher.dispatch(f.f.call)
  await vi.waitFor(() => expect(f.authority.get(workflowRunId)?.status).toBe('completed'))
  const run = f.authority.get(workflowRunId)!
  const taskId = run.nodes.find((node) => node.nodeId === 'reviewer')!.taskId!
  const result = z
    .object({ inputReceipt: NativeWorkflowInputReceiptSchema.optional() })
    .passthrough()
    .parse(JSON.parse(f.db.getTask(taskId)!.result!))
  return {
    ...f,
    run,
    taskId,
    result,
    persist: () => {
      f.db.db
        .prepare('UPDATE tasks SET result = ? WHERE id = ?')
        .run(JSON.stringify(result), taskId)
    }
  }
}

describe('main-owned exact review input evidence', () => {
  it('certifies actual submitted bytes without accepting or mutating the review', async () => {
    const f = await completed()
    try {
      const before = f.f.kernel.getWorkflowReviewIntent('intent')
      const evidence = f.dispatcher.readInputEvidence('intent')
      expect(evidence.receipt.promptSha256).toBe(workflowPromptHash(f.provider.sends[1]!.prompt))
      expect(evidence.draftRefId).toBe(f.run.nodes[0]!.valueRefs![0]!.refId)
      expect(evidence.reviewRefId).toBe(f.run.nodes[1]!.valueRefs![0]!.refId)
      expect(evidence.receipt.inputs[0]!.contentSha256).toBe(
        workflowPromptHash(JSON.stringify(f.provider.draft), 'value')
      )
      expect(f.f.kernel.getWorkflowReviewIntent('intent')).toEqual(before)
      expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
      expect(f.provider.sends).toHaveLength(2)
    } finally {
      f.db.close()
    }
  })

  it.each([
    'bindingName',
    'sourceNodeId',
    'sourceTaskId',
    'sourceDispatchId',
    'resultRefId',
    'valueRefId',
    'contentSha256'
  ] as const)(
    'rejects a substituted input %s in an otherwise completed native attempt',
    async (field) => {
      const f = await completed()
      try {
        f.result.inputReceipt!.inputs[0]![field] =
          field === 'contentSha256' ? `sha256:${'a'.repeat(64)}` : 'substituted'
        f.persist()
        expect(() => f.dispatcher.readInputEvidence('intent')).toThrow(
          'workflow_review_input_receipt_mismatch'
        )
        expect(f.provider.sends).toHaveLength(2)
      } finally {
        f.db.close()
      }
    }
  )

  it('rejects a correct draft hash paired with a different complete prompt hash', async () => {
    const f = await completed()
    try {
      f.result.inputReceipt!.promptSha256 = workflowPromptHash('Not the submitted review prompt')
      f.persist()
      expect(() => f.dispatcher.readInputEvidence('intent')).toThrow(
        'workflow_review_input_receipt_mismatch'
      )
    } finally {
      f.db.close()
    }
  })

  it('treats placeholder-looking draft content as literal data, not another template', async () => {
    const f = await completed('Literal {{unexpected}} and $& in the draft')
    try {
      expect(f.dispatcher.readInputEvidence('intent').receipt.promptSha256).toBe(
        workflowPromptHash(f.provider.sends[1]!.prompt)
      )
      expect(f.provider.sends[1]!.prompt).toContain('Literal {{unexpected}} and $& in the draft')
    } finally {
      f.db.close()
    }
  })

  it('keeps legacy completion readable but refuses to infer missing input evidence', async () => {
    const f = await completed()
    try {
      delete f.result.inputReceipt
      f.persist()
      expect(
        f.authority.getNodeExecutionIdentity(f.run.workflowRunId, 'reviewer')?.completion
      ).not.toBeNull()
      expect(() => f.dispatcher.readInputEvidence('intent')).toThrow(
        'workflow_review_input_receipt_missing'
      )
    } finally {
      f.db.close()
    }
  })

  it('certifies a structured reviewer verdict only when it repeats the exact draft', async () => {
    const f = await completed()
    try {
      const verdict = f.dispatcher.readVerdictEvidence('intent')
      expect(verdict.accepted).toBe(true)
      expect(verdict.verdict).toEqual({ decision: 'accept', receivedDraft: f.provider.draft })
      expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
    } finally {
      f.db.close()
    }
  })

  it('rejects a reviewer verdict that changes the consumed draft', async () => {
    const f = await completed()
    try {
      const reviewer = f.run.nodes.find((node) => node.nodeId === 'reviewer')!
      const task = f.db.getTask(reviewer.taskId!)!
      const result = JSON.parse(task.result!)
      result.valueRefs[0].value = { decision: 'accept', receivedDraft: { forged: true } }
      f.db.db
        .prepare('UPDATE tasks SET result = ? WHERE id = ?')
        .run(JSON.stringify(result), task.id)
      expect(() => f.dispatcher.readVerdictEvidence('intent')).toThrow(
        'workflow_review_evidence_node_mismatch'
      )
    } finally {
      f.db.close()
    }
  })

  it('does not certify pending or absent intent/run state', () => {
    const f = nativeFixture()
    try {
      expect(() => f.dispatcher.readInputEvidence('intent')).toThrow(
        'workflow_review_input_run_mismatch'
      )
      f.dispatcher.prepare(f.f.intent)
      expect(() => f.dispatcher.readInputEvidence('intent')).toThrow(
        'workflow_review_input_run_mismatch'
      )
      expect(f.provider.sends).toHaveLength(0)
    } finally {
      f.db.close()
    }
  })

  it('rejects an unresolved reviewer placeholder before reservation or native effects', () => {
    const f = dispatcherFixture((graph) => {
      graph.nodes.find((node) => node.id === 'reviewer')!.config.promptTemplate =
        'Review {{draft}} with {{unexpected}}'
    })
    expect(() => f.dispatcher.prepare(f.intent)).toThrow('room_review_draft_binding_denied')
    expect(f.kernel.getWorkflowReviewIntent('intent')).toBeNull()
    expect(f.startPrepared).not.toHaveBeenCalled()
  })
})
