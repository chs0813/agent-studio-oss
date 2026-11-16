import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import electronBinary from 'electron'
import { chromium } from 'playwright-core'
import { spawnProcess } from '../../src/shared/child-process/run-process.ts'
import { forceTerminateProcessTree } from '../../src/shared/child-process/process-tree-termination.ts'
import { getOrcaElectronLaunchArgs } from '../../tests/e2e/helpers/electron-launch-args.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { getE2ECompletedOnboardingProfile } from '../../tests/e2e/helpers/e2e-completed-onboarding-profile.ts'
import { reviewCanaryManagedAgent } from './native-workflow-review-canary-support.ts'
import { reviewDeliveryIdentityObservation } from './review-delivery-identity-observation.ts'
import {
  connectHiddenCdp,
  waitForFirstRendererPage,
  dismissAcceptanceOnboarding,
  hashAcceptanceFile
} from './agent-studio-hidden-cdp-acceptance.mjs'

const directory = process.env.ORCA_REVIEW_CANARY_DIRECTORY
if (!directory || process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
  throw new Error('Require ORCA_REVIEW_CANARY_DIRECTORY and ORCA_BACKGROUND_LAUNCH=1')
}
const source = resolve(directory)
const db = new DatabaseSync(join(source, 'kernel.sqlite'), { readOnly: true })
const row = db.prepare('SELECT contract_json FROM workflow_review_contracts').get()
db.close()
if (typeof row?.contract_json !== 'string') {
  throw new Error('Accepted contract missing')
}
const contract = JSON.parse(row.contract_json)
if (contract.status !== 'delivered') {
  throw new Error('Require delivered review data')
}
const profile = mkdtempSync(join(tmpdir(), 'studio-review-ui-'))
const shots = join(profile, 'screenshots')
mkdirSync(shots)
for (const [from, to] of [
  ['kernel.sqlite', 'collaboration-kernel.sqlite'],
  ['rooms.sqlite', 'room-v2.sqlite'],
  ['orchestration.sqlite', 'orchestration.db']
]) {
  cpSync(join(source, from), join(profile, to))
}
const participants = Object.values(contract.participants)
const managedAgentInstances = participants.map((participant) =>
  reviewCanaryManagedAgent({
    id:
      participant.roomBinding?.agentId ?? participant.actorId.replace('studio:managed-agent:', ''),
    system: participant.systemId,
    sessionId: participant.sessionId,
    directory: source
  })
)
writeFileSync(
  join(profile, 'orca-data.json'),
  JSON.stringify({
    ...getE2ECompletedOnboardingProfile(),
    // The roster may be dropped by an acceptance negative; the durable source is never the source of
    // this list, so zeroing it only affects the isolated profile under test.
    managedAgentInstances:
      process.env.ORCA_REVIEW_PROBE_NEGATIVE === 'missing-roster' ? [] : managedAgentInstances
  })
)
const socket = createServer()
await new Promise((done) => socket.listen(0, '127.0.0.1', done))
const address = socket.address()
if (!address || typeof address === 'string') {
  throw new Error('CDP port missing')
}
const port = address.port
await new Promise((done) => socket.close(done))
const { ELECTRON_RUN_AS_NODE: _nodeFlag, ...env } = process.env
const isolation = createElectronHomeIsolation({
  inheritedEnv: env,
  launchEnv: {},
  extraEnv: { ORCA_BACKGROUND_LAUNCH: '1', ORCA_E2E_HEADLESS: '1', NODE_ENV: 'development' },
  userDataDir: profile
})
const child = spawnProcess({
  program: electronBinary,
  args: [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    ...getOrcaElectronLaunchArgs(resolve('out/main/index.js'), false)
  ],
  env: isolation.env,
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: process.platform !== 'win32'
})
let startupErrors = ''
child.stderr.on('data', (data) => {
  startupErrors = (startupErrors + String(data)).slice(-6_000)
})
child.stdout.resume()

/** An external expected identity; this probe does not certify its provenance. */
function acceptedArtifactSha256() {
  const override = process.env.ORCA_REVIEW_EXPECTED_SHA256
  return override ? override.replace(/^sha256:/, '') : null
}

const fixtureOrigin = join(source, 'fixture-origin.json')
export const observations = {
  evidenceKind: existsSync(fixtureOrigin)
    ? JSON.parse(readFileSync(fixtureOrigin, 'utf8')).evidenceKind
    : 'external-delivered-data',
  profile,
  source,
  workflowRunId: contract.workflowRunId,
  contractStatus: contract.status,
  acceptedDraftRefId: contract.acceptedDraftRefId,
  deliveryRefId: contract.deliveryRefId,
  expectedHashSource: 'runner-environment',
  expectedArtifactSha256: acceptedArtifactSha256(),
  roomArtifactControl: false,
  workflowArtifactControl: false,
  roomRead: null,
  workflowRead: null,
  rendererText: '',
  sameVersionOpened: false,
  sameVersionIdentityMatched: false,
  openVerification: 'not-performed',
  diskEvidenceRole: 'canary-file-not-viewer-read',
  roomSha256: null,
  workflowSha256: null,
  diskSha256: null,
  sameVersionDetail: {
    roomMatchesAccepted: false,
    workflowMatchesAccepted: false,
    diskMatchesAccepted: false
  }
}
/**
 * Clicks the in-app "View content" control and captures what the viewer actually shows.
 *
 * Why this is the only thing that can back an "opened" claim: comparing hashes proves two values are
 * equal, not that the application opened the accepted version. This drives the real control and
 * records the rendered content (or the refusal), so the observation is about what a user would see.
 */
async function readContentViewer(page, fail) {
  const control = page.locator('[data-review-delivery-control]')
  if ((await control.count()) === 0) {
    return { state: 'no-control' }
  }
  const viewButton = control.getByRole('button', { name: /^(View content|查看内容)$/ })
  if ((await viewButton.count()) === 0) {
    return { state: 'no-viewer' }
  }
  await viewButton.first().click({ timeout: 30_000 })
  await page
    .locator('[data-review-delivery-content], [data-review-delivery-content-refused]')
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
    .catch(() => fail('viewer produced no content or refusal after click'))
  const content = page.locator('[data-review-delivery-content]')
  if ((await content.count()) > 0) {
    return {
      state: 'content',
      text: await content.first().innerText(),
      content: await content.first().locator('[data-review-delivery-content-body]').textContent()
    }
  }
  const refused = page.locator('[data-review-delivery-content-refused]')
  if ((await refused.count()) > 0) {
    return {
      state: 'refused',
      text: await refused.first().innerText(),
      reason: await refused.first().getAttribute('data-review-delivery-refusal-reason')
    }
  }
  return { state: 'no-result' }
}

let browser
let page
const fail = (message) => {
  throw new Error(message)
}
try {
  browser = await connectHiddenCdp({ chromium, port, fail })
  page = await waitForFirstRendererPage({ browser, fail })
  await page.waitForFunction(() => Boolean(window.api?.roomV2 && window.api?.workflow), null, {
    timeout: 30_000
  })
  await dismissAcceptanceOnboarding({ page, fail })
  await page
    .getByRole('button', { name: /^(Rooms|群聊|协作 Room)$/ })
    .first()
    .click()
  await page
    .getByText('Isolated three-role review canary', { exact: true })
    .first()
    .click({ timeout: 30_000 })
  await page.locator('[data-room-v2-timeline]').waitFor({ state: 'visible' })
  observations.roomArtifactControl =
    (await page
      .locator('[data-review-delivery-control]')
      .getByRole('button', { name: /^(Open artifact|Show artifact|打开产物|显示产物|查看产物)$/ })
      .count()) > 0
  observations.roomAcceptedReferenceVisible = (await page.locator('body').innerText()).includes(
    contract.acceptedDraftRefId
  )
  observations.roomSha256 = await page
    .locator('[data-review-delivery-control] [data-review-delivery-sha256-value]')
    .first()
    .getAttribute('data-review-delivery-sha256-value')
    .catch(() => null)
  observations.roomRead = await readContentViewer(page, fail)
  await page.screenshot({ path: join(shots, 'room.png') })
  await page
    .getByRole('button', { name: /^(Workflow|工作流)$/ })
    .first()
    .click()
  await page
    .locator(`[data-workflow-run-id="${contract.workflowRunId}"]`)
    .click({ timeout: 30_000 })
  observations.workflowArtifactControl =
    (await page
      .locator('[data-review-delivery-control]')
      .getByRole('button', { name: /^(Open artifact|Show artifact|打开产物|显示产物|查看产物)$/ })
      .count()) > 0
  observations.workflowSha256 = await page
    .locator('[data-review-delivery-control] [data-review-delivery-sha256-value]')
    .first()
    .getAttribute('data-review-delivery-sha256-value')
    .catch(() => null)
  observations.workflowRead = await readContentViewer(page, fail)
  await page.screenshot({ path: join(shots, 'workflow.png') })
  observations.diskSha256 = await hashAcceptanceFile(join(source, 'review-draft.json'))
    .then((digest) => `sha256:${digest}`)
    .catch(() => null)
  // Mark each surface's read as accepted only when the viewer actually rendered content whose bytes
  // hash to the accepted version. The probe reads the file itself to confirm the content it saw is the
  // accepted version's content, not merely that a panel appeared.
  const acceptedDigest = observations.expectedArtifactSha256
  const evaluatedReads = {}
  for (const [surface, readValue] of [
    ['roomRead', observations.roomRead],
    ['workflowRead', observations.workflowRead]
  ]) {
    if (readValue && readValue.state === 'content' && acceptedDigest) {
      const content = typeof readValue.content === 'string' ? readValue.content : null
      const contentSha256 =
        content === null ? null : createHash('sha256').update(content, 'utf8').digest('hex')
      evaluatedReads[surface] = {
        state: 'content',
        accepted: contentSha256 === acceptedDigest,
        content: content ?? undefined,
        contentSha256,
        // Keep the viewed text (bounded) as the actual evidence of what the app rendered.
        text: String(readValue.text ?? '').slice(0, 2000)
      }
    } else {
      evaluatedReads[surface] = readValue ?? { state: 'none' }
    }
  }
  observations.roomRead = evaluatedReads.roomRead
  observations.workflowRead = evaluatedReads.workflowRead
  observations.diskEvidenceRole = 'independent-canary-file-check'
  Object.assign(observations, reviewDeliveryIdentityObservation(observations))
  observations.workflowDetail = await page.evaluate(
    (runId) => window.api.workflow.getDetail(runId),
    contract.workflowRunId
  )
  console.log(JSON.stringify({ status: 'observed', ...observations }))
} catch (error) {
  observations.rendererText = page
    ? (
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(0, 2000)
    : ''
  observations.error = error instanceof Error ? error.message : 'UI probe failed'
  observations.startupErrors = startupErrors
    .split('\n')
    .filter((line) => /Error|Cannot find|NODE_MODULE_VERSION|ERR_/i.test(line))
    .map((line) => line.replace(/[\w.-]+@[\w.-]+/g, '[redacted-email]'))
  console.error(JSON.stringify({ status: 'failed', ...observations }))
  process.exitCode = 1
} finally {
  writeFileSync(join(profile, 'ui-observations.json'), JSON.stringify(observations, null, 2))
  await browser?.close()
  child.kill()
  if (child.exitCode === null && child.signalCode === null) {
    await forceTerminateProcessTree(child)
  }
}
