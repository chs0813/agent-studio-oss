import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export type EaselVideoVaultKey =
  | 'AGNES_API_KEY'
  | 'DASHSCOPE_API_KEY'
  | 'ARK_API_KEY'
  | 'KLING_ACCESS_KEY'
  | 'KLING_SECRET_KEY'
  | 'VIDEO_API_KEY'
  | 'XHS_MAAS_API_KEY'
  | 'MINIMAX_API_KEY'
  | 'MINIMAX_BASE_URL'
  | 'MINIMAX_VIDEO_BASE_URL'
  | 'MINIMAX_VIDEO_MODEL'

/** Reuse the canonical host vault; return only the explicitly selected service credential. */
export async function readEaselVideoProviderKey(name: EaselVideoVaultKey): Promise<string> {
  try {
    const text = await readFile(
      join(homedir(), '.config', 'agent-secrets', 'providers.env'),
      'utf8'
    )
    const line = text
      .split(/\r?\n/)
      .find((value) => new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`).test(value))
    const value = line?.slice(line.indexOf('=') + 1).trim() ?? ''
    return value.replace(/^(['"])(.*)\1$/, '$2')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return ''
    }
    throw new Error('The existing video provider credential vault could not be read', {
      cause: error
    })
  }
}
