import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

/** Studio-owned tool center data; readable by the `orca` CLI with Studio closed. */
export function toolCenterRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env.STUDIO_TOOL_CENTER_HOME ?? join(env.HOME ?? homedir(), '.agent-studio', 'tool-center')
}

export const ToolCenterServerSchema = z.object({
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().optional(),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  description: z.string().optional()
})
export type ToolCenterServer = z.infer<typeof ToolCenterServerSchema>

export const ToolCenterServersSchema = z.object({
  mcpServers: z.record(z.string(), ToolCenterServerSchema)
})

export const ToolCenterPolicySchema = z.object({
  /** Servers whose tools `call_tool` may run; others are discoverable only. */
  callableServers: z.array(z.string()).default([]),
  /** `server.tool` ids never run through the center (spending, publishing, external writes). */
  blockedTools: z.array(z.string()).default([]),
  /** Callers that may not use the center at all. */
  excludedCallers: z.array(z.string()).default([]),
  timeoutMs: z.number().int().positive().default(60_000),
  maxResultChars: z.number().int().positive().default(24_000),
  maxSkillChars: z.number().int().positive().default(12_000)
})
export type ToolCenterPolicy = z.infer<typeof ToolCenterPolicySchema>

export const ToolCacheSchema = z.object({
  servers: z.record(
    z.string(),
    z.object({
      listedAt: z.number(),
      error: z.string().optional(),
      tools: z.array(
        z.object({
          name: z.string(),
          description: z.string().optional(),
          inputSchema: z.unknown().optional()
        })
      )
    })
  )
})
export type ToolCache = z.infer<typeof ToolCacheSchema>

/** One entry an agent can find: `skill:<name>` or `mcp:<server>.<tool>`. */
export type ToolEntry = {
  id: string
  kind: 'skill' | 'mcp'
  name: string
  description: string
  callable: boolean
  /** Skill directory, for skills. */
  dir?: string
  /** True when bundled Studio guide markdown/references back this skill. */
  bundled?: boolean
  server?: string
  tool?: string
  inputSchema?: unknown
}
