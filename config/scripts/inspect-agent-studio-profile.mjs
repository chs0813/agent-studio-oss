import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const collections = {
  managedAgentInstances: ['id'],
  taskBusRecords: ['taskId', 'runId'],
  workflowRuns: ['workflowRunId']
}

export function summarizeStudioProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 'invalid_profile' }
  }
  return {
    status: 'readable',
    collections: Object.fromEntries(
      Object.entries(collections).map(([name, identityKeys]) => {
        const rows = value[name]
        if (rows === undefined) {
          return [name, { status: 'absent', count: null }]
        }
        if (!Array.isArray(rows)) {
          return [name, { status: 'invalid_collection', count: null }]
        }
        const tuples = rows.map((row) => identityKeys.map((key) => row?.[key]))
        const valid = tuples.every((tuple) =>
          tuple.every((id) => typeof id === 'string' && id.length > 0)
        )
        const identities = tuples.map((tuple) => JSON.stringify(tuple))
        return [
          name,
          {
            status: valid ? 'present' : 'invalid_identity',
            count: rows.length,
            identityDigest: valid
              ? createHash('sha256')
                  .update(JSON.stringify([...identities].sort()))
                  .digest('hex')
              : null
          }
        ]
      })
    )
  }
}

export function inspectStudioProfile(file) {
  const path = resolve(file)
  try {
    const stat = lstatSync(path)
    if (!stat.isFile()) {
      return { path, status: 'not_regular_file' }
    }
    if (stat.size > 32 * 1024 * 1024) {
      return { path, status: 'size_limit' }
    }
    return { path, ...summarizeStudioProfile(JSON.parse(readFileSync(path, 'utf8'))) }
  } catch (error) {
    return { path, status: error?.code === 'ENOENT' ? 'missing' : 'unreadable' }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2)
  if (!files.length || files.some((file) => file.startsWith('--'))) {
    process.stderr.write(
      'Usage: node inspect-agent-studio-profile.mjs <exact-profile-json> [...files]\n'
    )
    process.exitCode = 2
  } else {
    process.stdout.write(
      `${JSON.stringify({ readOnly: true, profiles: files.map(inspectStudioProfile) }, null, 2)}\n`
    )
  }
}
