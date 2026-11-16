import { describe, expect, it } from 'vitest'
import { fixture } from './easel-native-export-tools.fixture'

describe('image editing native export', () => {
  it('routes photo text defaults and rejects a fabricated quality option at the bound owner', async () => {
    const f = fixture()
    const fields = {
      operation: 'photo-text',
      inputPath: 'source.png',
      outputPath: 'outputs/card.png',
      text: '把事情说清楚'
    }
    expect(
      (await f.tools.execute({ ...f.call, tool: 'easel_image_edit', arguments: fields })).success
    ).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      expect.objectContaining({ ...fields, position: 'bottom', size: 72, padding: 48, fit: '3:4' }),
      expect.stringContaining('path:')
    )
    f.convert.mockClear()
    expect(
      (
        await f.tools.execute({
          ...f.call,
          tool: 'easel_image_edit',
          arguments: { ...fields, quality: 70 }
        })
      ).success
    ).toBe(false)
    expect(f.convert).not.toHaveBeenCalled()
  })
  it('routes original photo layout fields through the same image owner', async () => {
    const f = fixture()
    const fields = {
      operation: 'photo-collage',
      layout: '3',
      inputPaths: ['one.png', 'two.png', 'three.png'],
      outputPath: 'out/photos.png'
    }
    const result = await f.tools.execute({ ...f.call, tool: 'easel_image_edit', arguments: fields })
    expect(result.success).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      expect.objectContaining({ ...fields, width: 900, height: 1200, gap: 12 }),
      expect.stringContaining('path:')
    )
  })
  it('passes validated collage fields to the existing bound execution owner', async () => {
    const f = fixture()
    const fields = {
      operation: 'collage',
      inputPaths: ['one.png', 'two.png'],
      outputPath: 'out/collage.png',
      grid: '2x1'
    }
    const result = await f.tools.execute({ ...f.call, tool: 'easel_image_edit', arguments: fields })
    expect(result.success).toBe(true)
    expect(f.convert).toHaveBeenCalledWith(
      expect.objectContaining(fields),
      expect.stringContaining('path:')
    )
  })
  it.each(['overlay', 'top-bar', 'bottom-bar'] as const)(
    'routes original %s memes through the same owner',
    async (layout) => {
      const f = fixture()
      const fields = {
        operation: 'meme',
        inputPath: 'one.png',
        outputPath: 'out/meme.png',
        layout,
        top: '中文 caption'
      }
      const result = await f.tools.execute({
        ...f.call,
        tool: 'easel_image_edit',
        arguments: fields
      })
      expect(result.success).toBe(true)
      expect(f.convert).toHaveBeenCalledWith(
        expect.objectContaining(fields),
        expect.stringContaining('path:')
      )
    }
  )
  it('rejects invalid operations and owner overrides before conversion', async () => {
    const f = fixture()
    for (const fields of [
      { operation: 'shell', inputPath: 'one.png' },
      { operation: 'thumbnail', inputPath: 'one.png', outputPath: 'out.png', workspace: '/escape' },
      { operation: 'crop', inputPath: 'one.png', outputPath: 'out.png', box: [20, 0, 10, 30] }
    ]) {
      expect(
        (await f.tools.execute({ ...f.call, tool: 'easel_image_edit', arguments: fields })).success
      ).toBe(false)
    }
    expect(f.convert).not.toHaveBeenCalled()
  })
})
