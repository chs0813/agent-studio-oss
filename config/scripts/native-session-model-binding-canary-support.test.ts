import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  codexCanaryTurnEvidence,
  readModelCanaryAgent
} from './native-session-model-binding-canary-support'

const directories: string[] = []
afterEach(() => {
  for (const path of directories.splice(0)) {
    rmSync(path, { recursive: true, force: true })
  }
})

function roster(agents: { id: string; system: string }[]) {
  const directory = mkdtempSync(join(tmpdir(), 'a14-roster-'))
  directories.push(directory)
  const path = join(directory, 'roster.json')
  writeFileSync(path, JSON.stringify({ managedAgentInstances: agents }))
  return path
}

function rollout(contexts: { turn_id: string; model: string }[], id = 'session') {
  return [
    { type: 'session_meta', payload: { id } },
    ...contexts.map((payload) => ({ type: 'turn_context', payload })),
    ...contexts.map((context) => ({
      type: 'event_msg',
      payload: {
        type: 'task_complete',
        turn_id: context.turn_id,
        last_agent_message: `reply:${context.turn_id}`
      }
    })),
    { type: 'response_item', payload: { type: 'message', text: 'requested-model-echo' } }
  ]
    .map((frame) => JSON.stringify(frame))
    .join('\n')
}

describe('A14 stable identity and native model evidence', () => {
  it('reuses the existing Codex identity without changing its configuration', () => {
    const path = roster([{ id: 'existing-codex', system: 'codex' }])
    const before = readFileSync(path, 'utf8')
    expect(readModelCanaryAgent(path, 'existing-codex')).toBe('existing-codex')
    expect(readFileSync(path, 'utf8')).toBe(before)
  })

  it.each([
    { agents: [] },
    { agents: [{ id: 'existing-codex', system: 'grok' }] },
    {
      agents: [
        { id: 'existing-codex', system: 'codex' },
        { id: 'existing-codex', system: 'codex' }
      ]
    }
  ])('refuses a missing, wrong-provider or ambiguous identity before launch', ({ agents }) => {
    expect(() => readModelCanaryAgent(roster(agents), 'existing-codex')).toThrow(
      'a14_existing_codex_agent_required'
    )
  })

  it('reads the exact native turn configuration rather than a stale turn or reply echo', () => {
    const transcript = rollout([
      { turn_id: 'first', model: 'old-model' },
      { turn_id: 'second', model: 'new-model' }
    ])
    expect(codexCanaryTurnEvidence(transcript, 'session', 'second')).toEqual({
      model: 'new-model',
      reply: 'reply:second'
    })
    expect(() => codexCanaryTurnEvidence(transcript, 'session', 'missing')).toThrow(
      'a14_rollout_turn_model_unverifiable'
    )
  })

  it('refuses a model stamp without the exact completed turn', () => {
    const frames = [
      { type: 'session_meta', payload: { id: 'session' } },
      { type: 'turn_context', payload: { turn_id: 'current', model: 'model' } },
      {
        type: 'event_msg',
        payload: {
          type: 'task_complete',
          turn_id: 'old',
          last_agent_message: 'requested-model-echo'
        }
      }
    ]
      .map((frame) => JSON.stringify(frame))
      .join('\n')
    expect(() => codexCanaryTurnEvidence(frames, 'session', 'current')).toThrow(
      'a14_rollout_turn_model_unverifiable'
    )
  })

  it('refuses a different native session even when the requested turn id matches', () => {
    expect(() =>
      codexCanaryTurnEvidence(
        rollout([{ turn_id: 'turn', model: 'model' }], 'other'),
        'session',
        'turn'
      )
    ).toThrow('a14_rollout_session_mismatch')
  })

  it('refuses contradictory model evidence for one turn', () => {
    expect(() =>
      codexCanaryTurnEvidence(
        rollout([
          { turn_id: 'turn', model: 'first-model' },
          { turn_id: 'turn', model: 'second-model' }
        ]),
        'session',
        'turn'
      )
    ).toThrow('a14_rollout_turn_model_unverifiable')
  })
})
