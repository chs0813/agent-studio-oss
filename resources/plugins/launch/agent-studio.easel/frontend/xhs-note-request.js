import { easelXhsNoteWriteSchema } from '../../../../../src/shared/media/easel-xhs-note.ts'
import { element } from './panel-bridge.js'

export function xhsNoteRequest() {
  const text = (id) => element(id).value.trim()
  const mode = text('xh-mode')
  if (mode === 'materials') {
    return easelXhsNoteWriteSchema.parse({
      operation: 'xhs.run',
      mode,
      materialPaths: text('xh-material-paths')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      ...(text('xh-frames') ? { framesPerVideo: Number(text('xh-frames')) } : {})
    })
  }
  if (mode === 'prepare') {
    const input = text('xh-brief')
    if (!input) {
      throw new Error('请说明主题、读者和核心观点 · Describe topic, reader and key points')
    }
    return { operation: 'skills.prepare', name: 'xhs-note-creator', input }
  }
  const slots =
    mode === 'bundle' && text('xh-card-images')
      ? text('xh-card-images')
          .split('\n')
          .map((line) => (line.trim() === 'HTML' ? null : line.trim()))
      : undefined
  const needsHtml = slots === undefined || slots.includes(null)
  return easelXhsNoteWriteSchema.parse({
    operation: 'xhs.run',
    mode,
    metaPath: text('xh-meta'),
    draftPath: text('xh-draft'),
    ...(mode === 'bundle'
      ? {
          ...(needsHtml ? { inputPath: text('xh-html'), style: text('xh-style') } : {}),
          ...(slots ? { cardImagePaths: slots } : {}),
          topic: text('xh-topic'),
          scale: 2,
          ...(text('xh-references')
            ? {
                referencePaths: text('xh-references')
                  .split('\n')
                  .map((p) => p.trim())
                  .filter(Boolean)
              }
            : {})
        }
      : {})
  })
}
