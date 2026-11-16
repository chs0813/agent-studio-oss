import { describe, expect, it } from 'vitest'
import { fixture } from './easel-native-export-tools.fixture'

describe('original paper slides native host entry', () => {
  it('routes original render and read-only audit through the bound owner', async () => {
    const f = fixture()
    for (const args of [
      { mode: 'render', inputPath: 'plan.json', outputDirectory: 'outputs/paper/slides' },
      { mode: 'audit', inputPath: 'plan.json', slidesDirectory: 'outputs/paper/slides' }
    ]) {
      const result = await f.tools.execute({
        ...f.call,
        tool: 'easel_paper_slides',
        arguments: args
      })
      expect(result.success).toBe(true)
      expect(f.convert).toHaveBeenLastCalledWith(
        { operation: 'paperslides.run', ...args },
        expect.stringContaining('path:')
      )
    }
  })

  it('rejects unrelated mode fields and caller host, identity or credential overrides', async () => {
    const f = fixture()
    for (const args of [
      { mode: 'render', inputPath: 'plan.json' },
      { mode: 'validate', inputPath: 'plan.json', outputDirectory: 'outputs/new' },
      {
        mode: 'audit',
        inputPath: 'plan.json',
        slidesDirectory: 'outputs/slides',
        executable: '/tmp/python'
      },
      { mode: 'validate', inputPath: 'plan.json', workspacePath: '/other' },
      { mode: 'validate', inputPath: 'plan.json', apiKey: 'synthetic-denied' }
    ]) {
      expect(
        (await f.tools.execute({ ...f.call, tool: 'easel_paper_slides', arguments: args })).success
      ).toBe(false)
    }
    expect(f.convert).not.toHaveBeenCalled()
  })

  it('retains stale-turn and owner binding guards', async () => {
    const f = fixture()
    const request = {
      ...f.call,
      tool: 'easel_paper_slides',
      arguments: { mode: 'validate', inputPath: 'plan.json' }
    }
    expect((await f.tools.execute({ ...request, isCurrent: () => false })).success).toBe(false)
    expect(
      (await f.tools.execute({ ...request, binding: { ...f.binding, sessionId: 'different' } }))
        .success
    ).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })
})
