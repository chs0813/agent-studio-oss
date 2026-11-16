import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'

describe('Shared document export request', () => {
  it('keeps original dimensions and exposes the three original formats', () => {
    for (const format of ['html', 'pdf', 'png']) {
      expect(
        easelContentWriteSchema.parse({
          operation: 'documents.convert',
          inputPath: 'draft.md',
          outputPath: `outputs/draft.${format}`,
          format
        })
      ).toEqual({
        operation: 'documents.convert',
        inputPath: 'draft.md',
        outputPath: `outputs/draft.${format}`,
        format,
        width: 800,
        pageWidth: 760
      })
    }
  })
  it('rejects unknown formats and invalid rendering dimensions before execution', () => {
    for (const fields of [
      { format: 'docx' },
      { width: 0 },
      { width: 800.5 },
      { pageWidth: 4097 },
      { outputPath: '' },
      { installDependencies: true }
    ]) {
      expect(
        easelContentWriteSchema.safeParse({
          operation: 'documents.convert',
          inputPath: 'draft.md',
          outputPath: 'draft.pdf',
          ...fields
        }).success
      ).toBe(false)
    }
  })
})
