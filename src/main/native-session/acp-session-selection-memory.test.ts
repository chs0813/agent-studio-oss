import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'
import { AcpSessionSelectionMemory } from './acp-session-selection-memory'
import { GrokAcpProcessControls } from './grok-acp-process-controls'
import { StandardAcpAdapter } from './standard-acp-adapter'
import type { StandardAcpProfile } from './standard-acp-profile'

const child = resolve(__dirname, 'standard-acp-child.fixture.mjs')
const adapters: StandardAcpAdapter[] = []
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
})

function memoryFile(): string {
  return join(mkdtempSync(join(tmpdir(), 'acp-selection-')), 'acp-session-selections.json')
}

function standard(selections: AcpSessionSelectionMemory) {
  const log = join(mkdtempSync(join(tmpdir(), 'acp-selection-log-')), 'requests.jsonl')
  const profile: StandardAcpProfile = {
    agent: 'antigravity',
    label: 'Test',
    launch: () => ({
      program: process.execPath,
      args: [child],
      env: { ...process.env, STANDARD_ACP_LOG: log }
    }),
    transcriptPath: (id) => `/sessions/${id}.json`,
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    }
  }
  const adapter = new StandardAcpAdapter(profile, { selections })
  adapters.push(adapter)
  const frame = z.object({ method: z.string(), params: z.record(z.string(), z.unknown()) })
  const requests = () =>
    readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => frame.parse(JSON.parse(line)))
  return { adapter, requests }
}

// Why: 11-18 Antigravity's Turbo and model went back to the defaults after every Studio restart.
it('sets a session mode again after a restart loads the session in a new process', async () => {
  const file = memoryFile()
  const binding = { agent: 'antigravity', sessionId: 'existing-1', cwd: tmpdir() }
  const before = standard(new AcpSessionSelectionMemory(() => file))
  await before.adapter.setSessionControl(binding, 'acpMode', 'accept_edits')
  await before.adapter.close()

  const after = standard(new AcpSessionSelectionMemory(() => file))
  const controls = await after.adapter
    .resume(binding)
    .then(() => after.adapter.getSessionControls(binding))
  expect(
    after.requests().find((entry) => entry.method === 'session/set_mode')?.params
  ).toMatchObject({
    sessionId: 'existing-1',
    modeId: 'accept_edits'
  })
  const mode = controls.options.find((option) => option.id === 'acpMode')
  expect(mode?.kind.type === 'select' && mode.kind.currentValue).toBe('accept_edits')
})

it('keeps lanes per system and session, ignores unknown controls and reads nothing from a missing file', () => {
  const file = memoryFile()
  const memory = new AcpSessionSelectionMemory(() => file)
  memory.remember('antigravity', 's1', 'model', 'gemini-3-pro')
  memory.remember('antigravity', 's1', 'thought_level', 'high')
  memory.remember('antigravity', 's1', 'compact', 'now')
  memory.remember('grok', 's1', 'permissionMode', 'default')
  const reread = new AcpSessionSelectionMemory(() => file)
  expect(reread.read('antigravity', 's1')).toEqual({ model: 'gemini-3-pro', effort: 'high' })
  expect(reread.read('grok', 's1')).toEqual({ mode: 'default' })
  expect(
    new AcpSessionSelectionMemory(() => join(tmpdir(), 'missing', 'x.json')).read('grok', 's1')
  ).toBeUndefined()
})

it('Grok: permission, effort and model chosen before a restart drive the next process', () => {
  const file = memoryFile()
  const memory = new AcpSessionSelectionMemory(() => file)
  memory.remember('grok', 'g1', 'permissionMode', 'default')
  memory.remember('grok', 'g1', 'effort', 'xhigh')
  memory.remember('grok', 'g1', 'model', 'grok-4')
  const controls = new GrokAcpProcessControls(memory)
  expect(controls.permissionMode('g1')).toBe('default')
  expect(controls.sessionModel('g1')).toBe('grok-4')
  expect(controls.effectiveBinding({ agent: 'grok', sessionId: 'g1' }).effort).toBe('xhigh')
  // A session nobody changed keeps running unattended, and the menu now says so.
  expect(controls.permissionMode('other')).toBe('bypassPermissions')
})
