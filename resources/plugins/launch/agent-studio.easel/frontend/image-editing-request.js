import { imageOperationRequestSchema } from '../../../../../src/shared/media/image-operations.ts'

export function imageEditingRequest(values) {
  const request = { operation: values.operation, outputPath: values.outputPath?.trim() || '' }
  if (!['collage', 'photo-collage'].includes(values.operation)) {
    request.inputPath = values.inputPath?.trim() || ''
  }
  const numeric = (key, value) => {
    if (value !== undefined && String(value).trim() !== '') {
      request[key] = Number(value)
    }
  }
  const optional = (key, value) => {
    if (value?.trim()) {
      request[key] = value.trim()
    }
  }
  if (!['photo-collage', 'photo-text'].includes(values.operation)) {
    numeric('quality', values.quality)
  }
  switch (values.operation) {
    case 'photo-text':
      request.text = values.photoText || ''
      request.position = values.photoTextPosition || 'bottom'
      request.fit = values.photoTextFit?.trim() ?? '3:4'
      request.background = values.photoTextBackground?.trim() ?? '#000000AA'
      optional('color', values.photoTextColor)
      optional('fontPath', values.photoTextFontPath)
      numeric('size', values.photoTextSize)
      numeric('padding', values.photoTextPadding)
      break
    case 'meme':
      delete request.quality
      request.layout = values.memeLayout || 'overlay'
      optional('top', values.memeTop)
      optional('bottom', values.memeBottom)
      optional('caption', values.memeCaption)
      optional('fontPath', values.memeFontPath)
      numeric('stroke', values.memeStroke)
      request.noUpper = values.memeNoUpper === true
      request.barColor = values.memeBarColor?.trim() || 'white'
      request.textColor = values.memeTextColor?.trim() || 'black'
      break
    case 'resize':
      numeric('width', values.width)
      numeric('height', values.height)
      numeric('percent', values.percent)
      request.keepRatio = values.keepRatio !== false
      break
    case 'crop':
      numeric('width', values.width)
      numeric('height', values.height)
      if (values.cropBox?.trim()) {
        request.box = values.cropBox
          .split(',')
          .map((value) => (value.trim() ? Number(value) : Number.NaN))
      }
      break
    case 'pad':
      request.ratio = values.padRatio?.trim() || ''
      optional('background', values.background)
      break
    case 'convert':
      request.format = values.format
      break
    case 'compress':
      numeric('maxKb', values.maxKb)
      break
    case 'watermark':
      for (const key of ['text', 'imagePath', 'fontPath', 'color']) {
        optional(key, values[key])
      }
      if (values.position) {
        request.position = values.position
      }
      for (const key of ['opacity', 'size', 'margin', 'scale']) {
        numeric(key, values[key])
      }
      break
    case 'round':
      numeric('radius', values.radius)
      numeric('radiusPercent', values.radiusPercent)
      break
    case 'collage':
      request.inputPaths = [
        values.inputPath?.trim() || '',
        ...(values.additionalInputs || '')
          .split('\n')
          .map((value) => value.trim())
          .filter(Boolean)
      ]
      if (values.mode === 'grid') {
        request.grid = values.grid?.trim() || ''
      } else {
        request.mode = values.mode
      }
      for (const key of ['gap', 'cellWidth', 'cellHeight']) {
        numeric(key, values[key])
      }
      optional('background', values.background)
      break
    case 'photo-collage':
      request.inputPaths = [
        values.inputPath?.trim() || '',
        ...(values.additionalInputs || '')
          .split('\n')
          .map((value) => value.trim())
          .filter(Boolean)
      ]
      request.layout = values.photoLayout
      for (const key of ['width', 'height', 'gap']) {
        numeric(key, values[key])
      }
      optional('background', values.background)
      break
    case 'thumbnail':
      numeric('size', values.size)
      break
  }
  return imageOperationRequestSchema.safeParse(request)
}
