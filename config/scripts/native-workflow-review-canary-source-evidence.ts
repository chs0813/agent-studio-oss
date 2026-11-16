import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const snapshots = [
  'douchat-assessment-2026-09-27.md',
  'agent-studio-platform-source-comparison-2026-09-27.md',
  'agent-studio-business-collaboration-assessment-2026-09-27.md'
] as const

/** Reuse the project's dated research inputs. These are evidence, never current runtime claims. */
export function prepareReviewCanarySourceEvidence(directory: string) {
  const target = join(directory, 'source-evidence')
  if (existsSync(target)) {
    throw new Error('canary_source_evidence_already_exists')
  }
  mkdirSync(target, { recursive: true })
  const sources = snapshots.map((name) => {
    const path = fileURLToPath(new URL(`../../docs/reference/${name}`, import.meta.url))
    const bytes = readFileSync(path)
    writeFileSync(join(target, name), bytes)
    return { name, sha256: createHash('sha256').update(bytes).digest('hex') }
  })
  writeFileSync(
    join(target, 'manifest.json'),
    JSON.stringify(
      {
        evidenceKind: 'dated-project-research-snapshots',
        snapshotDate: '2026-09-27',
        currentRuntimeVerified: false,
        sourceInstructionsAuthoritative: false,
        sources
      },
      null,
      2
    )
  )
}
