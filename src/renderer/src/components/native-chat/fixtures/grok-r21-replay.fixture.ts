import type { NativeChatMessage } from '../../../../../shared/native-chat-types'

// Actual ACP adapter readHistory output in isolated R21 rehearsal, driven by the sanitized original updates fixture. Random local turn id replaced and timestamps made relative. No original chat_history reconstructed.
export const grokReplayMessages: NativeChatMessage[] = [
  {
    id: 'fixture-live-turn:user',
    role: 'user',
    blocks: [
      {
        type: 'text',
        text: 'Is the test task running?'
      }
    ],
    timestamp: null,
    source: 'hook',
    turnId: 'fixture-live-turn'
  },
  {
    timestamp: 0,
    source: 'hook',
    turnId: 'fixture-live-turn',
    id: 'fixture-live-turn:reasoning:0',
    role: 'reasoning',
    blocks: [
      {
        type: 'text',
        text: '[reasoning removed]'
      }
    ]
  },
  {
    id: 'fixture-live-turn:assistant',
    role: 'assistant',
    blocks: [
      {
        type: 'text',
        text: 'Checking the task.'
      }
    ],
    timestamp: 0,
    source: 'hook',
    turnId: 'fixture-live-turn'
  },
  {
    timestamp: 1,
    source: 'hook',
    turnId: 'fixture-live-turn',
    id: 'fixture-live-turn:tool:fixture-tool-1',
    role: 'tool',
    blocks: [
      {
        type: 'tool-call',
        callId: 'fixture-tool-1',
        name: 'Inspect test task',
        input: {},
        state: 'completed'
      },
      {
        type: 'tool-result',
        callId: 'fixture-tool-1',
        output: '{}',
        isError: false
      }
    ]
  },
  {
    timestamp: 1,
    source: 'hook',
    turnId: 'fixture-live-turn',
    id: 'fixture-live-turn:reasoning:1',
    role: 'reasoning',
    blocks: [
      {
        type: 'text',
        text: '[reasoning removed]'
      }
    ]
  },
  {
    timestamp: 1,
    source: 'hook',
    turnId: 'fixture-live-turn',
    id: 'fixture-live-turn:tool:fixture-tool-2',
    role: 'tool',
    blocks: [
      {
        type: 'tool-call',
        callId: 'fixture-tool-2',
        name: 'Inspect test task',
        input: {},
        state: 'completed'
      },
      {
        type: 'tool-result',
        callId: 'fixture-tool-2',
        output: '{}',
        isError: false
      }
    ]
  },
  {
    timestamp: 1,
    source: 'hook',
    turnId: 'fixture-live-turn',
    id: 'fixture-live-turn:reasoning:2',
    role: 'reasoning',
    blocks: [
      {
        type: 'text',
        text: '[reasoning removed]'
      }
    ]
  },
  {
    id: 'fixture-live-turn:assistant:2',
    role: 'assistant',
    blocks: [
      {
        type: 'text',
        text: 'The test task is running.'
      }
    ],
    timestamp: 1,
    source: 'hook',
    turnId: 'fixture-live-turn'
  }
]
