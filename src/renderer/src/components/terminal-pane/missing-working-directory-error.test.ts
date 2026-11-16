import { describe, expect, it } from 'vitest'
import { missingWorkingDirectoryFromTerminalError } from './missing-working-directory-error'

describe('missingWorkingDirectoryFromTerminalError', () => {
  it('extracts the deleted directory from the daemon cwd validation error', () => {
    expect(
      missingWorkingDirectoryFromTerminalError(
        'DaemonProtocolError: Working directory "/private/tmp/claude-501/effort-probe" does not exist. It may have been deleted or is on an unmounted volume (cwd: x).'
      )
    ).toBe('/private/tmp/claude-501/effort-probe')
  })

  it('ignores other terminal errors', () => {
    expect(missingWorkingDirectoryFromTerminalError('Paste failed.')).toBeNull()
    expect(missingWorkingDirectoryFromTerminalError(null)).toBeNull()
  })
})
