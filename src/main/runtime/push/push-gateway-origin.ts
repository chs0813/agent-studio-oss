import { cleanCloudServiceOrigin } from '../../../shared/cloud-service-url'

export function resolvePushGatewayOrigin(env: NodeJS.ProcessEnv, packaged: boolean): string | null {
  return cleanCloudServiceOrigin(
    env.AGENT_STUDIO_PUSH_GATEWAY_URL ?? env.ORCA_PUSH_GATEWAY_URL,
    !packaged
  )
}
