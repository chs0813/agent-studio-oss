import { describe, expect, it } from 'vitest'
import {
  isClaudeSummaryHelperPrompt,
  parseClaudeSessionContent
} from './session-scanner-primary-parsers'

const file = {
  path: '/tmp/summary-helper.jsonl',
  mtimeMs: 0,
  modifiedAt: '2026-11-18T09:00:00.000Z'
}

function transcript(prompt: string): string {
  return [
    {
      type: 'user',
      sessionId: 'summary-helper',
      timestamp: '2026-11-18T09:00:00.000Z',
      message: { role: 'user', content: prompt }
    },
    {
      type: 'assistant',
      sessionId: 'summary-helper',
      timestamp: '2026-11-18T09:00:05.000Z',
      message: { role: 'assistant', model: 'claude-haiku', content: [{ type: 'text', text: 'ok' }] }
    }
  ]
    .map((line) => JSON.stringify(line))
    .join('\n')
}

describe('Claude summary-helper sessions', () => {
  it('drops one-shot `claude -p` summaries written by compaction hooks', async () => {
    const prompt =
      'Below is a conversation log from a Claude Code coding session.\nCreate a summary to help the next session quickly understand the context.'
    expect(await parseClaudeSessionContent(file, transcript(prompt), 'darwin')).toBeNull()
  })

  it('keeps ordinary sessions, including ones that quote the marker later', async () => {
    const session = await parseClaudeSessionContent(
      file,
      transcript(
        'Why does "Below is a conversation log from a Claude Code coding session." show up?'
      ),
      'darwin'
    )
    expect(session).not.toBeNull()
    expect(isClaudeSummaryHelperPrompt(null)).toBe(false)
  })
})
