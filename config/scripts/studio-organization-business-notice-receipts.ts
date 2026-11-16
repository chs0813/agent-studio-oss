import { DatabaseSync } from 'node:sqlite'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { z } from 'zod'

const TimelineSchema = z.object({
  events: z.array(
    z.object({
      id: z.string(),
      actor: z.object({ kind: z.string(), id: z.string() }),
      subjectAgentId: z.string().nullable().optional(),
      body: z.string().nullable().optional(),
      replyToMessageId: z.string().nullable().optional()
    })
  )
})
const DeliverySchema = z.object({ wake_id: z.string().nullable(), status: z.string() })
const WakeSchema = z.object({ state: z.string(), receipt_json: z.string() })
const ReceiptSchema = z.object({
  wakeId: z.string(),
  targetAgentId: z.string(),
  state: z.string(),
  attempt: z.number().int(),
  executionRef: z
    .object({ sessionId: z.string().min(1), turnId: z.string().min(1) })
    .nullable()
    .optional()
})
type NoticeProof = {
  eventId: string
  recipient: string
  wakeId: string
  state: string
  attempt: number
  sessionId: string
  turnId: string
  replyId: string
}

/** Read original receipts while the app is alive: a committed reply is not a terminal turn. */
export async function waitForBusinessNoticeReceipts(input: {
  page: Pick<Page, 'evaluate'>
  roomId: string
  profile: string
  directory: string
  timeoutMs: number
}) {
  const room = new DatabaseSync(join(input.profile, 'room-v2.sqlite'), { readOnly: true })
  const kernel = new DatabaseSync(join(input.profile, 'collaboration-kernel.sqlite'), {
    readOnly: true
  })
  try {
    const deadline = Date.now() + input.timeoutMs
    while (Date.now() < deadline) {
      const originalTimeline = await input.page.evaluate(
        (roomId) => window.api.roomV2.listEvents({ roomId, limit: 200 }),
        input.roomId
      )
      const timeline = TimelineSchema.parse(originalTimeline)
      const notices = timeline.events.filter(
        (event) =>
          event.actor.kind === 'operator' &&
          event.subjectAgentId &&
          (event.body?.startsWith('Configured feedback:') ||
            event.body?.includes('Call workflow_review_deliver with exactly'))
      )
      const proof: NoticeProof[] = []
      for (const event of notices) {
        const rows = room
          .prepare(
            'SELECT wake_id, status FROM room_deliveries WHERE event_id = ? AND agent_id = ?'
          )
          .all(event.id, event.subjectAgentId ?? '')
        if (rows.length > 1) {
          throw new Error(`Notification ${event.id} has duplicate deliveries`)
        }
        if (!rows[0]) {
          continue
        }
        const delivery = DeliverySchema.parse(rows[0])
        if (['unknown', 'failed', 'cancelled'].includes(delivery.status)) {
          throw new Error(`Notification ${event.id} did not complete: ${delivery.status}`)
        }
        if (!delivery.wake_id) {
          continue
        }
        const row = kernel
          .prepare('SELECT state, receipt_json FROM wake_requests WHERE wake_id = ?')
          .get(delivery.wake_id)
        if (!row) {
          continue
        }
        const wake = WakeSchema.parse(row)
        const receipt = ReceiptSchema.parse(JSON.parse(wake.receipt_json))
        if (
          receipt.wakeId !== delivery.wake_id ||
          receipt.targetAgentId !== event.subjectAgentId ||
          receipt.state !== wake.state
        ) {
          throw new Error(`Notification ${event.id} receipt mismatch`)
        }
        if (receipt.attempt !== 1) {
          throw new Error(`Notification ${event.id} was retried`)
        }
        if (['unknown', 'failed', 'cancelled'].includes(receipt.state)) {
          throw new Error(`Notification ${event.id} did not complete: ${receipt.state}`)
        }
        const replies = timeline.events.filter(
          (reply) =>
            reply.actor.kind === 'agent' &&
            reply.actor.id === event.subjectAgentId &&
            reply.replyToMessageId === event.id
        )
        if (replies.length > 1) {
          throw new Error(`Notification ${event.id} has duplicate replies`)
        }
        if (delivery.status !== 'completed' || receipt.state !== 'completed' || !replies[0]) {
          continue
        }
        if (!receipt.executionRef) {
          throw new Error(`Notification ${event.id} missing original turn`)
        }
        proof.push({
          eventId: event.id,
          recipient: receipt.targetAgentId,
          wakeId: receipt.wakeId,
          state: receipt.state,
          attempt: receipt.attempt,
          ...receipt.executionRef,
          replyId: replies[0].id
        })
      }
      const completed = notices.length > 0 && proof.length === notices.length
      const result = {
        status: completed ? 'passed' : 'pending',
        noticeCount: notices.length,
        notices: proof,
        originalDatabasesReadOnly: true
      }
      writeFileSync(
        join(input.directory, 'notice-terminal-receipt.json'),
        JSON.stringify(result, null, 2)
      )
      writeFileSync(
        join(input.directory, 'timeline.json'),
        JSON.stringify(originalTimeline, null, 2)
      )
      if (completed) {
        return result
      }
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
    throw new Error('Original business notification turns did not settle before teardown')
  } finally {
    room.close()
    kernel.close()
  }
}
