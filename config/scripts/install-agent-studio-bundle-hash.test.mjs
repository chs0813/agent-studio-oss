import { afterEach, expect, it } from 'vitest'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertMacAppBundleHash, hashMacAppBundle } from './install-agent-studio-artifact.mjs'
const roots = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))
it.skipIf(process.platform === 'win32')(
  'freezes unpacked files, framework content, permissions and symbolic link targets',
  () => {
    const app = mkdtempSync(join(tmpdir(), 'studio bundle '))
    roots.push(app)
    mkdirSync(join(app, 'Contents/Resources/app.asar.unpacked'), { recursive: true })
    mkdirSync(join(app, 'Contents/Frameworks'), { recursive: true })
    writeFileSync(join(app, 'Contents/Resources/app.asar'), 'unchanged archive')
    const native = join(app, 'Contents/Resources/app.asar.unpacked/addon.node')
    writeFileSync(native, 'native version 1')
    const initial = hashMacAppBundle(app)
    writeFileSync(native, 'native version 2')
    expect(hashMacAppBundle(app)).not.toBe(initial)
    expect(() => assertMacAppBundleHash(app, initial)).toThrow()
    const unpacked = hashMacAppBundle(app)
    expect(() => assertMacAppBundleHash(app, unpacked)).not.toThrow()
    expect(() => assertMacAppBundleHash(app, 'invalid')).toThrow()
    const library = join(app, 'Contents/Frameworks/runtime')
    writeFileSync(library, 'framework')
    expect(hashMacAppBundle(app)).not.toBe(unpacked)
    chmodSync(library, 0o644)
    const ordinary = hashMacAppBundle(app)
    chmodSync(library, 0o755)
    expect(hashMacAppBundle(app)).not.toBe(ordinary)
    const link = join(app, 'Contents/Frameworks/Current')
    symlinkSync('runtime', link)
    const linked = hashMacAppBundle(app)
    unlinkSync(link)
    symlinkSync('../Resources/app.asar', link)
    expect(hashMacAppBundle(app)).not.toBe(linked)
    expect(hashMacAppBundle(app)).toBe(hashMacAppBundle(app))
  }
)
