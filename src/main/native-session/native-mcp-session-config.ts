import { z } from 'zod'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { assertPublicMcpServerName, codexMcpServer } from '../studio-tools/native-mcp-server'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'

export function retainMcpNativeSelection(
  binding: NativeSessionBinding,
  controls: NativeSessionControlsSnapshot
): NativeSessionBinding {
  const current = (names: string[]) => {
    const option = controls.options.find(
      (option) => names.includes(option.id) || names.includes(option.category ?? '')
    )
    return option?.kind.type === 'select' && typeof option.kind.currentValue === 'string'
      ? option.kind.currentValue
      : null
  }
  return { ...binding, model: current(['model']), effort: current(['effort', 'thought_level']) }
}

export type AcpAdditionalMcpServer =
  | { name: string; command: string; args: string[]; env: { name: string; value: string }[] }
  | { name: string; type: 'http' | 'sse'; url: string; headers: { name: string; value: string }[] }

export function acpAdditionalMcpServers(
  values: StudioMcpResolvedServer[],
  initialize: unknown
): AcpAdditionalMcpServer[] {
  const capabilities = z
    .looseObject({
      agentCapabilities: z
        .looseObject({
          mcpCapabilities: z
            .looseObject({ http: z.boolean().optional(), sse: z.boolean().optional() })
            .optional()
        })
        .optional()
    })
    .safeParse(initialize)
  return values.map(({ name, server }) => {
    assertPublicMcpServerName(name)
    if (server.transport === 'stdio') {
      return {
        name,
        command: server.command,
        args: server.args,
        env: Object.entries(server.env ?? {}).map(([key, value]) => ({ name: key, value }))
      }
    }
    if (
      !capabilities.success ||
      capabilities.data.agentCapabilities?.mcpCapabilities?.[server.transport] !== true
    ) {
      throw new Error('studio_mcp_transport_unverified')
    }
    return {
      name,
      type: server.transport,
      url: server.url,
      headers: Object.entries(server.headers ?? {}).map(([key, value]) => ({ name: key, value }))
    }
  })
}

export function codexAdditionalMcpConfig(
  values: StudioMcpResolvedServer[]
): Record<string, unknown> {
  return Object.fromEntries(
    values.map(({ name, server }) => {
      assertPublicMcpServerName(name)
      return [name, codexMcpServer(server)]
    })
  )
}
