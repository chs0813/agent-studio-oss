import type { GatewaySocket } from './hermes-gateway-support'
import type { NativeSessionSpawn } from './native-session-process'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

export type HermesGatewayOptions = {
  command?: string
  hermesHome?: string
  profile?: string | null
  spawnProcess?: NativeSessionSpawn
  createSocket?: (url: string) => GatewaySocket
  portTimeoutMs?: number
  requestTimeoutMs?: number
  resolveRoleContext?: (binding: NativeSessionBinding) => ManagedAgentRoleContext | null
  recordRoleContext?: (
    binding: NativeSessionBinding,
    context: ManagedAgentRoleContext,
    turnId: string
  ) => void
}
