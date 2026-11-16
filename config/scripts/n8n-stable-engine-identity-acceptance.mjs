import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDefaultPersistedState } from '../../src/shared/constants.ts'
import { setSecretStore, _resetSecretStoreForTests } from '../../src/shared/secret-store.ts'
import { N8nEngineConnection } from '../../src/main/workflow-n8n/n8n-engine-connection.ts'
import { n8nAgentTaskRequestKey } from '../../src/main/workflow-n8n/n8n-native-agent-task.ts'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from './n8n-public-api-test-owner.mjs'

const root = mkdtempSync(join(tmpdir(), 'studio-n8n-stable-engine-'))
for (const name of ['a', 'b', 'studio']) {
  mkdirSync(join(root, name))
}
const a = await prepareApprovalRuntime(join(root, 'a'))
const b = await prepareApprovalRuntime(join(root, 'b'))
let keyA
let keyB
let receipt
try {
  await a.start()
  keyA = await createIsolatedN8nApiKey(a.baseUrl)
  await b.start()
  keyB = await createIsolatedN8nApiKey(b.baseUrl)
  // Owned disposable credential fixture only, never the user's keyring or profile.
  setSecretStore({
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    encryptString: (value) => Buffer.from(value.split('').toReversed().join('')),
    decryptString: (value) => value.toString().split('').toReversed().join('')
  })
  let settings = getDefaultPersistedState(join(root, 'studio')).settings
  const store = {
    getSettings: () => settings,
    updateSettings: (input) => {
      settings = { ...settings, ...input }
    }
  }
  const connection = new N8nEngineConnection(store, join(root, 'studio'))
  const first = await connection.connect({ baseUrl: a.baseUrl, apiKey: keyA.apiKey })
  assert(first.settings?.engineNamespace)
  const identity = {
    executionId: '2',
    nodeId: 'native',
    requestId: 'first',
    managedAgentId: 'stable-test-agent',
    engineConnectionId: first.settings.engineNamespace
  }
  const originalKey = n8nAgentTaskRequestKey(identity, 'stable-original-bridge')
  connection.disconnect()
  await a.stop()
  await a.start()
  const reconnected = await connection.connect({ baseUrl: a.baseUrl, apiKey: keyA.apiKey })
  assert.notEqual(reconnected.settings.connectionId, first.settings.connectionId)
  assert.equal(reconnected.settings.engineNamespace, identity.engineConnectionId)
  assert((await connection.verifiedNativeEngineIdentities()).includes(first.settings.connectionId))
  assert.equal(n8nAgentTaskRequestKey(identity, 'stable-original-bridge'), originalKey)
  const restored = new N8nEngineConnection(store, join(root, 'studio'))
  assert.deepEqual(
    await restored.verifiedNativeEngineIdentities(),
    await connection.verifiedNativeEngineIdentities()
  )
  const second = await connection.connect({ baseUrl: b.baseUrl, apiKey: keyB.apiKey })
  assert.notEqual(second.settings.engineNamespace, first.settings.engineNamespace)
  assert(!(await connection.verifiedNativeEngineIdentities()).includes(first.settings.connectionId))
  const otherKey = n8nAgentTaskRequestKey(
    { ...identity, engineConnectionId: second.settings.engineNamespace },
    'stable-original-bridge'
  )
  assert.notEqual(otherKey, originalKey)
  await connection.connect({ baseUrl: a.baseUrl, apiKey: keyA.apiKey })
  assert((await connection.verifiedNativeEngineIdentities()).includes(first.settings.connectionId))
  receipt = {
    n8nVersion: '2.41.7',
    originalTagsPersisted: true,
    restartAndReconnect: true,
    restoredAliasHistory: true,
    twoServiceIsolation: true,
    preservedRequestKey: true,
    providerCalls: 0,
    createdAgents: 0,
    appBuild: false
  }
} finally {
  // Revoke each original test key through its owning original authenticated session.
  try {
    if (keyA) {
      await a.startIfStopped()
      await keyA.revoke()
    }
  } finally {
    try {
      if (keyB) {
        await b.startIfStopped()
        await keyB.revoke()
      }
    } finally {
      try {
        await a.stop()
      } finally {
        await b.stop()
        _resetSecretStoreForTests()
        rmSync(root, { recursive: true, force: true })
      }
    }
  }
}
console.log(JSON.stringify({ ...receipt, ownedRuntimeAndCredentialsCleaned: true }))
