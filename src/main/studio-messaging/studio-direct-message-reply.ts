import {
  STUDIO_DM_REPLY_INSTRUCTION,
  STUDIO_DM_REPLY_TIMEOUT,
  STUDIO_DM_TIMEOUT_NOTICE_SKIPPED
} from '../../shared/studio-direct-message'
import type { StudioDirectMessage } from '../../shared/studio-direct-message'
import type { StudioDirectMessageHost } from './studio-direct-message-host'
import { directMessageNoticeText } from './studio-direct-message-delivery'

type ReplyOwner = {
  host: Pick<StudioDirectMessageHost, 'send' | 'attempt' | 'final'>
  update: (row: StudioDirectMessage, patch: Partial<StudioDirectMessage>) => StudioDirectMessage
  isClosed: () => boolean
}

/** Closing the ledger does not abort a recipient's running work or replay the request. */
export async function expireDirectMessage(
  row: StudioDirectMessage,
  now: number,
  deps: Omit<ReplyOwner, 'host'> & {
    host: ReplyOwner['host'] & Pick<StudioDirectMessageHost, 'release' | 'privateBinding'>
  }
): Promise<boolean> {
  const timedOut = row.status === 'no_reply' && row.errorCode === STUDIO_DM_REPLY_TIMEOUT
  const request = deps.host.attempt(row.toAgentId, `studio-dm:${row.dmId}:request`)
  if (
    !timedOut &&
    (row.status === 'replied' ||
      row.status === 'no_reply' ||
      row.responseText !== null ||
      now - Date.parse(row.createdAt) < 24 * 3_600_000 ||
      (request?.status === 'completed' && row.errorCode !== 'studio_dm_final_unverifiable'))
  ) {
    return false
  }
  if (!timedOut) {
    row = deps.update(row, {
      status: 'no_reply',
      errorCode: STUDIO_DM_REPLY_TIMEOUT,
      noticeItemId: null
    })
  }
  if (request?.status === 'queued') {
    deps.host.release(request)
  }
  // The timeout is recorded on the ledger the sender and the user can read; it no longer starts a
  // sender turn of its own. Follow-up work belongs to tickets and their deadlines.
  if (!row.noticeItemId) {
    deps.update(row, { noticeItemId: STUDIO_DM_TIMEOUT_NOTICE_SKIPPED })
  }
  return true
}

export async function forwardDirectMessageReply(
  row: StudioDirectMessage,
  item: Parameters<StudioDirectMessageHost['final']>[0],
  deps: ReplyOwner
): Promise<void> {
  const { host } = deps
  if (row.responseText === null) {
    try {
      row = deps.update(row, { responseText: await host.final(item) })
    } catch {
      row = deps.update(row, { status: 'unknown', errorCode: 'studio_dm_final_unverifiable' })
      await sendDirectMessageNotice(row, deps)
      return
    }
  }
  if (row.responseText?.trim() === '(无需回复)') {
    deps.update(row, { status: 'no_reply', errorCode: null })
    return
  }
  if (!row.fromBinding || row.responseText === null || deps.isClosed()) {
    return
  }
  const reply =
    host.attempt(row.fromAgentId, `studio-dm:${row.dmId}:reply`) ??
    (await host.send(
      row.fromBinding,
      `【私信回复｜来自 ${row.toName}｜回复 ${row.dmId}】\n${row.responseText}\n${STUDIO_DM_REPLY_INSTRUCTION}`,
      `studio-dm:${row.dmId}:reply`,
      {
        kind: 'agent_direct',
        fromAgentId: row.toAgentId,
        fromName: row.toName,
        dmId: row.dmId,
        direction: 'reply'
      }
    ))
  const failed = ['failed', 'unknown', 'interrupted', 'cancelled'].includes(reply.status)
  deps.update(row, {
    replyItemId: reply.id,
    status:
      reply.status === 'completed'
        ? 'replied'
        : failed
          ? reply.status === 'unknown'
            ? 'unknown'
            : 'failed'
          : 'delivered',
    errorCode: failed ? (reply.errorCode ?? `studio_dm_reply_${reply.status}`) : null
  })
}

export async function sendDirectMessageNotice(
  row: StudioDirectMessage,
  deps: ReplyOwner
): Promise<void> {
  if (!row.fromBinding || row.noticeItemId || deps.isClosed()) {
    return
  }
  const item = await sendNotice(row, deps)
  deps.update(row, { noticeItemId: item.id })
}

function sendNotice(row: StudioDirectMessage, deps: ReplyOwner) {
  if (!row.fromBinding) {
    throw new Error('studio_dm_binding_unavailable')
  }
  return deps.host.send(
    row.fromBinding,
    `【私信状态｜你发给 ${row.toName} 的私信｜${row.dmId}】\n${
      row.errorCode === STUDIO_DM_REPLY_TIMEOUT
        ? '私信 24 小时未回复，已关闭。如需继续处理，请创建工单；不要重发原私信。'
        : directMessageNoticeText(row)
    }`,
    row.errorCode === STUDIO_DM_REPLY_TIMEOUT
      ? `studio-dm:${row.dmId}:timeout`
      : `studio-dm:${row.dmId}:notice:${row.errorCode ?? 'unknown'}`,
    {
      kind: 'agent_direct',
      fromAgentId: row.toAgentId,
      fromName: row.toName,
      dmId: row.dmId,
      direction: 'notice'
    }
  )
}
