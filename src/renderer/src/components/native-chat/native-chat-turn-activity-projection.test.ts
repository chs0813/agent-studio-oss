import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import {
  NATIVE_CHAT_PRELUDE_TURN_KEY,
  projectNativeChatTurnActivity
} from './native-chat-turn-activity-projection'

function slot(
  id: string,
  role: NativeChatMessage['role'],
  blocks: NativeChatMessage['blocks']
): NativeChatTranscriptSlot {
  return {
    message: { id, role, blocks, timestamp: 1, source: 'transcript' },
    turnKey: 'prompt',
    activeTurnIsWorking: false,
    receipt: undefined,
    status: undefined,
    turnDiff: undefined,
    estimatedHeight: 50
  }
}
const text = (id: string, role: NativeChatMessage['role']) =>
  slot(id, role, [{ type: 'text', text: id }])
const prompt = text('prompt', 'user')
const progress = text('progress', 'assistant')
const tool = slot('tool', 'assistant', [{ type: 'tool-call', name: 'Read', input: {} }])
const answer = text('answer', 'assistant')

describe('completed conversation activity', () => {
  it('collapses process prose and tools, retaining every final answer segment', () => {
    const rows = [prompt, progress, tool, answer, text('answer-part-two', 'assistant')]
    const visible = projectNativeChatTurnActivity(rows, new Set())
    expect(visible.map((row) => row.message.id)).toEqual(['prompt', 'answer', 'answer-part-two'])
    expect(visible[0].activityCount).toBe(2)
    // Expanded steps sit in the prompt row's scroll box, not in the main list.
    const expanded = projectNativeChatTurnActivity(rows, new Set(['prompt']))
    expect(expanded.map((row) => row.message.id)).toEqual(['prompt', 'answer', 'answer-part-two'])
    expect(expanded[0].expandedActivity?.map((row) => row.message.id)).toEqual(['progress', 'tool'])
  })
  it('folds the running turn without claiming an unfinished tool-only turn is complete', () => {
    const running = [prompt, progress, tool, answer].map((row) => ({
      ...row,
      activeTurnIsWorking: true
    }))
    expect(projectNativeChatTurnActivity(running, new Set()).map((row) => row.message.id)).toEqual([
      'prompt',
      'answer'
    ])
    expect(
      projectNativeChatTurnActivity([prompt, progress, tool], new Set()).map(
        (row) => row.message.id
      )
    ).toEqual(['prompt'])
  })
  it('keeps warnings and failed tool results visible', () => {
    const failure = slot('failure', 'tool', [
      { type: 'tool-result', output: 'Denied', isError: true }
    ])
    const warning = slot('warning', 'assistant', [
      { type: 'text', text: 'Needs approval', tone: 'warning' }
    ])
    const visible = projectNativeChatTurnActivity(
      [prompt, progress, warning, failure, tool, answer],
      new Set()
    )
    expect(visible.map((row) => row.message.id)).toEqual(['prompt', 'warning', 'failure', 'answer'])
  })
  it('does not classify ordinary consecutive assistant paragraphs as execution details', () => {
    const rows = [prompt, progress, answer]
    expect(projectNativeChatTurnActivity(rows, new Set())).toEqual(rows)
  })
  it('folds a turn loaded without its prompt, as after compaction, keeping its answer', () => {
    const tail = [progress, tool, answer].map((row) => ({ ...row, turnKey: undefined }))
    const visible = projectNativeChatTurnActivity(tail, new Set())
    expect(visible.map((row) => row.message.id)).toEqual(['progress:steps', 'answer'])
    expect(visible[0].stepGroup?.steps.map((row) => row.message.id)).toEqual(['progress', 'tool'])
    const opened = projectNativeChatTurnActivity(tail, new Set(['progress:steps']))
    expect(opened[0].stepGroup?.expanded).toBe(true)
    // Still running, its rows stay as they stream; the fold waits for the turn to end.
    const live = projectNativeChatTurnActivity(tail, new Set(), NATIVE_CHAT_PRELUDE_TURN_KEY)
    expect(live).toEqual(tail)
  })
  it('never hides a lone unanswered row, system messages or another turn', () => {
    const orphan = { ...tool, message: { ...tool.message, id: 'orphan' }, turnKey: undefined }
    const system = text('notice', 'system')
    const second = { ...text('next', 'user'), turnKey: 'next' }
    const visible = projectNativeChatTurnActivity(
      [orphan, prompt, system, tool, answer, second],
      new Set()
    )
    expect(visible.map((row) => row.message.id)).toEqual([
      'orphan',
      'prompt',
      'notice',
      'answer',
      'next'
    ])
  })
})

function activitySlot(
  id: string,
  role: NativeChatMessage['role'],
  text: string,
  phase?: NativeChatMessage['phase']
): NativeChatTranscriptSlot {
  return {
    message: {
      id,
      role,
      blocks: [{ type: 'text', text }],
      timestamp: 1,
      source: 'hook',
      ...(phase ? { phase } : {})
    },
    turnKey: 'turn',
    activeTurnIsWorking: true,
    receipt: undefined,
    status: undefined,
    turnDiff: undefined,
    estimatedHeight: 72
  }
}

it('folds running activity while keeping the actual final answer and user expansion', () => {
  const slots = [
    activitySlot('user', 'user', 'Question'),
    activitySlot('thought', 'reasoning', 'Inspect'),
    activitySlot('progress', 'assistant', 'Running', 'commentary'),
    activitySlot('answer', 'assistant', 'Answer', 'final_answer')
  ]
  expect(projectNativeChatTurnActivity(slots, new Set()).map((row) => row.message.id)).toEqual([
    'user',
    'answer'
  ])
  const steps = (rows: typeof slots) =>
    projectNativeChatTurnActivity(rows, new Set(['turn']))[0]?.expandedActivity ?? []
  expect(steps(slots)).toHaveLength(2)
  slots[2] = activitySlot('progress', 'assistant', 'More progress', 'commentary')
  expect(steps(slots)).toHaveLength(2)
})

it('folds tool-only turns without fabricating an answer and preserves failures', () => {
  const tool = activitySlot('tool', 'tool', '')
  tool.message.blocks = [{ type: 'tool-call', name: 'Read', input: {}, state: 'running' }]
  const slots = [activitySlot('user', 'user', 'Question'), tool]
  expect(projectNativeChatTurnActivity(slots, new Set()).map((row) => row.message.id)).toEqual([
    'user'
  ])
  tool.message.blocks = [{ type: 'tool-result', output: 'Denied', isError: true }]
  expect(projectNativeChatTurnActivity(slots, new Set()).map((row) => row.message.id)).toEqual([
    'user',
    'tool'
  ])
})

it('splits embedded Claude thinking and tools identically for live and durable blocks', () => {
  const answer = activitySlot('answer', 'assistant', 'Answer')
  answer.message.blocks.unshift(
    { type: 'text', text: 'Thinking', presentation: 'reasoning' },
    { type: 'tool-call', name: 'Read', input: {} }
  )
  const slots = [activitySlot('user', 'user', 'Question'), answer]
  const projected = projectNativeChatTurnActivity(slots, new Set())
  expect(projected.at(-1)?.message.blocks).toEqual([{ type: 'text', text: 'Answer' }])
  const expanded = projectNativeChatTurnActivity(slots, new Set(['turn']))
  expect(expanded.map((row) => row.message.id)).toEqual(['user', 'answer'])
  expect(expanded[0]?.expandedActivity?.map((row) => row.message.id)).toEqual([
    'answer:reasoning',
    'answer:tools'
  ])
})

it('keeps the answer when Claude records its thinking under the same message id', () => {
  const thinking = activitySlot('reply', 'assistant', 'Inspect the folder')
  thinking.message.blocks = [
    { type: 'text', text: 'Inspect the folder', presentation: 'reasoning' }
  ]
  const answer = activitySlot('reply', 'assistant', 'One file, one folder')
  const slots = [activitySlot('user', 'user', 'Count files'), thinking, answer]
  const collapsed = projectNativeChatTurnActivity(slots, new Set())
  expect(collapsed.map((row) => row.message.blocks[0])).toEqual([
    { type: 'text', text: 'Count files' },
    { type: 'text', text: 'One file, one folder' }
  ])
  const expanded = projectNativeChatTurnActivity(slots, new Set(['turn']))
  expect(expanded.at(-1)?.message.blocks).toEqual([{ type: 'text', text: 'One file, one folder' }])
  expect(expanded[0]?.expandedActivity).toHaveLength(1)
})

describe('running turn laid out like Codex', () => {
  it('keeps what the agent says and folds each run of steps into one row', () => {
    const bash = slot('bash', 'tool', [{ type: 'tool-call', name: 'Bash', input: {} }])
    const thinking = text('thinking', 'reasoning')
    const later = text('later', 'assistant')
    const rows = [prompt, thinking, tool, bash, progress, later]
    const visible = projectNativeChatTurnActivity(rows, new Set(), 'prompt')
    expect(visible.map((row) => row.message.id)).toEqual([
      'prompt',
      'thinking:steps',
      'progress',
      'later'
    ])
    expect(visible[0].activityCount).toBeUndefined()
    expect(visible[1].stepGroup?.steps.map((row) => row.message.id)).toEqual([
      'thinking',
      'tool',
      'bash'
    ])
    expect(visible[1].stepGroup?.expanded).toBe(false)
    const opened = projectNativeChatTurnActivity(rows, new Set(['thinking:steps']), 'prompt')
    expect(opened[1].stepGroup?.expanded).toBe(true)
    // Once the turn ends, its steps fold under the prompt again; replies after the last
    // step are its answer.
    const settled = projectNativeChatTurnActivity(rows, new Set())
    expect(settled.map((row) => row.message.id)).toEqual(['prompt', 'progress', 'later'])
    expect(settled[0].activityCount).toBe(3)
  })
})
