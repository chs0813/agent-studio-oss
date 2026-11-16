import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAllDocuments } from 'yaml'

const require = createRequire(import.meta.url)
const updaterRequire = createRequire(require.resolve('electron-updater'))
const { HttpExecutor } = updaterRequire('builder-util-runtime')
const lockPackages = Object.assign(
  {},
  ...parseAllDocuments(readFileSync(new URL('../../pnpm-lock.yaml', import.meta.url), 'utf8')).map(
    (document) => document.toJS()?.packages ?? {}
  )
)

// Why: renderer libraries live in devDependencies; a production-only audit
// misses shipped PDF/diagram code as well as native-build archive extraction.
const fixedVersions = {
  'js-yaml': { 4: '4.3.1' },
  'builder-util-runtime': { 9: '9.7.0' },
  undici: { 6: '6.28.0', 7: '7.29.0' },
  tar: { 7: '7.5.21' },
  'brace-expansion': { 1: '1.1.18', 2: '2.1.4', 5: '5.0.9' },
  'body-parser': { 2: '2.3.0' },
  hono: { 4: '4.12.34' },
  dompurify: { 3: '3.4.13' },
  'fast-uri': { 3: '3.1.5' },
  'app-builder-lib': { 26: '26.15.0' },
  postcss: { 8: '8.5.23' },
  'ip-address': { 10: '10.3.1' },
  mermaid: { 11: '11.16.1' },
  'pdfjs-dist': { 5: '6.2.108', 6: '6.2.108' },
  nanoid: { 3: '3.3.18' },
  '@hono/node-server': { 1: '1.19.15' }
}

function versionNumber(version) {
  const [major, minor, patch] = version.split('.').map(Number)
  return major * 1_000_000 + minor * 1_000 + patch
}

describe('resolved dependency security baseline', () => {
  for (const [name, majors] of Object.entries(fixedVersions)) {
    it(`${name} has no previously vulnerable resolved copy`, () => {
      const copies = Object.keys(lockPackages).filter((key) => key.startsWith(`${name}@`))
      expect(copies.length).toBeGreaterThan(0)
      for (const key of copies) {
        const version = key.slice(name.length + 1).split('(')[0]
        const minimum = majors[version.split('.')[0]]
        if (minimum) {
          expect(versionNumber(version), key).toBeGreaterThanOrEqual(versionNumber(minimum))
        }
      }
    })
  }
})

describe('native build archive consumer', () => {
  it('extracts a bounded headers archive without enabling unsafe paths', async () => {
    const rebuildRequire = createRequire(require.resolve('@electron/rebuild'))
    const gypRequire = createRequire(rebuildRequire.resolve('node-gyp'))
    const tar = gypRequire('tar')
    const root = await mkdtemp(join(tmpdir(), 'studio-security-tar-'))
    try {
      const input = join(root, 'input')
      const output = join(root, 'output')
      await mkdir(input)
      await mkdir(output)
      await writeFile(join(input, 'node.h'), '// synthetic header\n')
      const file = join(root, 'headers.tar.gz')
      await tar.c({ cwd: input, file, gzip: true }, ['node.h'])
      await tar.x({ cwd: output, file, strict: true })
      expect(await readFile(join(output, 'node.h'), 'utf8')).toBe('// synthetic header\n')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('installed updater redirect credential boundary', () => {
  for (const header of ['authorization', 'Authorization', 'aUtHoRiZaTiOn', 'PRIVATE-TOKEN']) {
    it(`strips ${header} across origins`, () => {
      const options = HttpExecutor.prepareRedirectUrlOptions('https://cdn.example.test/release', {
        protocol: 'https:',
        hostname: 'updates.example.test',
        path: '/release',
        headers: { [header]: 'synthetic-test-token', Accept: 'application/json' }
      })
      expect(options.headers[header]).toBeUndefined()
      expect(options.headers.Accept).toBe('application/json')
    })
  }

  it('preserves authentication on same-origin release redirects', () => {
    const options = HttpExecutor.prepareRedirectUrlOptions('https://updates.example.test/v2', {
      protocol: 'https:',
      hostname: 'updates.example.test',
      path: '/v1',
      headers: { Authorization: 'synthetic-test-token' }
    })
    expect(options.headers.Authorization).toBe('synthetic-test-token')
  })

  it('still parses ordinary updater YAML metadata', () => {
    const yaml = updaterRequire('js-yaml')
    const manifest = { version: '1.2.3', files: [{ url: 'app.zip', sha512: 'synthetic' }] }
    expect(yaml.load(yaml.dump(manifest))).toEqual(manifest)
  })
})
