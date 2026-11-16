import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from './n8n-public-api-test-owner.mjs'
import { getDefaultPersistedState } from '../../src/shared/constants'
import {
  getSecretStore,
  hasSecretStore,
  setSecretStore,
  _resetSecretStoreForTests
} from '../../src/shared/secret-store'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue'
import { N8nNativeHost } from '../../src/main/workflow-n8n/n8n-native-host'
import { N8nEngineConnection } from '../../src/main/workflow-n8n/n8n-engine-connection'
import { N8nWorkflowReviewAuthority } from '../../src/main/workflow-n8n/n8n-workflow-review-authority'
import { reviewCanaryEphemeralSecrets } from './review-canary-ephemeral-secrets'
import type {
  ReviewCanaryExecutionInput,
  ReviewCanaryExecution
} from './native-workflow-review-canary-execution'

/** Real local engine and production bridge/queue; no app build or user settings mutation. */
export async function createN8nReviewCanaryExecution(
  input: ReviewCanaryExecutionInput
): Promise<ReviewCanaryExecution> {
  const directory = join(input.directory, 'n8n-engine')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const engine = await prepareApprovalRuntime(directory)
  const previousSecrets = hasSecretStore() ? getSecretStore() : null
  if (!previousSecrets) {
    setSecretStore(reviewCanaryEphemeralSecrets())
  }
  let key: Awaited<ReturnType<typeof createIsolatedN8nApiKey>> | undefined
  const queue = new NativeChatMessageQueue({
    databasePath: join(input.directory, 'native-chat-queue.sqlite'),
    adapters: input.adapters
  })
  const host = new N8nNativeHost({
    queue,
    adapters: input.adapters,
    store: input.agents,
    getSecrets: getSecretStore,
    userDataPath: input.directory,
    outputs: { repository: input.kernel, dataPlane: input.dataPlane }
  })
  const authority = new N8nWorkflowReviewAuthority({
    kernel: input.kernel,
    agents: input.agents,
    adapters: input.adapters,
    queue,
    onEvidence: () => input.onEvidence()
  })
  let closed = false
  const close = async () => {
    if (closed) {
      return
    }
    closed = true
    authority.close()
    try {
      await host.stop()
    } finally {
      queue.close()
      try {
        await key?.revoke()
      } finally {
        await engine.stop()
        if (!previousSecrets) {
          _resetSecretStoreForTests()
        }
      }
    }
  }
  try {
    await engine.start()
    key = await createIsolatedN8nApiKey(engine.baseUrl, {
      nativeBridgeCredentials: true,
      workflowPublication: true
    })
    let settings = getDefaultPersistedState(input.directory).settings
    const connection = new N8nEngineConnection(
      {
        getSettings: () => settings,
        updateSettings: (update) => {
          settings = { ...settings, ...update }
        }
      },
      input.directory
    )
    await connection.connect({ baseUrl: engine.baseUrl, apiKey: key.apiKey })
    await host.apply({ connectionId: randomUUID(), enabled: true, port: 0 })
    authority.attachRuntime({ ready: Promise.resolve(), startupError: null, connection, host })
    await authority.assertAdmissionAvailable()
    return {
      authority,
      close,
      executionArtifacts: {
        read(runId, nodeId) {
          const identity = authority.getNodeExecutionIdentity(runId, nodeId)
          if (!identity?.completion) {
            throw new Error('canary_n8n_output_unverifiable')
          }
          const node = authority.get(runId)?.nodes.find((entry) => entry.nodeId === nodeId)
          return node?.artifactRefs ?? []
        }
      }
    }
  } catch (error) {
    await close()
    throw error
  }
}
