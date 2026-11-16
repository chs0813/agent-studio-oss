import { describe, expect, it } from 'vitest'
import { fixture } from './easel-native-export-tools.fixture'

describe('original chart native tool', () => {
  it('binds the existing owner and refuses model-selected transport or execution fields', async () => {
    const f = fixture()
    expect(f.tools.definitions.some((tool) => tool.name === 'easel_chart_render')).toBe(true)
    const fields = { inputPath: 'chart.json', outputPath: 'outputs/chart.png' }
    expect(
      (await f.tools.execute({ ...f.call, tool: 'easel_chart_render', arguments: fields })).success
    ).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      { ...fields, operation: 'charts.render' },
      `path:${f.agent.workspacePath}`
    )
    for (const added of [
      { endpoint: 'https://other.example' },
      { workspace: '/other' },
      { credential: 'secret' }
    ]) {
      expect(
        (
          await f.tools.execute({
            ...f.call,
            tool: 'easel_chart_render',
            arguments: { ...fields, ...added }
          })
        ).success
      ).toBe(false)
    }
  })
})
