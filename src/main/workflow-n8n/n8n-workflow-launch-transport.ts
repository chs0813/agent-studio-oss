import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
export type N8nWorkflowLaunchClient = Pick<
  N8nEngineClient,
  | 'installNativeBridgeCredential'
  | 'createWorkflow'
  | 'publishWorkflowVersion'
  | 'waitForWebhookRegistration'
  | 'triggerAutomation'
  | 'getExecutionSnapshot'
  | 'listExecutions'
>
export type N8nWorkflowLaunchConnection = {
  status(): { settings: { connectionId: string } | null }
  client(): N8nWorkflowLaunchClient
  verifiedNativeEngineIdentities(): Promise<readonly string[]>
}
export async function assertN8nWorkflowLaunchScope(
  connection: N8nWorkflowLaunchConnection,
  connectionId: string,
  engineConnectionId?: string
) {
  // Frozen launches keep historical access addresses; verified engine identity survives renewal.
  if (!engineConnectionId && connection.status().settings?.connectionId !== connectionId) {
    throw new Error('n8n_execution_connection_changed')
  }
  if (
    engineConnectionId &&
    !(await connection.verifiedNativeEngineIdentities()).includes(engineConnectionId)
  ) {
    throw new Error('n8n_execution_engine_mismatch')
  }
}
export async function assertN8nWorkflowLaunchTransport(
  launch: N8nWorkflowLaunch,
  host: Pick<N8nNativeHost, 'status' | 'credentialForN8n'>,
  connection: N8nWorkflowLaunchConnection
) {
  await assertN8nWorkflowLaunchScope(connection, launch.connectionId, launch.engineConnectionId)
  const bridge = host.status()
  const credential = host.credentialForN8n()
  if (
    !bridge.running ||
    !bridge.capabilities.output ||
    bridge.connectionId !== launch.bridge.connectionId ||
    bridge.bridgeUrl !== launch.bridge.url ||
    credential.id !== launch.bridge.credential.id
  ) {
    throw new Error('n8n_workflow_bridge_changed')
  }
}
