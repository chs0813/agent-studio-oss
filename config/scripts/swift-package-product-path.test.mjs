import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { stageSwiftPackageProduct } from './swift-package-product-path.mjs'

describe('stageSwiftPackageProduct', () => {
  it('uses SwiftPM show-bin-path instead of assuming the legacy triple directory', () => {
    const packagePath = mkdtempSync(join(tmpdir(), 'orca-swift-package-'))
    const binPath = join(packagePath, '.build', 'out', 'Products', 'Release')
    const stageDirectory = join(packagePath, '.build', 'orca-universal-inputs')
    const productName = 'orca-computer-use-macos'
    const triple = 'arm64-apple-macosx'
    const calls = []

    try {
      mkdirSync(binPath, { recursive: true })
      writeFileSync(join(binPath, productName), 'arm64-product')

      const stagedPath = stageSwiftPackageProduct({
        packagePath,
        productName,
        triple,
        stageDirectory,
        runBuild: (args) => calls.push(args),
        getBinPath: (args) => {
          calls.push(args)
          return `${binPath}\n`
        },
        copyFile: copyFileSync
      })

      expect(calls).toEqual([
        ['build', '-c', 'release', '--package-path', packagePath, '--triple', triple],
        [
          'build',
          '--show-bin-path',
          '-c',
          'release',
          '--package-path',
          packagePath,
          '--triple',
          triple
        ]
      ])
      expect(stagedPath).toBe(join(stageDirectory, `${productName}-${triple}`))
      expect(readFileSync(stagedPath, 'utf8')).toBe('arm64-product')
    } finally {
      rmSync(packagePath, { recursive: true, force: true })
    }
  })

  it('rejects an empty SwiftPM bin path instead of falling back to a guessed path', () => {
    const packagePath = mkdtempSync(join(tmpdir(), 'orca-swift-package-empty-'))

    try {
      expect(() =>
        stageSwiftPackageProduct({
          packagePath,
          productName: 'orca-computer-use-macos',
          triple: 'arm64-apple-macosx',
          stageDirectory: join(packagePath, 'staged'),
          runBuild: () => undefined,
          getBinPath: () => '  \n',
          copyFile: copyFileSync
        })
      ).toThrow('SwiftPM returned an empty binary path')
    } finally {
      rmSync(packagePath, { recursive: true, force: true })
    }
  })
})
