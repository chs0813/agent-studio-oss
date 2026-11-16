import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const switches = new Map<string, string>()
vi.mock('electron', () => ({
  app: {
    getPath: () => '/unused',
    commandLine: {
      hasSwitch: (name: string) => switches.has(name),
      appendSwitch: (name: string, value = '') => switches.set(name, value)
    }
  }
}))

import { configureDebugPortFromMarker, readDebugPortMarker } from './debug-port-marker'

let dir: string
beforeEach(() => {
  switches.clear()
  dir = mkdtempSync(join(tmpdir(), 'debug-port-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('debug port marker', () => {
  it('stays closed without a marker', () => {
    configureDebugPortFromMarker(dir)
    expect(switches.size).toBe(0)
  })

  it('opens the default port on loopback for an empty marker', () => {
    writeFileSync(join(dir, 'debug-port'), '')
    configureDebugPortFromMarker(dir)
    expect(switches.get('remote-debugging-port')).toBe('9335')
    expect(switches.get('remote-debugging-address')).toBe('127.0.0.1')
  })

  it('uses the port the marker names and ignores bad values', () => {
    writeFileSync(join(dir, 'debug-port'), '9444\n')
    expect(readDebugPortMarker(dir)).toBe(9444)
    writeFileSync(join(dir, 'debug-port'), 'abc')
    expect(readDebugPortMarker(dir)).toBeNull()
    writeFileSync(join(dir, 'debug-port'), '80')
    expect(readDebugPortMarker(dir)).toBeNull()
  })

  it('leaves a command-line port alone', () => {
    switches.set('remote-debugging-port', '9335')
    writeFileSync(join(dir, 'debug-port'), '9444')
    configureDebugPortFromMarker(dir)
    expect(switches.get('remote-debugging-port')).toBe('9335')
    expect(switches.has('remote-debugging-address')).toBe(false)
  })
})
