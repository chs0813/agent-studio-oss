import { describe, expect, it } from 'vitest'
import {
  decodeInboxAnswer,
  encodeInboxAnswer,
  inboxChoiceIndex
} from './native-session-inbox-answer'

const options = [{ id: 'answer:0' }, { id: 'answer:1' }, { id: 'skip' }]

describe('inbox answers', () => {
  it('round-trips picks and trimmed text', () => {
    const id = encodeInboxAnswer({ choices: [0, 1], text: '  mine ' })
    expect(decodeInboxAnswer(id, { multiSelect: true, freeText: true }, options)).toEqual({
      choices: [0, 1],
      text: 'mine'
    })
  })

  it('accepts only what the question allows', () => {
    const many = encodeInboxAnswer({ choices: [0, 1] })
    expect(decodeInboxAnswer(many, { freeText: true }, options)).toBeNull()
    const typed = encodeInboxAnswer({ choices: [], text: 'x' })
    expect(decodeInboxAnswer(typed, { multiSelect: true }, options)).toBeNull()
    expect(
      decodeInboxAnswer(encodeInboxAnswer({ choices: [5] }), { multiSelect: true }, options)
    ).toBeNull()
    expect(
      decodeInboxAnswer(encodeInboxAnswer({ choices: [] }), { freeText: true }, options)
    ).toBeNull()
    expect(decodeInboxAnswer('answer-json:{', { freeText: true }, options)).toBeNull()
    expect(decodeInboxAnswer('answer:0', { freeText: true }, options)).toBeNull()
  })

  it('reads plain choice ids', () => {
    expect(inboxChoiceIndex('answer:1')).toBe(1)
    expect(inboxChoiceIndex('skip')).toBeNull()
  })
})
