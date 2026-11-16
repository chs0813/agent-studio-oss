// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach, beforeAll, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { NativeChatMessageList } from './NativeChatMessageList'
import { installNativeChatMessageListTestViewport } from './native-chat-message-list-test-viewport'
import { expect, it } from 'vitest'
import { grokReplayMessages } from './fixtures/grok-r21-replay.fixture'
import { createIncrementalAssembler, reset } from './native-chat-incremental-assembler'
import { prepareNativeChatLiveMessages } from './native-chat-live-message-preparation'
import { createNativeChatMessageListProjection } from './native-chat-message-list-projection'

let restoreViewport = () => {}
beforeAll(() => {
  restoreViewport = installNativeChatMessageListTestViewport()
})
afterAll(() => restoreViewport())
afterEach(cleanup)

it('keeps the completed Grok answer through the same projection used after reopening', () => {
  const assembled = reset(createIncrementalAssembler(), grokReplayMessages)
  const prepared = prepareNativeChatLiveMessages(assembled, 'grok')
  const displayed = createNativeChatMessageListProjection()(prepared)
  expect(
    displayed.some(
      (message) =>
        message.role === 'assistant' &&
        message.blocks.some(
          (block) => block.type === 'text' && block.text === 'The test task is running.'
        )
    )
  ).toBe(true)
  render(
    <NativeChatMessageList
      session={{
        agent: 'grok',
        sessionId: 'fixture-grok-session',
        messages: displayed,
        status: 'ready',
        hasMore: false,
        loadingEarlier: false,
        loadEarlier: vi.fn(),
        readPhase: 'ready'
      }}
      isWorking={false}
      expandSignal={false}
      fontScale={1}
    />
  )
  expect(screen.getByText('The test task is running.')).toBeVisible()
})
