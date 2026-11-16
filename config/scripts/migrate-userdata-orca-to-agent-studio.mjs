import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { migrateAgentStudioUserData } from './migrate-agent-studio-user-data.mjs'

// Keep the historical command, but use the canonical whole-profile migration and conflict guard.
export function migrateLegacyStudioProfile(options = {}) {
  const root = join(homedir(), 'Library', 'Application Support')
  return migrateAgentStudioUserData({
    source: join(root, 'orca'),
    target: join(root, 'agent-studio'),
    ...options
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = migrateLegacyStudioProfile({ apply: process.argv.includes('--apply') })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  if (result.action === 'refused') {
    process.exitCode = 2
  }
}
