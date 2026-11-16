import { join, resolve } from 'node:path'
import { realpathSync } from 'node:fs'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { getGitRepoRoot } from '../git/repo-detection'
import { ClaudeRuntimePathResolver } from '../claude-accounts/runtime-paths'
import { readNativeMcpFile } from './native-mcp-file'

const record = z.record(z.string(), z.unknown())

/** Only inspect names. The native owner still reads project values and asks for project trust. */
export function preserveNativeMcpProjectOverrides(
  binding: NativeSessionBinding,
  additional: StudioMcpResolvedServer[],
  env: NodeJS.ProcessEnv = process.env
): StudioMcpResolvedServer[] {
  if (!additional.length || !binding.cwd || binding.agent === 'codex') {
    return additional
  }
  const root = getGitRepoRoot(binding.cwd)
  const path = join(root, '.mcp.json')
  let names: Set<string>
  try {
    names = serverNames(readNativeMcpFile(path))
    if (binding.agent === 'claude') {
      const configPath = new ClaudeRuntimePathResolver().getRuntimePaths(env).configPath
      const raw = readNativeMcpFile(configPath)
      const config = record.parse(raw === null ? {} : JSON.parse(raw))
      const projects = record.parse(config.projects ?? {})
      const roots = [resolve(binding.cwd), resolve(root)]
      const paths = new Set(roots)
      for (const path of roots) {
        try {
          paths.add(realpathSync.native(path))
        } catch {
          /* Native loading reports a missing working directory. */
        }
      }
      for (const key of paths) {
        const project = record.parse(projects[key] ?? {})
        for (const name of Object.keys(record.parse(project.mcpServers ?? {}))) {
          names.add(name)
        }
      }
      return additional.filter((server) => !names.has(server.name))
    }
  } catch {
    // A different native system may not consume the generic workspace file at all.
    // Only an actual same-name declaration establishes an ambiguous precedence conflict.
    if (binding.agent !== 'claude') {
      return additional
    }
    throw new Error('studio_mcp_project_scope_unverified')
  }
  if (additional.some((server) => names.has(server.name))) {
    throw new Error('studio_mcp_project_scope_unverified')
  }
  return additional
}

function serverNames(raw: string | null): Set<string> {
  const config = record.parse(raw === null ? {} : JSON.parse(raw))
  return new Set(Object.keys(record.parse(config.mcpServers ?? {})))
}
