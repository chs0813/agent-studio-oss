import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

export type CodexMcpRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>

/** Original config/read owns project trust and layering. Never forward project server values. */
export async function readCodexMcpProjectScope(
  binding: NativeSessionBinding,
  request: CodexMcpRequest
) {
  try {
    const response = await request('config/read', {
      includeLayers: true,
      ...(binding.cwd ? { cwd: binding.cwd } : {})
    })
    const record = z.record(z.string(), z.unknown())
    const native = z
      .looseObject({
        config: z.looseObject({ mcp_servers: record.optional() }),
        layers: z.array(
          z.looseObject({
            name: z.looseObject({ type: z.string() }),
            config: record,
            disabledReason: z.string().nullable().optional()
          })
        )
      })
      .parse(response)
    const projectNames = new Set<string>()
    for (const layer of native.layers) {
      if (layer.name.type !== 'project' || layer.disabledReason != null) {
        continue
      }
      for (const name of Object.keys(record.parse(layer.config.mcp_servers ?? {}))) {
        projectNames.add(name)
      }
    }
    return { inherited: native.config.mcp_servers ?? {}, projectNames }
  } catch {
    throw new Error('studio_mcp_project_scope_unverified')
  }
}
