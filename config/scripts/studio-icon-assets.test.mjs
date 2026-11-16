import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { PNG } from 'pngjs'

const root = join(import.meta.dirname, '..', '..')
const read = (path) => readFileSync(join(root, path))
const require = createRequire(import.meta.url)

describe('approved Studio icon assets', () => {
  it('uses full-canvas artwork for Windows/Linux and the approved macOS safe area', () => {
    const full = PNG.sync.read(read('resources/icon.png'))
    const mac = PNG.sync.read(read('resources/app-icons/studio-dark.png'))
    expect([full.width, full.height, mac.width, mac.height]).toEqual([1024, 1024, 1024, 1024])
    const pixel = (image, x, y) => [
      ...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)
    ]
    expect(pixel(full, 0, 512)).toEqual([36, 52, 95, 255])
    expect(pixel(mac, 0, 512)[3]).toBe(0)
    expect(pixel(mac, 100, 512)).toEqual([36, 52, 95, 255])
    expect(pixel(PNG.sync.read(read('resources/icon-dev.png')), 512, 347)).toEqual([
      242, 163, 58, 255
    ])
  })
  it('ships a valid macOS container, multi-frame Windows icon and Linux PNG set', () => {
    const icns = read('resources/build/icon.icns')
    expect(icns.toString('ascii', 0, 4)).toBe('icns')
    expect(icns.readUInt32BE(4)).toBe(icns.length)
    const ico = read('resources/build/icon.ico')
    expect(ico.readUInt16LE(2)).toBe(1)
    expect(ico.readUInt16LE(4)).toBe(6)
    const config = require('../electron-builder.config.cjs')
    expect(config.mac.icon).toBe('resources/build/icon.icns')
    expect(config.win.icon).toBe('resources/build/icon.ico')
    expect(config.linux.icon).toBe('resources/build/icons')
    for (const file of readdirSync(join(root, config.linux.icon))) {
      const image = PNG.sync.read(read(`${config.linux.icon}/${file}`))
      expect(file).toBe(`${image.width}x${image.height}.png`)
    }
  })
  it('ships sharp monochrome tray representations and only live Icon Composer layers', () => {
    for (const [suffix, size] of [
      ['', 22],
      ['@2x', 44]
    ]) {
      const image = PNG.sync.read(read(`resources/tray/studio-menu-barTemplate${suffix}.png`))
      expect([image.width, image.height]).toEqual([size, size])
      let ink = 0
      for (let offset = 0; offset < image.data.length; offset += 4) {
        if (image.data[offset + 3]) {
          ink++
          expect([...image.data.subarray(offset, offset + 3)]).toEqual([0, 0, 0])
        }
      }
      expect(ink).toBeGreaterThan(20)
    }
    const project = JSON.parse(read('resources/icon-source/icon.icon/icon.json'))
    for (const group of project.groups) {
      for (const layer of group.layers) {
        expect(
          existsSync(join(root, 'resources/icon-source/icon.icon/Assets', layer['image-name']))
        ).toBe(true)
      }
    }
    for (const path of [
      'resources/app-icons/orca-blue.png',
      'resources/app-icons/orca-watercolor.png',
      'resources/tray/orca-menu-barTemplate.png'
    ]) {
      expect(existsSync(join(root, path))).toBe(false)
    }
  })
})
