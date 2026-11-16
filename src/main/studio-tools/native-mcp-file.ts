import { lstatSync, readFileSync, statSync } from 'node:fs'
import { MCP_CONFIG_INSPECTION_MAX_BYTES } from '../../shared/mcp-config-inspection-limits'

export function readNativeMcpFile(path: string): string | null {
  try {
    if (statSync(path).size > MCP_CONFIG_INSPECTION_MAX_BYTES) {
      throw new Error('studio_mcp_source_too_large')
    }
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

export function isNativeMcpConfigSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}
