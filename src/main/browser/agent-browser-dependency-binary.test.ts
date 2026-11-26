import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ensureDependencyBinaryExecutable } from './agent-browser-dependency-binary'

describe('ensureDependencyBinaryExecutable', () => {
  it.skipIf(process.platform === 'win32')('marks a 0644 tarball binary executable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-bin-'))
    try {
      const bin = join(dir, 'agent-browser-test')
      writeFileSync(bin, '#!/bin/sh\n')
      chmodSync(bin, 0o644)

      ensureDependencyBinaryExecutable(bin)

      expect(statSync(bin).mode & 0o111).not.toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
