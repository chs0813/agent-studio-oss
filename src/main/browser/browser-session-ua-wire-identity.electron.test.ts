import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { build as buildVite } from 'vite'
import {
  LOCAL_HTTPS_TEST_CERTIFICATE,
  LOCAL_HTTPS_TEST_PRIVATE_KEY
} from './browser-local-https-test-certificate'

// Why this runs a real Electron: sites that hold a transplanted session re-check the browser
// identity that minted it, and an `Orca/x.y.z … Electron/x.y.z` UA is not one any browser sends —
// LinkedIn and x.com revoked live sessions over it (STA-7147). The header layer is the only place
// that identity can be proven, and the vm-based unit tests cannot see Chromium's header emission
// at all. Every clean-mode partition must therefore strip the Electron and app tokens on the
// wire for ordinary hosts and present the engine's stock identity on Google's sign-in hosts only
// (Google rejects any identity that contradicts the Chromium engine). This focused revocation fix
// does not claim full Chrome fingerprint parity; native mode remains the fallback for sites that
// reject the cleaned identity, including some Turnstile deployments.

const electronBinary = createRequire(import.meta.url)('electron') as string
const fixtureRoots: string[] = []

afterAll(() => {
  for (const root of fixtureRoots) {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

// Retry once when Electron startup times out before `ready`; keep later failures fatal.
const FIXTURE_LAUNCH_ATTEMPTS = 2

type CapturedRequest = {
  url: string
  userAgent: string | null
  clientHints: Record<string, string>
}

type UserAgentBrand = {
  brand: string
  version: string
}

type NavigatorUserAgentData = {
  brands: UserAgentBrand[]
  highEntropy: Record<string, unknown> & { fullVersionList?: UserAgentBrand[] }
}

type FixtureResult = {
  rawUserAgent: string
  sessionUserAgent: string
  navigatorUserAgent: string
  navigatorUserAgentData: NavigatorUserAgentData | null
  authCdp: {
    expectedUserAgent: string
    navigatorUserAgent: string
    navigatorUserAgentData: NavigatorUserAgentData | null
  }
  requests: CapturedRequest[]
}

function neverReachedElectronReady(fixtureResult: string): boolean {
  try {
    return (JSON.parse(fixtureResult) as { step?: string }).step === 'timed out after starting'
  } catch {
    return false
  }
}

function buildFixtureMain(
  modulePath: string,
  viewportModulePath: string,
  resultPath: string
): string {
  return `
const { app, BrowserWindow, session } = require('electron')
const { createServer } = require('node:https')
const { writeFileSync } = require('node:fs')
const { cleanElectronUserAgent, setupGoogleAuthUserAgentOverride } = require(${JSON.stringify(modulePath)})
const { buildViewportUserAgentOverride } = require(${JSON.stringify(viewportModulePath)})
const resultPath = ${JSON.stringify(resultPath)}
// Why: production's UA carries an app token ("Orca/1.4.198") between the engine comment and
// Chrome/, and an unnamed fixture emits none — which would leave half of cleanElectronUserAgent
// unexercised while the test still passed.
app.setName('OrcaWireIdentityFixture')
let currentStep = 'starting'
const mark = (step) => {
  currentStep = step
  writeFileSync(resultPath, JSON.stringify({ step }))
}

async function run() {
  const timeout = setTimeout(() => {
    writeFileSync(resultPath, JSON.stringify({ step: 'timed out after ' + currentStep }))
    app.exit(1)
  }, 15000)
  await app.whenReady()
  mark('ready')
  const partition = 'persist:wire-identity-test'
  const sess = session.fromPartition(partition)
  // Mirrors installBrowserSessionPartitionPolicies for a non-native profile.
  const rawUserAgent = sess.getUserAgent()
  const cleanUa = cleanElectronUserAgent(rawUserAgent)
  sess.setUserAgent(cleanUa)
  setupGoogleAuthUserAgentOverride(sess)
  mark('clean identity installed')

  sess.setCertificateVerifyProc((_request, callback) => callback(0))
  const requests = []
  sess.webRequest.onSendHeaders({ urls: ['https://*/*'] }, (details) => {
    const headers = details.requestHeaders || {}
    const uaKey = Object.keys(headers).find((key) => key.toLowerCase() === 'user-agent')
    const clientHints = {}
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase().startsWith('sec-ch-ua')) {
        clientHints[key.toLowerCase()] = value
      }
    }
    requests.push({
      url: details.url,
      userAgent: uaKey ? headers[uaKey] : null,
      clientHints
    })
  })

  const server = createServer(
    {
      cert: ${JSON.stringify(LOCAL_HTTPS_TEST_CERTIFICATE)},
      key: ${JSON.stringify(LOCAL_HTTPS_TEST_PRIVATE_KEY)}
    },
    (_request, response) => {
      response.setHeader('Accept-CH', 'Sec-CH-UA-Full-Version-List')
      response.end('<!doctype html><title>identity</title>')
    }
  )
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const origin = 'https://127.0.0.1:' + server.address().port
  const window = new BrowserWindow({ show: false, webPreferences: { partition } })
  mark('window created')
  let navigatorUserAgent
  let navigatorUserAgentData
  const authCdp = {}
  const readUserAgentData = () =>
    window.webContents.executeJavaScript(
      "(async () => { const data = navigator.userAgentData; return data ? { brands: data.brands, highEntropy: await data.getHighEntropyValues(['fullVersionList', 'platform', 'platformVersion', 'architecture', 'bitness', 'model', 'wow64', 'uaFullVersion']) } : null })()"
    )
  try {
    await window.loadURL(origin + '/')
    navigatorUserAgent = await window.webContents.executeJavaScript('navigator.userAgent')
    navigatorUserAgentData = await readUserAgentData()
    await window.webContents.executeJavaScript(
      'fetch("/hints").then((response) => response.text())'
    )
    // The mail.google.com → accounts.google.com redirect retargets the identity over CDP. Install
    // exactly what production sends for an auth URL, then read what the page sees under it.
    const override = buildViewportUserAgentOverride({
      url: 'https://accounts.google.com/v3/signin/identifier',
      mobile: false,
      baseUserAgent: cleanUa
    })
    authCdp.expectedUserAgent = override.userAgent
    window.webContents.debugger.attach('1.3')
    await window.webContents.debugger.sendCommand('Emulation.setUserAgentOverride', override)
    await window.loadURL(origin + '/cdp')
    authCdp.navigatorUserAgent = await window.webContents.executeJavaScript('navigator.userAgent')
    authCdp.navigatorUserAgentData = await readUserAgentData()
    await window.webContents.executeJavaScript(
      'fetch("/cdp-hints").then((response) => response.text())'
    )
    await window.webContents.debugger.sendCommand('Emulation.setUserAgentOverride', { userAgent: '' })
    window.webContents.debugger.detach()
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }

  // Dispatch a real auth-host request without allowing it to reach the Internet.
  await sess.setProxy({ proxyRules: 'http://127.0.0.1:9', proxyBypassRules: '<-loopback>' })
  await window.loadURL('https://accounts.google.com/v3/signin/identifier').catch(() => {})
  mark('navigations attempted')
  clearTimeout(timeout)
  writeFileSync(resultPath, JSON.stringify({
    rawUserAgent,
    sessionUserAgent: sess.getUserAgent(),
    navigatorUserAgent,
    navigatorUserAgentData,
    authCdp,
    requests
  }))
  window.destroy()
  app.exit(0)
}

run().catch((error) => {
  writeFileSync(resultPath, JSON.stringify({ step: currentStep, error: String(error?.stack || error) }))
  app.exit(1)
})
`
}

async function runFixture(): Promise<FixtureResult> {
  const root = mkdtempSync(join(tmpdir(), 'orca-wire-identity-'))
  fixtureRoots.push(root)
  const modulePath = join(root, 'browser-session-ua.cjs')
  const viewportModulePath = join(root, 'browser-viewport-user-agent.cjs')
  const resultPath = join(root, 'result.json')
  const fixturePath = join(root, 'main.cjs')
  await buildVite({
    configFile: false,
    logLevel: 'silent',
    build: {
      emptyOutDir: false,
      lib: {
        entry: {
          'browser-session-ua': join(process.cwd(), 'src/main/browser/browser-session-ua.ts'),
          'browser-viewport-user-agent': join(
            process.cwd(),
            'src/main/browser/browser-viewport-user-agent.ts'
          )
        },
        formats: ['cjs'],
        fileName: (_format, entryName) => `${entryName}.cjs`
      },
      outDir: root,
      target: 'node20',
      rollupOptions: { external: ['electron', /^node:/] }
    }
  })
  writeFileSync(fixturePath, buildFixtureMain(modulePath, viewportModulePath, resultPath))
  const { ELECTRON_RUN_AS_NODE: _electronRunAsNode, ...env } = process.env
  const executable = process.platform === 'linux' ? 'xvfb-run' : electronBinary
  for (let attempt = 1; ; attempt += 1) {
    rmSync(resultPath, { force: true })
    // Why a fresh profile per attempt: a launch that never reached `ready` may have left the
    // Chromium profile mid-initialization, and reusing it would bias the retry.
    const electronArgs = [fixturePath, `--user-data-dir=${join(root, `profile-${attempt}`)}`]
    const run = spawnSync(
      executable,
      process.platform === 'linux'
        ? ['--auto-servernum', electronBinary, ...electronArgs, '--no-sandbox']
        : electronArgs,
      { encoding: 'utf8', env, timeout: 60_000 }
    )
    const fixtureResult = existsSync(resultPath) ? readFileSync(resultPath, 'utf8') : 'no result'
    if (attempt < FIXTURE_LAUNCH_ATTEMPTS && neverReachedElectronReady(fixtureResult)) {
      continue
    }
    expect(run.error).toBeUndefined()
    expect(run.status, `${fixtureResult}\n${run.stdout}\n${run.stderr}`).toBe(0)
    return JSON.parse(fixtureResult) as FixtureResult
  }
}

function parseClientHintBrands(value: string): UserAgentBrand[] {
  return [...value.matchAll(/"([^"]+)";v="([^"]+)"/g)].map((match) => ({
    brand: match[1],
    version: match[2]
  }))
}

describe('browser session wire identity under Electron', () => {
  it("strips the Electron and app tokens for ordinary hosts and sends the engine's stock identity to Google auth hosts", async () => {
    const result = await runFixture()

    // Presence precondition: the raw identity really does carry the tokens, so the absence
    // assertions below cannot pass vacuously on an empty or already-clean UA.
    expect(result.rawUserAgent).toMatch(/ Electron\/\d/)
    expect(result.rawUserAgent).toMatch(/\(KHTML, like Gecko\) \S+ Chrome\//)

    // The whole point of STA-7147: nothing between the engine comment and Chrome/, and no
    // Electron token anywhere — the shape a real Chrome sends.
    expect(result.sessionUserAgent).not.toContain('Electron/')
    expect(result.sessionUserAgent).toMatch(/\(KHTML, like Gecko\) Chrome\/[\d.]+ Safari\/537\.36$/)

    const ordinary = result.requests.find((request) => request.url.endsWith('/hints'))
    expect(ordinary, JSON.stringify(result.requests)).toBeDefined()
    expect(ordinary?.userAgent).toBe(result.sessionUserAgent)
    expect(result.navigatorUserAgent).toBe(result.sessionUserAgent)
    expect(result.navigatorUserAgentData).not.toBeNull()

    // Chromium owns both client-hint surfaces. Rewriting only the request headers would make this
    // comparison fail while leaving the legacy UA assertions above green.
    const wireBrands = parseClientHintBrands(ordinary?.clientHints['sec-ch-ua'] ?? '')
    expect(wireBrands).toEqual(result.navigatorUserAgentData?.brands)
    expect(wireBrands.some(({ brand }) => /Electron|Orca/i.test(brand))).toBe(false)
    const chromeMajor = result.sessionUserAgent.match(/Chrome\/(\d+)/)?.[1]
    expect(wireBrands.find(({ brand }) => brand === 'Chromium')?.version).toBe(chromeMajor)

    const fullVersionList = ordinary?.clientHints['sec-ch-ua-full-version-list']
    if (fullVersionList) {
      expect(parseClientHintBrands(fullVersionList)).toEqual(
        result.navigatorUserAgentData?.highEntropy.fullVersionList
      )
    }

    const auth = result.requests.find((request) =>
      request.url.startsWith('https://accounts.google.com/')
    )
    expect(auth, JSON.stringify(result.requests)).toBeDefined()
    // Google rejects identities that contradict the Chromium engine: the sign-in host gets the
    // stock UA. (Chromium does not surface navigation client hints to onSendHeaders, so the
    // hint half is proven on the CDP subresource below and by the handler's unit tests.)
    expect(auth?.userAgent).toBe(result.rawUserAgent)

    // Drift guard for the CDP path: the synthesized metadata must equal what Chromium itself
    // publishes, or navigator.userAgentData on the auth page would disagree with a real Chromium.
    expect(result.authCdp.expectedUserAgent).toBe(result.rawUserAgent)
    expect(result.authCdp.navigatorUserAgent).toBe(result.rawUserAgent)
    expect(result.authCdp.navigatorUserAgentData).toEqual(result.navigatorUserAgentData)
    const cdpHints = result.requests.find((request) => request.url.endsWith('/cdp-hints'))
    expect(cdpHints, JSON.stringify(result.requests)).toBeDefined()
    expect(cdpHints?.clientHints).toEqual(ordinary?.clientHints)
  })
})
