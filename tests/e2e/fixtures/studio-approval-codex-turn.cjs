module.exports = function approvalTurn({ thread, turn, text, send, pendingTools, complete }) {
  let tool
  let args
  if (text.includes('STUDIO_WP16_REQUEST') && !thread.wp16Requested) {
    thread.wp16Requested = true
    tool = 'studio_request_approval'
    args = {
      category: 'conversation',
      title: 'STUDIO_WP16_APPROVAL',
      detail: '后台协议验收：请上级处理这一次原申请。'
    }
  } else if (text.includes('【待你审批】') && text.includes('STUDIO_WP16_APPROVAL')) {
    const roomId = text.match(/roomId=([^，\s]+)/)?.[1]
    const attentionId = text.match(/attentionId=([^；\s]+)/)?.[1]
    if (!roomId || !attentionId) {
      throw new Error('studio_approval_fixture_locator_missing')
    }
    tool = 'studio_decide_approval'
    args = { roomId, attentionId, decision: 'approve', note: '原申请已核对，同意。' }
  } else {
    return false
  }
  turn.items[1].text =
    tool === 'studio_request_approval'
      ? 'STUDIO_WP16_REQUEST_SUBMITTED'
      : 'STUDIO_WP16_SUPERIOR_DECIDED'
  const callId = `approval-${turn.id}`
  pendingTools.set(callId, complete)
  setTimeout(
    () =>
      send({
        id: callId,
        method: 'item/tool/call',
        params: {
          threadId: thread.id,
          turnId: turn.id,
          callId,
          namespace: null,
          tool,
          arguments: args
        }
      }),
    25
  )
  return true
}
