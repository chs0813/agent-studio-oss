import { describe, expect, it } from 'vitest'
import { parseClaudeContextCommand } from './claude-context-command'

const AT = '2026-09-24T10:00:00.000Z'

describe('Claude native /context reading', () => {
  it('keeps the CLI estimate and its autocompact reserve distinct from billing usage', () => {
    expect(
      parseClaudeContextCommand(
        '## Context Usage\n\n**Model:** claude-sonnet-4-6  \n**Tokens:** 32.3k / 200k (16%)\n\n' +
          '| Category | Tokens | Percentage |\n| Autocompact buffer | 33k | 16.5% |',
        AT
      )
    ).toEqual({
      measurement: 'current_context',
      usedTokens: 32_300,
      contextWindowTokens: 200_000,
      inputTokens: null,
      outputTokens: null,
      cachedInputTokens: null,
      providerExact: false,
      source: 'claude_context_command',
      reportedPercentage: 16,
      autoCompactBufferTokens: 33_000,
      updatedAt: AT
    })
  })

  it('fails closed on unrelated text, invalid counts, and conflicting percentages', () => {
    expect(parseClaudeContextCommand('Tokens: 32k / 200k (16%)', AT)).toBeNull()
    expect(parseClaudeContextCommand('## Context Usage\n**Tokens:** 32k / 0 (16%)', AT)).toBeNull()
    expect(
      parseClaudeContextCommand('## Context Usage\n**Tokens:** 32k / 200k (70%)', AT)
    ).toBeNull()
  })
})
