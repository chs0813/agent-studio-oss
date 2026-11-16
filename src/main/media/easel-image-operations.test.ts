import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { createEaselImageOperations, type ImageExecutionContext } from './easel-image-operations'

vi.mock('../../shared/child-process/run-process', () => ({ runProcess: vi.fn() }))

const result = {
  module: 'easel.image_ops',
  moduleHash: 'a'.repeat(64),
  path: 'output.png',
  width: 80,
  height: 40,
  format: 'PNG',
  mediaType: 'image/png',
  byteLength: 200,
  sha256: `sha256:${'b'.repeat(64)}`,
  generated: true
}
const request = {
  operation: 'resize',
  inputPath: 'input.png',
  outputPath: 'output.png',
  width: 80,
  keepRatio: true,
  quality: 90
} as const

beforeEach(() => {
  vi.mocked(runProcess).mockReset()
})

function service(context: ImageExecutionContext | null) {
  return createEaselImageOperations({
    bundleRoot: '/bundled/easel',
    resolveContext: async () => context,
    python: 'python-test'
  })
}

describe('Easel image execution boundary', () => {
  it('passes the host-bound execution workspace to the existing resolver', async () => {
    const resolveContext = vi
      .fn()
      .mockResolvedValue({ path: '/workspace', executionHostId: 'local' })
    vi.mocked(runProcess).mockResolvedValue({
      code: 0,
      signal: null,
      stdout: JSON.stringify(result),
      stderr: '',
      timedOut: false
    })
    const execute = createEaselImageOperations({
      bundleRoot: '/bundled/easel',
      resolveContext,
      python: 'python-test'
    })
    await execute(request, 'path:bound-agent')
    expect(resolveContext).toHaveBeenCalledWith('path:bound-agent')
  })

  it('pins the workspace and calls the one shared module with structured stdin', async () => {
    vi.mocked(runProcess).mockResolvedValue({
      code: 0,
      signal: null,
      stdout: JSON.stringify(result),
      stderr: '',
      timedOut: false
    })
    await expect(
      service({ path: '/workspace', executionHostId: 'local' })(request)
    ).resolves.toEqual(result)
    expect(runProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        program: 'python-test',
        cwd: '/workspace',
        input: JSON.stringify(request),
        terminationBarrier: true
      })
    )
  })

  it.each(['ssh:server', 'runtime:server'] as const)(
    'never processes %s paths on this client',
    async (executionHostId) => {
      await expect(
        service({ path: '/remote/workspace', executionHostId })(request)
      ).rejects.toThrow('no local fallback')
      expect(runProcess).not.toHaveBeenCalled()
    }
  )

  it('requires a resolved execution workspace', async () => {
    await expect(service(null)(request)).rejects.toThrow('Select an execution workspace')
    expect(runProcess).not.toHaveBeenCalled()
  })

  it('surfaces real missing dependency diagnostics and never reports a generated file', async () => {
    vi.mocked(runProcess).mockResolvedValue({
      code: 3,
      signal: null,
      stdout: '',
      stderr: 'Pillow is not installed on this host',
      timedOut: false
    })
    await expect(
      service({ path: '/workspace', executionHostId: 'local' })(request)
    ).rejects.toThrow('Pillow is not installed')
  })

  it('rejects incomplete or corrupted successful responses', async () => {
    vi.mocked(runProcess).mockResolvedValue({
      code: 0,
      signal: null,
      stdout: JSON.stringify({ ...result, width: 0 }),
      stderr: '',
      timedOut: false
    })
    await expect(
      service({ path: '/workspace', executionHostId: 'local' })(request)
    ).rejects.toThrow()
  })
})
