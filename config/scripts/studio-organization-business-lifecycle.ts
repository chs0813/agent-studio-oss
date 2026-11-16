import { DatabaseSync } from 'node:sqlite'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { _electron, type ElectronApplication, type Page } from 'playwright'

export function launchBackgroundBusinessApp(profile: string) {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== 'ELECTRON_RUN_AS_NODE') {
      env[name] = value
    }
  }
  Object.assign(env, {
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_HEADLESS: '1',
    ORCA_USER_DATA_PATH: profile,
    ORCA_DEV_USER_DATA_PATH: profile
  })
  return _electron.launch({
    args: [process.cwd(), `--user-data-dir=${profile}`],
    env,
    timeout: 60000
  })
}

const CountsSchema = z.object({ tasks: z.number(), delivered: z.number(), active: z.number() })

/** Acceptance reads only; product owners alone advance the durable task and Room state. */
export async function acceptWindowlessBusinessDelivery(input: {
  app: ElectronApplication
  page: Page
  profile: string
  directory: string
  roomId: string
  timeoutMs: number
}) {
  await input.page.screenshot({ path: join(input.directory, 'before-window-close.png') })
  const closedAt = new Date().toISOString()
  await input.app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.close()
    }
  })
  // The product asks the renderer to checkpoint and confirm before closing asynchronously.
  let windowCount = 1
  const closeDeadline = Date.now() + 15000
  while (windowCount && Date.now() < closeDeadline) {
    windowCount = await input.app.evaluate(
      ({ BrowserWindow }) => BrowserWindow.getAllWindows().length
    )
    if (windowCount) {
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
  if (windowCount !== 0) {
    throw new Error('Acceptance window did not close')
  }
  const kernel = new DatabaseSync(join(input.profile, 'collaboration-kernel.sqlite'), {
    readOnly: true
  })
  const room = new DatabaseSync(join(input.profile, 'room-v2.sqlite'), { readOnly: true })
  try {
    const deadline = Date.now() + input.timeoutMs
    while (Date.now() < deadline) {
      const tasks = kernel
        .prepare(
          "SELECT status FROM workflow_review_contracts WHERE json_extract(contract_json, '$.roomId') = ?"
        )
        .all(input.roomId)
      const active = room
        .prepare(
          "SELECT delivery_id FROM room_deliveries WHERE room_id = ? AND status NOT IN ('completed', 'cancelled')"
        )
        .all(input.roomId)
      const counts = CountsSchema.parse({
        tasks: tasks.length,
        delivered: tasks.filter((task) => task.status === 'delivered').length,
        active: active.length
      })
      writeFileSync(
        join(input.directory, 'windowless-receipt.json'),
        JSON.stringify(
          { closedAt, observedAt: new Date().toISOString(), windowCount, ...counts },
          null,
          2
        )
      )
      if (counts.tasks > 1) {
        throw new Error('Windowless acceptance created duplicate tasks')
      }
      if (counts.tasks === 1 && counts.delivered === 1 && counts.active === 0) {
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 3000))
    }
    throw new Error('Windowless task or its Room turns did not settle')
  } finally {
    room.close()
    kernel.close()
  }
}

export async function acceptOriginalRoomAfterRestart(input: {
  page: Page
  roomId: string
  supervisorId: string
  directory: string
}) {
  const marker = 'STUDIO_ORIGINAL_ROOM_AFTER_RESTART'
  const event = await input.page.evaluate((request) => window.api.roomV2.appendMessage(request), {
    roomId: input.roomId,
    targetAgentId: input.supervisorId,
    idempotencyKey: 'organization-business-restart-query',
    body: `Use room_get_context and studio_get_organization to read this existing Room and organization. Do not create, dispatch or retry any task. End this turn with precisely ${marker}.`
  })
  await input.page.evaluate((event) => window.api.roomV2.deliverMessage(event), event)
  const deadline = Date.now() + 240000
  while (Date.now() < deadline) {
    const timeline = await input.page.evaluate(
      (roomId) => window.api.roomV2.listEvents({ roomId, limit: 200 }),
      input.roomId
    )
    const reply = timeline.events.find(
      (candidate) =>
        candidate.actor.kind === 'agent' &&
        candidate.actor.id === input.supervisorId &&
        candidate.replyToMessageId === event.id &&
        candidate.body?.trim() === marker
    )
    if (reply) {
      writeFileSync(
        join(input.directory, 'restart-room-receipt.json'),
        JSON.stringify(
          {
            requestId: event.id,
            replyId: reply.id,
            roomId: input.roomId,
            actorId: input.supervisorId
          },
          null,
          2
        )
      )
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
  throw new Error('Original Room did not complete its next native turn after restart')
}
