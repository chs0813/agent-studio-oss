const imageWrites = new Set([
  'resize',
  'crop',
  'pad',
  'convert',
  'compress',
  'watermark',
  'round',
  'collage',
  'photo-collage',
  'photo-text',
  'thumbnail',
  'enhance',
  'meme'
])

/** Large original composites can exceed 30s; keep panel and execution budgets together. */
export function easelImageTimeoutMs(request: unknown): number {
  return request !== null &&
    typeof request === 'object' &&
    'operation' in request &&
    typeof request.operation === 'string' &&
    imageWrites.has(request.operation)
    ? 180_000
    : 30_000
}
