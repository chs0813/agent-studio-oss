import assert from 'node:assert/strict'
import { test } from 'vitest'
import { inspectNativeChatTraceTurn } from './native-chat-trace-turn-receipt.mjs'

const record = (name, attributes) => `${JSON.stringify({ name, attributes })}\n`
const oldCompleted = record('native_chat.event', {
  agent: 'codex',
  session_ref: '111111111111',
  turn_ref: 'aaaaaaaaaaaa',
  lifecycle_state: 'completed'
})
const newWorking =
  record('native_chat.send', {
    agent: 'codex',
    session_ref: '222222222222',
    outcome: 'queued'
  }) +
  record('native_chat.event', {
    agent: 'codex',
    session_ref: '222222222222',
    turn_ref: 'bbbbbbbbbbbb',
    lifecycle_state: 'working'
  }) +
  record('native_chat.send', {
    agent: 'codex',
    session_ref: '222222222222',
    outcome: 'accepted'
  })

test('does not accept an old completed event when the new correlated turn is still working', () => {
  const receipt = inspectNativeChatTraceTurn({
    content: oldCompleted + newWorking,
    boundaryOffset: Buffer.byteLength(oldCompleted),
    agent: 'codex'
  })
  assert.deepEqual(receipt, {
    status: 'pending',
    sessionRef: '222222222222',
    turnRef: 'bbbbbbbbbbbb',
    recordsObserved: 3
  })
})

test('does not treat IPC queue admission as provider dispatch acceptance', () => {
  const queuedAndWorking =
    record('native_chat.send', {
      agent: 'codex',
      session_ref: '222222222222',
      outcome: 'queued'
    }) +
    record('native_chat.event', {
      agent: 'codex',
      session_ref: '222222222222',
      turn_ref: 'bbbbbbbbbbbb',
      lifecycle_state: 'working'
    })
  const receipt = inspectNativeChatTraceTurn({
    content: oldCompleted + queuedAndWorking,
    boundaryOffset: Buffer.byteLength(oldCompleted),
    agent: 'codex'
  })
  assert.deepEqual(receipt, {
    status: 'pending',
    sessionRef: '222222222222',
    recordsObserved: 2
  })
})

test('correlates a late dispatch receipt after the provider lifecycle events', () => {
  const completedBeforeReceipt =
    record('native_chat.send', {
      agent: 'codex',
      session_ref: '222222222222',
      outcome: 'queued'
    }) +
    record('native_chat.event', {
      agent: 'codex',
      session_ref: '222222222222',
      turn_ref: 'bbbbbbbbbbbb',
      lifecycle_state: 'working'
    }) +
    record('native_chat.event', {
      agent: 'codex',
      session_ref: '222222222222',
      turn_ref: 'bbbbbbbbbbbb',
      lifecycle_state: 'completed'
    }) +
    record('native_chat.send', {
      agent: 'codex',
      session_ref: '222222222222',
      outcome: 'accepted'
    })
  const receipt = inspectNativeChatTraceTurn({
    content: oldCompleted + completedBeforeReceipt,
    boundaryOffset: Buffer.byteLength(oldCompleted),
    agent: 'codex'
  })
  assert.deepEqual(receipt, {
    status: 'completed',
    sessionRef: '222222222222',
    turnRef: 'bbbbbbbbbbbb',
    recordsObserved: 4
  })
})

test('accepts only the new completed event with the same session and turn refs', () => {
  const completed = record('native_chat.event', {
    agent: 'codex',
    session_ref: '222222222222',
    turn_ref: 'bbbbbbbbbbbb',
    lifecycle_state: 'completed'
  })
  const receipt = inspectNativeChatTraceTurn({
    content: oldCompleted + newWorking + completed,
    boundaryOffset: Buffer.byteLength(oldCompleted),
    agent: 'codex'
  })
  assert.deepEqual(receipt, {
    status: 'completed',
    sessionRef: '222222222222',
    turnRef: 'bbbbbbbbbbbb',
    recordsObserved: 4
  })
})
