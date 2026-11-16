import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterEach, expect, it, vi } from 'vitest'
import { waitForBusinessDelivery } from './studio-organization-business-observation'

afterEach(() => vi.useRealTimers())

const report = {
  id: 'report',
  actor: { kind: 'operator', id: 'studio:local-user' },
  subjectAgentId: 'supervisor',
  body: 'Configured feedback: execution_reported\nWorkflow run: original-run; round: 0\n'
}
const reply = {
  actor: { kind: 'agent', id: 'supervisor' },
  replyToMessageId: report.id
}
const request = {
  id: 'delivery-request',
  actor: { kind: 'operator', id: 'studio:local-user' },
  subjectAgentId: 'supervisor',
  body: 'Call workflow_review_deliver with exactly'
}

it.each([
  ['proactive report-turn delivery', 'delivered', [report, reply], true],
  [
    'separate delivery turn',
    'delivered',
    [report, reply, request, { ...reply, replyToMessageId: request.id }],
    true
  ],
  ['unfinished task', 'reviewing', [report, reply], false],
  ['uncorrelated report', 'delivered', [report, { ...reply, replyToMessageId: 'other' }], false],
  ['unfinished requested delivery turn', 'delivered', [report, reply, request], false]
] as const)(
  'observes %s without imposing a redundant notification',
  async (_name, status, events, accepted) => {
    vi.useFakeTimers()
    const directory = mkdtempSync(join(tmpdir(), 'studio-business-observation-'))
    try {
      const tasks = [{ workflowRunId: 'original-run', round: 0, contractStatus: status }]
      const timeline = { events }
      const page = { evaluate: vi.fn<Page['evaluate']>() }
      page.evaluate.mockResolvedValueOnce(tasks).mockResolvedValueOnce(timeline)
      const result = waitForBusinessDelivery({
        page,
        roomId: 'original-room',
        supervisorId: 'supervisor',
        directory,
        timeoutMs: 100
      })
      if (accepted) {
        expect(await result).toEqual({ tasks, timeline })
      } else {
        const rejected = expect(result).rejects.toThrow(
          'Business delivery or correlated supervisor reply timed out'
        )
        await vi.advanceTimersByTimeAsync(3000)
        await rejected
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
)
