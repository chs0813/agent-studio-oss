import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { linkAgentMemorySession } from './agent-memory-session-links'

let dir = ''
afterEach(() => {
  if (dir) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function linksFile(): string {
  dir = mkdtempSync(join(tmpdir(), 'agent-memory-links-'))
  return join(dir, 'nested', 'agent-session-links.json')
}

const read = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))

describe('one memory thread per managed Agent', () => {
  it('anchors every session of an Agent to its first session', () => {
    const file = linksFile()
    const agent = { id: 'agent-1', providerSession: { id: 'private' } }
    linkAgentMemorySession({ agent: 'claude', sessionId: 'private' }, agent, file)
    linkAgentMemorySession({ agent: 'claude', sessionId: 'room-a' }, agent, file)
    // A renewed private chat moves the Agent's provider session; the anchor stays.
    linkAgentMemorySession(
      { agent: 'claude', sessionId: 'renewed' },
      { id: 'agent-1', providerSession: { id: 'renewed' } },
      file
    )
    expect(read(file)).toEqual({
      agents: { 'agent-1': { client: 'claude-code', anchor: 'private' } },
      sessions: {
        'claude-code:private': 'agent-1',
        'claude-code:room-a': 'agent-1',
        'claude-code:renewed': 'agent-1'
      }
    })
  })

  it('keeps Codex Agents in their own client and ignores systems without the router', () => {
    const file = linksFile()
    linkAgentMemorySession({ agent: 'codex', sessionId: 'thread-1' }, { id: 'agent-2' }, file)
    linkAgentMemorySession({ agent: 'hermes', sessionId: 'h-1' }, { id: 'agent-3' }, file)
    expect(read(file)).toEqual({
      agents: { 'agent-2': { client: 'codex', anchor: 'thread-1' } },
      sessions: { 'codex:thread-1': 'agent-2' }
    })
  })

  it('refuses to overwrite a links file it cannot read', () => {
    const file = linksFile()
    linkAgentMemorySession({ agent: 'codex', sessionId: 'thread-1' }, { id: 'agent-2' }, file)
    writeFileSync(file, '[]')
    expect(() =>
      linkAgentMemorySession({ agent: 'codex', sessionId: 'thread-2' }, { id: 'agent-2' }, file)
    ).toThrow('agent_memory_links_invalid')
    expect(readFileSync(file, 'utf8')).toBe('[]')
  })
})
