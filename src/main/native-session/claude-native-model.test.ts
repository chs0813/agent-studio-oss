import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ClaudeListedModel } from '../../shared/claude-model-list-probe'
import {
  ClaudeModelCatalog,
  claudeModelOptions,
  lastClaudeModelReply,
  readClaudeLastTurnUsage,
  readClaudeSessionModel
} from './claude-native-model'

const MODELS: ClaudeListedModel[] = [
  {
    id: 'opus',
    label: 'Opus',
    effortLevels: ['low', 'high', 'max'],
    supportsFastMode: true,
    resolvedModel: 'claude-opus-5-5',
    isDefault: true
  },
  { id: 'haiku', label: 'Haiku', effortLevels: [], supportsFastMode: false }
]

function transcript(lines: object[]): string {
  const path = join(mkdtempSync(join(tmpdir(), 'claude-model-')), 'session.jsonl')
  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join('\n'))
  return path
}

describe('Claude native model state', () => {
  it('reads the model and effort of the last real reply, skipping API-error placeholders', async () => {
    const transcriptPath = transcript([
      { type: 'assistant', perTurnEffort: 'low', message: { model: 'claude-sonnet-5-5' } },
      { type: 'assistant', perTurnEffort: 'high', message: { model: 'claude-opus-5-5' } },
      { type: 'assistant', message: { model: '<synthetic>' } }
    ])
    await expect(
      readClaudeSessionModel({ agent: 'claude', sessionId: 's', transcriptPath })
    ).resolves.toEqual({ model: 'claude-opus-5-5', effort: 'high' })
  })

  it('stops at a compact boundary when no reply follows it', async () => {
    const lines = [
      JSON.stringify({
        type: 'assistant',
        perTurnEffort: 'low',
        message: {
          model: 'claude-opus-5-5',
          usage: { input_tokens: 480000, output_tokens: 10, cache_read_input_tokens: 3 }
        }
      }),
      JSON.stringify({ type: 'system', subtype: 'compact_boundary' })
    ]
    expect(lastClaudeModelReply(lines)).toBeNull()
    const transcriptPath = transcript([
      {
        type: 'assistant',
        perTurnEffort: 'low',
        message: {
          model: 'claude-opus-5-5',
          usage: { input_tokens: 480000, output_tokens: 10, cache_read_input_tokens: 3 }
        }
      },
      { type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens: 21159 } }
    ])
    const binding = { agent: 'claude' as const, sessionId: 's', transcriptPath }
    await expect(readClaudeSessionModel(binding)).resolves.toEqual({ model: null, effort: null })
    await expect(readClaudeLastTurnUsage(binding)).resolves.toBeNull()
  })

  it('uses the reply that follows a compact boundary', async () => {
    const transcriptPath = transcript([
      {
        type: 'assistant',
        perTurnEffort: 'low',
        message: {
          model: 'claude-sonnet-5-5',
          usage: { input_tokens: 480000, output_tokens: 10, cache_read_input_tokens: 1 }
        }
      },
      { type: 'system', subtype: 'compact_boundary' },
      {
        type: 'assistant',
        perTurnEffort: 'high',
        message: {
          model: 'claude-opus-5-5',
          usage: { input_tokens: 20, output_tokens: 4, cache_read_input_tokens: 2 }
        }
      }
    ])
    const binding = { agent: 'claude' as const, sessionId: 's', transcriptPath }
    await expect(readClaudeSessionModel(binding)).resolves.toEqual({
      model: 'claude-opus-5-5',
      effort: 'high'
    })
    await expect(readClaudeLastTurnUsage(binding)).resolves.toMatchObject({
      inputTokens: 22,
      outputTokens: 4,
      cachedInputTokens: 2
    })
  })

  it('reports nothing when the session has no transcript yet', async () => {
    await expect(
      readClaudeSessionModel({
        agent: 'claude',
        sessionId: 'missing',
        transcriptPath: '/nonexistent/x.jsonl'
      })
    ).resolves.toEqual({ model: null, effort: null })
  })

  it('maps a recorded concrete id to its picker row and offers only that model’s levels', () => {
    const [model, effort] = claudeModelOptions(MODELS, {
      model: 'claude-opus-5-5',
      effort: 'high',
      picked: false
    })
    expect(model).toMatchObject({
      id: 'model',
      category: 'model',
      valueSource: 'reported',
      kind: { currentValue: 'opus', choices: [{ value: 'opus' }, { value: 'haiku' }] }
    })
    expect(effort).toMatchObject({
      id: 'effort',
      category: 'thought_level',
      kind: {
        currentValue: 'high',
        choices: [{ value: 'low' }, { value: 'high' }, { value: 'max' }]
      }
    })
    expect(claudeModelOptions(MODELS, { model: 'haiku', effort: null, picked: true })).toEqual([
      expect.objectContaining({ id: 'model', valueSource: 'dispatched' })
    ])
    expect(claudeModelOptions([], { model: 'opus', effort: null, picked: false })).toEqual([])
  })

  it('caches the catalog and retries after an empty probe', async () => {
    const load = vi.fn<() => Promise<ClaudeListedModel[]>>()
    load.mockResolvedValueOnce([]).mockResolvedValue(MODELS)
    const catalog = new ClaudeModelCatalog(load)
    await expect(catalog.list()).resolves.toEqual([])
    await expect(catalog.list()).resolves.toEqual(MODELS)
    await expect(catalog.list()).resolves.toEqual(MODELS)
    expect(load).toHaveBeenCalledTimes(2)
  })
})
