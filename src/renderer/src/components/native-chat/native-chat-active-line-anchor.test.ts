import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import { nativeChatActiveLineAnchor } from './native-chat-active-line-anchor'

function slot(
  id: string,
  role: NativeChatMessage['role'],
  presentation?: 'compaction'
): NativeChatTranscriptSlot {
  const message: NativeChatMessage = {
    id,
    role,
    timestamp: 0,
    source: 'transcript',
    blocks: [{ type: 'text', text: id, ...(presentation ? { presentation } : {}) }]
  }
  return {
    message,
    turnKey: 'turn',
    activeTurnIsWorking: true,
    receipt: undefined,
    status: undefined,
    turnDiff: undefined,
    estimatedHeight: 0
  }
}

it('anchors the running line under the prompt without a compaction', () => {
  expect(nativeChatActiveLineAnchor([slot('p', 'user'), slot('a', 'assistant')], 'turn')).toBe('p')
})

it('moves the running line under the last compaction notice of the running turn', () => {
  expect(
    nativeChatActiveLineAnchor(
      [slot('p', 'user'), slot('c', 'system', 'compaction'), slot('a', 'assistant')],
      'turn'
    )
  ).toBe('c')
})
