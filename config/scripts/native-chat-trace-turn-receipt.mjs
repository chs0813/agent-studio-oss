const parseTraceTail = (content, boundaryOffset) => {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content)
  if (buffer.length < boundaryOffset) {
    throw new Error('native_chat_trace_truncated_after_send_boundary')
  }
  return buffer
    .subarray(boundaryOffset)
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
}

const isRef = (value) => typeof value === 'string' && /^[a-f0-9]{12}$/.test(value)

export const inspectNativeChatTraceTurn = ({ content, boundaryOffset, agent }) => {
  const records = parseTraceTail(content, boundaryOffset)
  const queued = records.filter(
    (record) =>
      record.name === 'native_chat.send' &&
      record.attributes?.agent === agent &&
      record.attributes?.outcome === 'queued' &&
      isRef(record.attributes?.session_ref)
  )
  if (queued.length !== 1) {
    return { status: 'pending', recordsObserved: records.length }
  }
  const sessionRef = queued[0].attributes.session_ref
  const accepted = records.filter(
    (record) =>
      record.name === 'native_chat.send' &&
      record.attributes?.agent === agent &&
      record.attributes?.outcome === 'accepted' &&
      record.attributes?.session_ref === sessionRef
  )
  if (accepted.length !== 1) {
    return { status: 'pending', sessionRef, recordsObserved: records.length }
  }
  const workingIndex = records.findIndex(
    (record) =>
      record.name === 'native_chat.event' &&
      record.attributes?.agent === agent &&
      record.attributes?.session_ref === sessionRef &&
      record.attributes?.lifecycle_state === 'working' &&
      isRef(record.attributes?.turn_ref)
  )
  if (workingIndex === -1) {
    return { status: 'pending', sessionRef, recordsObserved: records.length }
  }
  const turnRef = records[workingIndex].attributes.turn_ref
  const terminal = records
    .slice(workingIndex + 1)
    .find(
      (record) =>
        record.name === 'native_chat.event' &&
        record.attributes?.agent === agent &&
        record.attributes?.session_ref === sessionRef &&
        record.attributes?.turn_ref === turnRef &&
        ['completed', 'interrupted'].includes(record.attributes?.lifecycle_state)
    )
  return {
    status: terminal?.attributes?.lifecycle_state ?? 'pending',
    sessionRef,
    turnRef,
    recordsObserved: records.length
  }
}
