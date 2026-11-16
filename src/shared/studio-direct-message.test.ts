import { expect, it } from 'vitest'
import {
  studioDirectMessageVisibleText,
  STUDIO_DM_REQUEST_INSTRUCTION,
  STUDIO_DM_REPLY_INSTRUCTION
} from './studio-direct-message'

it('hides only a trusted direct-message envelope, preserving user text and incomplete envelopes', () => {
  const origin = {
    kind: 'agent_direct',
    fromAgentId: 'a',
    fromName: 'A',
    dmId: 'dm-1',
    direction: 'request'
  } as const
  const text = `【私信｜来自 A（codex）｜dm-1】\nhello\nworld\n${STUDIO_DM_REQUEST_INSTRUCTION}`
  expect(studioDirectMessageVisibleText(text, origin)).toBe('hello\nworld')
  expect(studioDirectMessageVisibleText(text)).toBe(text)
  expect(studioDirectMessageVisibleText(text, { ...origin, dmId: 'dm-other' })).toBe(text)
  expect(
    studioDirectMessageVisibleText(
      `【私信回复｜来自 A｜回复 dm-1】\nanswer\n${STUDIO_DM_REPLY_INSTRUCTION}`,
      { ...origin, direction: 'reply' }
    )
  ).toBe('answer')
  // Messages written before the instruction changed still show only their body.
  expect(
    studioDirectMessageVisibleText(
      '【私信｜来自 A（codex）｜dm-1】\nold\n（直接回答即可，本轮的最终回答会自动送回给对方；不需要回复时回答"(无需回复)"。）',
      origin
    )
  ).toBe('old')
})
