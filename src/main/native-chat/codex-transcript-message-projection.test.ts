import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { projectCodexTranscriptMessages } from './codex-transcript-message-projection'

const filePath = '/tmp/codex/sessions/rollout.jsonl'

function message(
  id: string,
  role: 'user' | 'assistant',
  text: string,
  timestamp: number | null,
  source: NativeChatMessage['source'] = 'transcript'
): NativeChatMessage {
  return { id, role, blocks: [{ type: 'text', text }], timestamp, source }
}

const bootstrapEnvelope = `<recommended_plugins>
Dropbox
</recommended_plugins>
# AGENTS.md instructions for /tmp/project
<INSTRUCTIONS>
Project instructions
</INSTRUCTIONS>
<environment_context>
  <cwd>/tmp/project</cwd>
</environment_context>`

describe('projectCodexTranscriptMessages', () => {
  it('hides a user item that is only the environment Codex re-sends, at any position', () => {
    const question = message('question', 'user', 'Prepare a short note.', 100)
    const environment = message(
      'env',
      'user',
      '<environment_context>\n  <cwd>/tmp/project</cwd>\n  <shell>zsh</shell>\n</environment_context>',
      200
    )
    const quoting = message('quote', 'user', 'Why does <environment_context> show up?', 300)
    const appPage = message(
      'page',
      'user',
      '<external_codex_apps_open_page>{"page_id":null}</external_codex_apps_open_page>',
      250
    )

    expect(
      projectCodexTranscriptMessages([question, environment, appPage, quoting], filePath)
    ).toEqual([question, quoting])
  })

  it('recognizes the CLI bootstrap without a recommended-plugins prefix', () => {
    const envelope = message(
      'msg_bootstrap',
      'user',
      bootstrapEnvelope.slice(bootstrapEnvelope.indexOf('# AGENTS.md instructions')),
      100
    )
    const question = message('question', 'user', 'Prepare a short note.', 200)

    expect(projectCodexTranscriptMessages([envelope, question], filePath)).toEqual([question])
  })

  it('uses explicit turn identity for a delayed canonical user echo', () => {
    const response = {
      ...message('msg_01a13e65-6493-7bf2-a225-cd47d73af47a', 'user', 'Short note', 1000),
      turnId: 'turn-1'
    }
    const event = {
      ...message('01a13e65-6493-7bf2-a225-cd5ff71f98d1', 'user', 'Short note', 1017),
      turnId: 'turn-1'
    }

    expect(projectCodexTranscriptMessages([response, event], filePath)).toEqual([event])
    expect(
      projectCodexTranscriptMessages(
        [response, { ...event, timestamp: 1001, turnId: 'turn-2' }],
        filePath
      )
    ).toEqual([response, { ...event, timestamp: 1001, turnId: 'turn-2' }])
  })

  it('recognizes a delayed UUIDv7 echo in a tail without enclosing turn markers', () => {
    const response = message('msg_01a13e65-6493-7bf2-a225-cd47d73af47a', 'user', 'Short note', 1000)
    const event = message('01a13e65-6493-7bf2-a225-cd5ff71f98d1', 'user', 'Short note', 1017)
    const separate = { ...event, id: '01a13e65-6494-7bf2-a225-cd5ff71f98d1' }
    const sameMillisecond = { ...event, id: '01a13e65-6493-7bf2-b225-cd5ff71f98d1' }

    expect(projectCodexTranscriptMessages([response, event], filePath)).toEqual([event])
    expect(projectCodexTranscriptMessages([response, separate], filePath)).toEqual([
      response,
      separate
    ])
    expect(projectCodexTranscriptMessages([response, sameMillisecond], filePath)).toEqual([
      response,
      sameMillisecond
    ])
  })

  it('collapses adjacent legacy cross-source copies without requiring timestamps', () => {
    const prompt = message(`${filePath}:0`, 'user', 'Prompt', null)
    const event = message(`${filePath}:1`, 'user', 'Prompt', null, 'hook')
    const answer = message(`${filePath}:2`, 'assistant', 'Answer', null, 'hook')
    const response = message(`${filePath}:3`, 'assistant', 'Answer', null)
    expect(projectCodexTranscriptMessages([prompt, event, answer, response], filePath)).toEqual([
      event,
      answer
    ])
  })

  it('preserves legacy repeats with the same source, distinct ids, or separated turns', () => {
    const first = message(`${filePath}:0`, 'user', 'Repeat', null, 'hook')
    const sameSource = message(`${filePath}:1`, 'user', 'Repeat', null, 'hook')
    const distinct = message('explicit-id', 'user', 'Repeat', null)
    const answer = message(`${filePath}:2`, 'assistant', 'Answer', null)
    const later = message(`${filePath}:3`, 'user', 'Repeat', null)
    const messages = [first, sameSource, distinct, answer, later]
    expect(projectCodexTranscriptMessages(messages, filePath)).toEqual(messages)
  })

  it('preserves legacy copies outside the dual-record time window', () => {
    const first = message(`${filePath}:0`, 'user', 'Repeat', 100, 'hook')
    const later = message(`${filePath}:1`, 'user', 'Repeat', 200)
    expect(projectCodexTranscriptMessages([first, later], filePath)).toEqual([first, later])
  })

  it('keeps consecutive intentional legacy repeats as separate dual-record pairs', () => {
    const first = message(`${filePath}:0`, 'user', 'Repeat', null)
    const firstEvent = message(`${filePath}:1`, 'user', 'Repeat', null, 'hook')
    const second = message(`${filePath}:2`, 'user', 'Repeat', null)
    const secondEvent = message(`${filePath}:3`, 'user', 'Repeat', null, 'hook')
    expect(
      projectCodexTranscriptMessages([first, firstEvent, second, secondEvent], filePath)
    ).toEqual([firstEvent, secondEvent])
  })

  it('hides only the first complete host bootstrap envelope from a real Codex rollout shape', () => {
    const messages = [
      message('msg_bootstrap', 'user', bootstrapEnvelope, 1_790_074_003_500),
      message(
        'msg_01a0c8b9-b12e-7fd3-bf5f-73521015be9e',
        'user',
        'Create exactly one file named codex-artifact-canary.txt',
        1_790_074_007_854
      ),
      message(
        '01a0c8b9-b12f-70a3-963b-2fa4845171df',
        'user',
        'Create exactly one file named codex-artifact-canary.txt',
        1_790_074_007_855
      ),
      message('msg_answer', 'assistant', 'Done.', 1_790_074_015_050)
    ]

    expect(projectCodexTranscriptMessages(messages, filePath).map((entry) => entry.id)).toEqual([
      '01a0c8b9-b12f-70a3-963b-2fa4845171df',
      'msg_answer'
    ])
  })

  it('preserves ordinary user text that merely mentions bootstrap markers', () => {
    const ordinary = message(
      'msg_user',
      'user',
      'Please explain <environment_context> and AGENTS.md instructions.',
      100
    )

    expect(projectCodexTranscriptMessages([ordinary], filePath)).toEqual([ordinary])
  })

  it('recognizes the app-context host-envelope variant', () => {
    const envelope = message(
      'msg_bootstrap',
      'user',
      bootstrapEnvelope
        .replace('<environment_context>', '<app-context>')
        .replace('</environment_context>', '</app-context>'),
      100
    )

    expect(projectCodexTranscriptMessages([envelope], filePath)).toEqual([])
  })

  it('hides the current Codex CLI bootstrap heading without a path suffix', () => {
    const envelope = message(
      'msg_bootstrap',
      'user',
      bootstrapEnvelope.replace(
        '# AGENTS.md instructions for /tmp/project',
        '# AGENTS.md instructions'
      ),
      100
    )

    expect(projectCodexTranscriptMessages([envelope], filePath)).toEqual([])
  })

  it('hides a bootstrap split across the three native Codex input blocks', () => {
    const envelope: NativeChatMessage = {
      ...message('msg_bootstrap', 'user', '', 100),
      blocks: [
        { type: 'text', text: '<recommended_plugins>\nDropbox\n</recommended_plugins>' },
        { type: 'text', text: '# AGENTS.md instructions\n<INSTRUCTIONS>\nRules\n</INSTRUCTIONS>' },
        {
          type: 'text',
          text: '<environment_context>\n<cwd>/tmp/project</cwd>\n</environment_context>'
        }
      ]
    }

    expect(projectCodexTranscriptMessages([envelope], filePath)).toEqual([])
  })

  it('does not hide a complete envelope after the first user transcript message', () => {
    const first = message('msg_first', 'user', 'Keep me', 100)
    const laterEnvelope = message('msg_later', 'user', bootstrapEnvelope, 200)

    expect(projectCodexTranscriptMessages([first, laterEnvelope], filePath)).toEqual([
      first,
      laterEnvelope
    ])
  })

  it('collapses only the near response-item and completed-item pair', () => {
    const responseItem = message('msg_prompt', 'user', 'Repeatable prompt', 1_000)
    const completedItem = message(
      '01a0c8b9-b12f-70a3-963b-2fa4845171df',
      'user',
      'Repeatable prompt',
      1_001
    )
    const tool: NativeChatMessage = {
      id: 'tool-row',
      role: 'tool',
      blocks: [{ type: 'text', text: 'tool output' }],
      timestamp: 1_001,
      source: 'transcript'
    }

    expect(
      projectCodexTranscriptMessages([responseItem, tool, completedItem], filePath).map(
        (entry) => entry.id
      )
    ).toEqual(['01a0c8b9-b12f-70a3-963b-2fa4845171df', 'tool-row'])
  })

  it('preserves a later intentional repeat with its own dual-schema pair', () => {
    const messages = [
      message('msg_first', 'user', 'Run it', 1_000),
      message('01a0c8b9-b12f-70a3-963b-2fa4845171df', 'user', 'Run it', 1_001),
      message('msg_answer', 'assistant', 'First done', 2_000),
      message('msg_second', 'user', 'Run it', 3_000),
      message('01a0c8ba-b12f-70a3-963b-2fa4845171df', 'user', 'Run it', 3_001),
      message('msg_second_answer', 'assistant', 'Second done', 4_000)
    ]

    expect(projectCodexTranscriptMessages(messages, filePath).map((entry) => entry.id)).toEqual([
      '01a0c8b9-b12f-70a3-963b-2fa4845171df',
      'msg_answer',
      '01a0c8ba-b12f-70a3-963b-2fa4845171df',
      'msg_second_answer'
    ])
  })

  it('preserves same-content records outside the dual-record time window', () => {
    const first = message('msg_first', 'user', 'Same text', 1_000)
    const later = message('01a0c8b9-b12f-70a3-963b-2fa4845171df', 'user', 'Same text', 1_100)

    expect(projectCodexTranscriptMessages([first, later], filePath)).toEqual([first, later])
  })
})
