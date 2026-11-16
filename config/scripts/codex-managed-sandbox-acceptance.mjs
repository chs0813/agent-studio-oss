import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDefaultPersistedState } from '../../src/shared/constants.ts'
import { ManagedAgentPersistence } from '../../src/main/persistence/loading-store/managed-agent-persistence.ts'
import { runCodexNativePolicyAcceptance } from './codex-readonly-acceptance.mjs'

const directory = mkdtempSync(join(tmpdir(), 'studio-fixed-codex-profile-'))
const dataFile = join(directory, 'state.json')
const state = getDefaultPersistedState(directory)
const original = new ManagedAgentPersistence(state, {
  scheduleSave() {},
  flushOrThrow: () => writeFileSync(dataFile, JSON.stringify(state))
})
original.upsert({
  id: 'isolated-readonly-agent',
  system: 'codex',
  displayName: 'Isolated read-only acceptance',
  workspaceId: 'isolated-folder',
  workspacePath: directory,
  createdAt: new Date().toISOString(),
  lastOpenedAt: null,
  tabId: null,
  codexSandboxMode: 'read-only'
})
const reopened = new ManagedAgentPersistence(JSON.parse(readFileSync(dataFile, 'utf8')), {
  scheduleSave() {},
  flushOrThrow() {}
})
assert.equal(reopened.getInstances()[0]?.codexSandboxMode, 'read-only')
const observation = await runCodexNativePolicyAcceptance(undefined, null, {
  id: 'isolated-readonly-agent',
  store: { getManagedAgentInstances: () => reopened.getInstances() }
})
assert.equal(observation.sandboxOverride, null)
assert.equal(observation.managedAgentId, 'isolated-readonly-agent')
