import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getRuntimeMetadataPath } from '../../shared/runtime-bootstrap'
import { PRODUCT_IDENTITY } from '../../shared/product-identity'
import { getDefaultUserDataPath } from './metadata'

let home: string
const base = (): string => join(home, 'Library', 'Application Support')
const writeMetadata = (directory: string): void => {
  const path = getRuntimeMetadataPath(join(base(), directory))
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '{}')
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cli-user-data-'))
  vi.stubEnv('ORCA_USER_DATA_PATH', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

describe('getDefaultUserDataPath', () => {
  it('targets the packaged Agent Studio profile', () => {
    expect(getDefaultUserDataPath('darwin', home)).toBe(join(base(), 'agent-studio'))
  })

  it('falls back to the pre-rename profile only when it alone has a running runtime', () => {
    writeMetadata('orca')
    expect(getDefaultUserDataPath('darwin', home)).toBe(join(base(), 'orca'))
    writeMetadata('agent-studio')
    expect(getDefaultUserDataPath('darwin', home)).toBe(join(base(), 'agent-studio'))
  })

  it('keeps the userData name equal to the package name Electron derives it from', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
    expect(PRODUCT_IDENTITY.userDataDirectoryName).toBe(pkg.name)
  })
})
