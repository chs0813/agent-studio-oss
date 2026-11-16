/** Explicit, bounded real-provider probe. Never run as part of the ordinary test suite. */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, join } from 'node:path'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { hermesReceiptDatabasePath } from '../../src/main/native-session/hermes-durable-receipt'
import Database from '../../src/main/sqlite/sync-database'
import type { RoomV2CreationContext } from '../../src/shared/room-v2-conversation-types'
import {
  openNativeCanaryRuntime,
  type NativeCanaryRuntime,
  type NativeCanaryProvider
} from './room-v2-native-canary-runtime'

const { values } = parseArgs({
  options: {
    execute: { type: 'boolean', default: false },
    provider: { type: 'string' },
    directory: { type: 'string' },
    profile: { type: 'string' },
    model: { type: 'string' },
    'tool-probe': { type: 'boolean', default: false },
    'room-tool-probe': { type: 'boolean', default: false },
    'single-turn': { type: 'boolean', default: false }
  }
})
if (
  !values.execute ||
  !values.directory ||
  !['codex', 'grok', 'hermes'].includes(values.provider ?? '')
) {
  throw new Error(
    'Require --execute --provider codex|grok|hermes --directory <isolated-canary-directory>'
  )
}
if (values.provider !== 'hermes' && values.profile) {
  throw new Error('Only Hermes accepts an explicit profile')
}
if (values['tool-probe'] && values.provider !== 'hermes') {
  throw new Error('Tool receipt probe is currently Hermes-only')
}
if (values['room-tool-probe'] && !['codex', 'grok'].includes(values.provider ?? '')) {
  throw new Error('Room host-tool probe requires Codex or Grok')
}
if (values['single-turn'] && (values['tool-probe'] || values['room-tool-probe'])) {
  throw new Error('Single-turn acceptance does not run tool probes')
}
const provider = values.provider as NativeCanaryProvider
const directory = resolve(values.directory)
mkdirSync(directory, { recursive: true })
const runId = `${provider}-${Date.now()}`
const context: RoomV2CreationContext = {
  provider,
  cwd: directory,
  agentInstanceId: values.profile ?? null,
  model: values.model ?? null
}

const openRuntime = () => openNativeCanaryRuntime({ provider, directory, agentId: runId, context })
type Runtime = NativeCanaryRuntime

function seed(runtime: Runtime, roomId: string, witnessAgentId?: string) {
  const now = new Date().toISOString()
  runtime.repository.createRoom({
    schemaVersion: 2,
    id: roomId,
    idempotencyKey: roomId,
    kind: 'group',
    title: 'Isolated native canary',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'studio:canary' },
    createdAt: now,
    updatedAt: now
  })
  runtime.repository.putMember({
    schemaVersion: 2,
    roomId,
    agentId: runId,
    role: 'member',
    status: 'active',
    joinedAt: now
  })
  if (witnessAgentId) {
    runtime.repository.putMember({
      schemaVersion: 2,
      roomId,
      agentId: witnessAgentId,
      role: 'member',
      status: 'active',
      joinedAt: now
    })
  }
}

async function turn(
  runtime: Runtime,
  roomId: string,
  token: string,
  toolProbe: 'none' | 'provider' | 'room' = 'none',
  witnessAgentId?: string
) {
  const id = `message-${token}`
  const event = runtime.repository.appendEvent({
    schemaVersion: 2,
    roomId,
    id,
    idempotencyKey: id,
    type: 'message',
    actor: { kind: 'operator', id: 'studio:canary' },
    subjectAgentId: runId,
    body:
      toolProbe === 'provider'
        ? `请仅调用一次终端工具执行只读命令 pwd，不读取文件、不修改任何文件或配置。工具完成后，最终仅回复 ${token}。`
        : toolProbe === 'room'
          ? provider === 'grok'
            ? `必须调用可用工具列表中完整名称以 __room_get_context 结尾的 MCP 工具一次，不要调用其他工具，也不要先发文字。工具结果的 members 中有且仅有一个 agentId 以 witness- 开头；工具完成后最终仅回复这个完整 agentId，不要加其他文字。`
            : `必须调用 room_get_context 一次，不要调用其他工具，也不要先发文字。工具结果的 members 中有且仅有一个 agentId 以 witness- 开头；工具完成后最终仅回复这个完整 agentId，不要加其他文字。`
          : `仅回复 ${token}，不要调用工具。`,
    correlationId: id,
    createdAt: new Date().toISOString()
  }).event
  await runtime.delivery.deliver(event)
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    const delivery = runtime.repository.listDeliveries(event.id)[0]
    if (delivery?.status === 'completed') {
      const replies = runtime.repository
        .listEvents(roomId)
        .events.filter((entry) => entry.causationId === id && entry.actor.kind === 'agent')
      const expectedReply = toolProbe === 'room' ? witnessAgentId : token
      const replyBody = replies[0]?.body?.trim() ?? ''
      const roomToolCount = runtime.roomToolCalls.filter(
        (tool) => tool === 'room_get_context'
      ).length
      const replyMatched =
        toolProbe === 'room'
          ? Boolean(
              expectedReply &&
              replyBody.endsWith(expectedReply) &&
              replyBody.split(expectedReply).length === 2 &&
              roomToolCount === 1
            )
          : replyBody === expectedReply
      if (!expectedReply || replies.length !== 1 || !replyMatched) {
        if (toolProbe === 'room' && !runtime.roomToolCalls.includes('room_get_context')) {
          throw new Error('canary_room_tool_not_called')
        }
        throw new Error('canary_reply_mismatch')
      }
      console.log(
        JSON.stringify({
          phase: 'reply',
          provider,
          roomId,
          wakeId: delivery.wakeId,
          status: delivery.status,
          replyMatched: true,
          exactReplyMatched: toolProbe !== 'room',
          roomToolResultObserved: toolProbe === 'room'
        })
      )
      return runtime.repository.getConversationBinding(roomId, runId)!.sessionRef
    }
    if (delivery && ['unknown', 'held', 'failed', 'cancelled'].includes(delivery.status)) {
      throw new Error(delivery.reason ?? delivery.status)
    }
    await delay(250)
  }
  throw new Error('canary_reply_timeout')
}

function confirmToolReceipt(sessionId: string): void {
  const databasePath = hermesReceiptDatabasePath(
    process.env.HERMES_HOME ?? join(homedir(), '.hermes'),
    values.profile ?? null
  )
  const db = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 100 })
  try {
    // This is a newly created canary-only session, checked before its second turn.
    const result = db
      .prepare(
        "SELECT count(*) AS count FROM messages WHERE session_id=? AND active=1 AND role='tool'"
      )
      .get(sessionId)
    if (Number(result?.count) < 1) {
      throw new Error('canary_tool_receipt_missing')
    }
    console.log(JSON.stringify({ phase: 'tool-receipt', provider, toolResultObserved: true }))
  } finally {
    db.close()
  }
}

let runtime = openRuntime()
const watchdog = setTimeout(() => {
  console.error(JSON.stringify({ provider, status: 'timeout' }))
  void runtime.close().finally(() => process.exit(1))
}, 240_000)
try {
  const roomA = `room-a-${runId}`
  const roomB = `room-b-${runId}`
  const witnessAgentId = `witness-${Date.now()}`
  seed(runtime, roomA, values['room-tool-probe'] ? witnessAgentId : undefined)
  seed(runtime, roomB)
  const first = await turn(
    runtime,
    roomA,
    `ROOMFIRST${Date.now()}`,
    values['room-tool-probe'] ? 'room' : values['tool-probe'] ? 'provider' : 'none',
    witnessAgentId
  )
  if (values['tool-probe']) {
    confirmToolReceipt(first)
  }
  if (values['single-turn']) {
    console.log(
      JSON.stringify({
        provider,
        status: 'ok',
        realReplies: 1,
        exactReplyMatched: true,
        sameDurableSession: false,
        adapterAndStoreReopen: false,
        appRestartTested: false
      })
    )
  } else {
    const other = await turn(runtime, roomB, `ROOMOTHER${Date.now()}`)
    if (first === other) {
      throw new Error('canary_cross_room_identity_collision')
    }
    await runtime.close()
    runtime = openRuntime()
    const resumed = await turn(runtime, roomA, `ROOMRESUMED${Date.now()}`)
    if (first !== resumed) {
      throw new Error('canary_changed_durable_identity')
    }
    console.log(
      JSON.stringify({
        provider,
        status: 'ok',
        isolatedRoomBindings: 2,
        realReplies: 3,
        adapterAndStoreReopen: true,
        sameDurableSession: true,
        toolReceiptVerified: values['tool-probe'],
        roomToolCallbackVerified: values['room-tool-probe'],
        appRestartTested: false
      })
    )
  }
} catch (error) {
  // Output only our bounded diagnostic codes, never provider auth errors or transcripts.
  const message = error instanceof Error ? error.message : ''
  console.error(
    JSON.stringify({
      provider,
      status: 'failed',
      code: /^[a-z_]+$/.test(message) ? message : 'canary_unconfirmed',
      acpServerRequests: [...new Set(runtime.acpServerRequests)],
      roomMcpRequests: [...new Set(runtime.roomMcpRequests)],
      roomToolCalls: [...new Set(runtime.roomToolCalls)]
    })
  )
  process.exitCode = 1
} finally {
  clearTimeout(watchdog)
  await runtime.close()
}
