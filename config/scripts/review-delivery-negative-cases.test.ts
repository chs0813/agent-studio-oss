import { cpSync, mkdtempSync, appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createReviewDeliveryUiFixture } from './review-delivery-ui-fixture'
import { runProcessSync } from '../../src/shared/child-process/run-process'

// Real UI negatives for the accepted-artifact viewer.
//
// Why the copied DBs are rebound before the probe runs: a copy that keeps the ORIGINAL file URI can
// only prove that two unrelated files differ on disk — it never exercises the UI, because the app
// reads the original file the URI points at. Rebinding every recorded file:// URI to this copy makes
// the app resolve the COPY's file, so a refusal is the UI refusing the file under test, not a hash
// mismatch computed off to the side. The durable source is never mutated; only the copy is.
function probeState(value: unknown): unknown {
  return typeof value === 'object' && value !== null && 'state' in value ? value.state : undefined
}

function probeReason(value: unknown): unknown {
  return typeof value === 'object' && value !== null && 'reason' in value ? value.reason : undefined
}

let SOURCE = process.env.ORCA_REVIEW_CANARY_DIRECTORY
const realUi = process.env.ORCA_REAL_WORKFLOW_REVIEW_UI === '1' || Boolean(SOURCE)
let ownedDirectory: string | null = null
beforeAll(async () => {
  if (!realUi) {
    return
  }
  if (SOURCE) {
    return
  }
  const fixture = await createReviewDeliveryUiFixture()
  SOURCE = fixture.directory
  ownedDirectory = fixture.directory
  process.env.ORCA_REVIEW_EXPECTED_SHA256 = fixture.sha256
})
afterAll(() => {
  if (ownedDirectory) {
    rmSync(ownedDirectory, { recursive: true, force: true })
    delete process.env.ORCA_REVIEW_EXPECTED_SHA256
  }
})
const REPO = process.cwd()

function acceptedSha256(): string {
  const expected = process.env.ORCA_REVIEW_EXPECTED_SHA256?.replace(/^sha256:/, '')
  if (!expected || !/^[a-f0-9]{64}$/.test(expected)) {
    throw new Error('A fixed ORCA_REVIEW_EXPECTED_SHA256 is required')
  }
  return expected
}

/**
 * Rewrites every recorded occurrence of the original artifact path in the copied DBs to this copy's
 * file, across every text column of every table.
 *
 * Why every column and not a fixed list: the recorded URI is duplicated across the review references
 * AND the native run/task records (orchestration DB) the reader falls back to. Rebinding only some
 * tables leaves the app reading the original file, which would make a "refused" negative pass without
 * the UI ever touching the copy. Walking every TEXT column closes that gap — a copy whose app read
 * reaches the copy's file is what makes the refusal the UI's, not the harness's.
 */
function rebindCopyUris(directory: string): void {
  const originalUri = pathToFileURL(join(SOURCE!, 'review-draft.json')).href
  const copyUri = pathToFileURL(join(directory, 'review-draft.json')).href
  const originalPath = join(SOURCE!, 'review-draft.json')
  const copyPath = join(directory, 'review-draft.json')
  // The pinned approved root must move with the copy: the viewer refuses a file outside the root the
  // accepted version was produced under, so a copy that keeps the ORIGINAL root can never open (and
  // would make every negative pass for the wrong reason). Rebinding the bare source directory string
  // rewrites acceptedArtifactAuthority.approvedRoot wherever it is JSON-encoded in a text column.
  const originalRoot = SOURCE!
  const copyRoot = directory
  for (const name of ['kernel.sqlite', 'orchestration.sqlite', 'rooms.sqlite']) {
    const db = new DatabaseSync(join(directory, name))
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
      for (const { name: table } of tables) {
        if (typeof table !== 'string') {
          throw new Error('SQLite table name must be text')
        }
        const columns = db.prepare(`PRAGMA table_info(${table})`).all()
        for (const { name: column, type } of columns) {
          if (typeof column !== 'string' || typeof type !== 'string') {
            throw new Error('SQLite column metadata must be text')
          }
          if (!/TEXT|CHAR|CLOB/i.test(type)) {
            continue
          }
          const rows = db.prepare(`SELECT rowid, "${column}" AS value FROM "${table}"`).all()
          for (const row of rows) {
            if (typeof row.value !== 'string' || !row.value.includes(originalUri)) {
              continue
            }
            const rebound = row.value
              .split(originalUri)
              .join(copyUri)
              .split(originalPath)
              .join(copyPath)
              .split(originalRoot)
              .join(copyRoot)
            db.prepare(`UPDATE "${table}" SET "${column}" = ? WHERE rowid = ?`).run(
              rebound,
              row.rowid
            )
          }
        }
      }
    } finally {
      db.close()
    }
  }
}

function runProbeAgainst(directory: string, expected = 'refused'): Record<string, unknown> {
  const configPath = join(REPO, 'config/scripts/review-delivery-ui-probe.run.test.ts')
  const result = runProcessSync({
    program: process.execPath,
    args: [
      join(REPO, 'node_modules/vitest/vitest.mjs'),
      'run',
      '--config',
      'config/vitest.config.ts',
      configPath,
      '--maxWorkers=1'
    ],
    cwd: REPO,
    timeoutMs: 400_000,
    env: {
      ...process.env,
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_REVIEW_CANARY_DIRECTORY: directory,
      ORCA_REVIEW_EXPECT_VIEWER_RESULT: expected,
      ORCA_REVIEW_EXPECTED_SHA256: acceptedSha256()
    }
  })
  const output = `${result.stdout}\n${result.stderr}`
  const match = output.match(/\{"status":"observed".*\}/)
  if (result.code !== 0 || result.timedOut || !match) {
    throw new Error(`probe did not report observations:\n${output.slice(-2000)}`)
  }
  return JSON.parse(match[0])
}

function copyCanary(): string {
  if (!SOURCE) {
    throw new Error('ORCA_REVIEW_CANARY_DIRECTORY is required')
  }
  const db = new DatabaseSync(join(SOURCE, 'kernel.sqlite'), { readOnly: true })
  try {
    const row = db.prepare('SELECT contract_json FROM workflow_review_contracts').get()
    const contract = typeof row?.contract_json === 'string' ? JSON.parse(row.contract_json) : null
    if (
      !contract?.acceptedArtifact ||
      contract.acceptedArtifact.sha256 !== `sha256:${acceptedSha256()}` ||
      !contract.acceptedArtifactAuthority ||
      contract.acceptedArtifactAuthority.executionHostId !== 'local'
    ) {
      throw new Error(
        'Viewer negatives require a real pinned acceptedArtifact + local authority matching the fixed expected hash'
      )
    }
  } finally {
    db.close()
  }
  const dir = mkdtempSync(join(tmpdir(), 'a04-negative-'))
  for (const name of [
    'kernel.sqlite',
    'rooms.sqlite',
    'orchestration.sqlite',
    'review-draft.json'
  ]) {
    cpSync(join(SOURCE, name), join(dir, name))
  }
  try {
    rebindCopyUris(dir)
    const pristine = runProbeAgainst(dir, 'opened')
    if (
      !pristine.sameVersionOpened ||
      probeState(pristine.roomRead) !== 'content' ||
      probeState(pristine.workflowRead) !== 'content'
    ) {
      throw new Error(
        'Pristine isolated copy must actually open before perturbing it for a refusal test'
      )
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
  return dir
}

// Scope note: these are whole-app negatives for the cases the UI can actually be driven into by
// breaking the bytes on disk (drift, missing, replaced-with-a-different-valid-file). Identity-level
// refusals — an accepted ref that resolves to no producer, or a recorded hash that disagrees with the
// pinned snapshot — are asserted as unit tests on readWorkflowReviewAcceptedArtifact, where the exact
// condition can be constructed without corrupting the run bindings the app needs to render.

/** Point every recorded occurrence of the copy's file URI at a different path (outside-root negative). */
function rebindCopyUrisTo(directory: string, movedPath: string): void {
  const fromUri = pathToFileURL(join(directory, 'review-draft.json')).href
  const toUri = pathToFileURL(movedPath).href
  const fromPath = join(directory, 'review-draft.json')
  for (const name of ['kernel.sqlite', 'orchestration.sqlite', 'rooms.sqlite']) {
    rebindEveryTextColumn(join(directory, name), (value) =>
      value.split(fromUri).join(toUri).split(fromPath).join(movedPath)
    )
  }
}

/** Replace the pinned execution host id string (host-untrusted negative). */
function rebindExecutionHost(directory: string, hostId: string): void {
  for (const name of ['kernel.sqlite', 'orchestration.sqlite', 'rooms.sqlite']) {
    rebindEveryTextColumn(join(directory, name), (value) =>
      value.replace(/"executionHostId":\s*"local"/g, `"executionHostId":"${hostId}"`)
    )
  }
}

/** Applies a per-text-column rewrite to every table of one copied DB. */
function rebindEveryTextColumn(path: string, rewrite: (value: string) => string): void {
  const db = new DatabaseSync(path)
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
    for (const { name: table } of tables) {
      if (typeof table !== 'string') {
        throw new Error('SQLite table name must be text')
      }
      const columns = db.prepare(`PRAGMA table_info(${table})`).all()
      for (const { name: column, type } of columns) {
        if (typeof column !== 'string' || typeof type !== 'string') {
          throw new Error('SQLite column metadata must be text')
        }
        if (!/TEXT|CHAR|CLOB/i.test(type)) {
          continue
        }
        const rows = db.prepare(`SELECT rowid, "${column}" AS value FROM "${table}"`).all()
        for (const row of rows) {
          if (typeof row.value !== 'string') {
            continue
          }
          const next = rewrite(row.value)
          if (next !== row.value) {
            db.prepare(`UPDATE "${table}" SET "${column}" = ? WHERE rowid = ?`).run(next, row.rowid)
          }
        }
      }
    }
  } finally {
    db.close()
  }
}

describe.skipIf(!realUi)(
  'A04 accepted-artifact viewer negatives (UI refusal of the copied file)',
  () => {
    it('does not open or match when the copied file bytes drifted from the accepted hash', () => {
      const dir = copyCanary()
      try {
        appendFileSync(join(dir, 'review-draft.json'), '\n')
        const observed = runProbeAgainst(dir)
        // The app resolves the COPY's file (URIs rebound), so the viewer must refuse it: a refusal
        // state, no content shown, and no same-version match.
        expect(observed.sameVersionIdentityMatched).toBe(false)
        expect(observed.sameVersionOpened).toBe(false)
        expect(probeState(observed.roomRead)).toBe('refused')
        expect(probeState(observed.workflowRead)).toBe('refused')
        expect(probeReason(observed.roomRead)).toBe('artifact_drifted')
        expect(probeReason(observed.workflowRead)).toBe('artifact_drifted')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }, 420_000)

    it('does not open or match when the copied file is missing', () => {
      const dir = copyCanary()
      try {
        rmSync(join(dir, 'review-draft.json'), { force: true })
        const observed = runProbeAgainst(dir)
        expect(observed.sameVersionOpened).toBe(false)
        // A missing file is refused by the viewer, not silently shown.
        expect(probeState(observed.roomRead)).toBe('refused')
        expect(probeState(observed.workflowRead)).toBe('refused')
        expect(probeReason(observed.roomRead)).toBe('artifact_missing')
        expect(probeReason(observed.workflowRead)).toBe('artifact_missing')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }, 420_000)

    it('does not match when the accepted file was replaced by a different valid file', () => {
      const dir = copyCanary()
      try {
        // A different, self-consistent JSON file replaces the accepted one. Its bytes are valid but do
        // not hash to the accepted version, so the viewer must refuse it rather than show a replaced file.
        writeFileSync(join(dir, 'review-draft.json'), '{"title":"replaced","body":"other"}')
        const observed = runProbeAgainst(dir)
        expect(observed.sameVersionOpened).toBe(false)
        expect(observed.sameVersionIdentityMatched).toBe(false)
        expect(probeState(observed.roomRead)).toBe('refused')
        expect(probeState(observed.workflowRead)).toBe('refused')
        expect(probeReason(observed.roomRead)).toBe('artifact_drifted')
        expect(probeReason(observed.workflowRead)).toBe('artifact_drifted')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }, 420_000)
    it('does not open when the accepted file is moved outside its pinned approved root', () => {
      const dir = copyCanary()
      try {
        // The file is present and byte-identical, but rewritten to live in a sibling directory that is
        // NOT the pinned approved root: containment must refuse it, not open a same-bytes file elsewhere.
        const outside = mkdtempSync(join(tmpdir(), 'a04-outside-'))
        const moved = join(outside, 'review-draft.json')
        cpSync(join(dir, 'review-draft.json'), moved)
        rebindCopyUrisTo(dir, moved)
        const observed = runProbeAgainst(dir)
        expect(observed.sameVersionOpened).toBe(false)
        expect(probeState(observed.roomRead)).toBe('refused')
        expect(probeState(observed.workflowRead)).toBe('refused')
        expect(probeReason(observed.roomRead)).toBe('artifact_outside_approved_root')
        expect(probeReason(observed.workflowRead)).toBe('artifact_outside_approved_root')
        rmSync(outside, { recursive: true, force: true })
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }, 420_000)

    it('does not open when the pinned execution host is not trusted', () => {
      const dir = copyCanary()
      try {
        rebindExecutionHost(dir, 'ssh:elsewhere')
        const observed = runProbeAgainst(dir)
        expect(observed.sameVersionOpened).toBe(false)
        expect(probeState(observed.roomRead)).toBe('refused')
        expect(probeState(observed.workflowRead)).toBe('refused')
        expect(probeReason(observed.roomRead)).toBe('artifact_host_untrusted')
        expect(probeReason(observed.workflowRead)).toBe('artifact_host_untrusted')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }, 420_000)
  }
)
