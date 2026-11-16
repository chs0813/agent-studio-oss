import { z } from 'zod'

export const N8nNativeHostSettingsSchema = z
  .object({
    connectionId: z.string().uuid(),
    enabled: z.boolean(),
    port: z.number().int().min(0).max(65535)
  })
  .strict()

export const N8nNativeHostUpdateSchema = N8nNativeHostSettingsSchema.omit({ connectionId: true })
export type N8nNativeHostSettings = z.infer<typeof N8nNativeHostSettingsSchema>

export type N8nNativeHostStatus = {
  /** Configured readiness only; running remains actual listener evidence. */
  canPrepare?: boolean
  running: boolean
  connectionId: string | null
  bridgeUrl: string | null
  protectionGap: string | null
  capabilities: { task: boolean; status: boolean; cancel: boolean; retry: boolean; output: boolean }
}

export type N8nNativeHostApi = {
  getStatus(): Promise<
    N8nNativeHostStatus & { settings: N8nNativeHostSettings | null; startupError: string | null }
  >
  configure(input: Pick<N8nNativeHostSettings, 'enabled' | 'port'>): Promise<N8nNativeHostStatus>
  stop(): Promise<N8nNativeHostStatus>
  exportCredential(): Promise<{ written: boolean; path?: string }>
}

export function readN8nNativeHostSettings(value: unknown): N8nNativeHostSettings | undefined {
  const parsed = N8nNativeHostSettingsSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
