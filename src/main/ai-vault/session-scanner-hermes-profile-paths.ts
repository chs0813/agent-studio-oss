import { join } from 'node:path'
import { wslGatedReaddir } from '../native-chat/wsl-transcript-fs-access'

export async function hermesProfileSessionDirs(profilesDir: string): Promise<string[]> {
  try {
    const entries = await wslGatedReaddir(profilesDir, 'scan')
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(profilesDir, entry.name, 'sessions'))
  } catch {
    return []
  }
}
