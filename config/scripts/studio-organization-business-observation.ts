import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'

/** A certified task and the supervisor's correlated native reply are separate receipts. */
export async function waitForBusinessDelivery(input: {
  page: Pick<Page, 'evaluate'>
  roomId: string
  supervisorId: string
  directory: string
  timeoutMs: number
}) {
  const deadline = Date.now() + input.timeoutMs
  while (Date.now() < deadline) {
    const tasks = await input.page.evaluate(() => {
      const tasks = window.api.n8nEngine.reviewTasks
      if (!tasks) {
        throw new Error('Review task API unavailable')
      }
      return tasks.list()
    })
    const timeline = await input.page.evaluate(
      (roomId) => window.api.roomV2.listEvents({ roomId, limit: 200 }),
      input.roomId
    )
    writeFileSync(join(input.directory, 'tasks.json'), JSON.stringify(tasks, null, 2))
    writeFileSync(join(input.directory, 'timeline.json'), JSON.stringify(timeline, null, 2))
    if (tasks.length > 1) {
      throw new Error('Business acceptance created duplicate tasks')
    }
    const report = timeline.events.find(
      (event) =>
        event.body?.startsWith('Configured feedback: execution_reported') &&
        event.subjectAgentId === input.supervisorId &&
        event.body.includes(`Workflow run: ${tasks[0]?.workflowRunId}; round: ${tasks[0]?.round}\n`)
    )
    const acknowledged =
      report &&
      timeline.events.some(
        (event) =>
          event.actor.kind === 'agent' &&
          event.actor.id === input.supervisorId &&
          event.replyToMessageId === report.id
      )
    const deliveryRequest = timeline.events.find(
      (event) =>
        event.subjectAgentId === input.supervisorId &&
        event.body?.includes('Call workflow_review_deliver with exactly')
    )
    const deliveryReported =
      !deliveryRequest ||
      timeline.events.some(
        (event) =>
          event.actor.kind === 'agent' &&
          event.actor.id === input.supervisorId &&
          event.replyToMessageId === deliveryRequest.id
      )
    // The supervisor may certify delivery during the report turn when review
    // already finished. A second notification/turn is not a delivery requirement.
    if (tasks[0]?.contractStatus === 'delivered' && acknowledged && deliveryReported) {
      return { tasks, timeline }
    }
    if (tasks[0] && ['failed', 'cancelled'].includes(tasks[0].runStatus ?? '')) {
      throw new Error(`Original workflow stopped: ${JSON.stringify(tasks[0])}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
  throw new Error('Business delivery or correlated supervisor reply timed out')
}
