/** Same bound for the host process and the panel waiting for its reply. */
export function easelProductionTimeoutMs(request: unknown): number | null {
  if (!request || typeof request !== 'object' || !('operation' in request)) {
    return null
  }
  if (request.operation === 'environment.check' || request.operation === 'environment.doctor') {
    // Selected renderer checks allow two 30s probes, followed by bounded binary/model checks.
    return 180_000
  }
  if (
    typeof request.operation === 'string' &&
    ['audio.visualize', 'introoutro.run', 'slideshow.run', 'infographic.render'].includes(
      request.operation
    )
  ) {
    // Missing-font provisioning allows 60s before the existing render work starts.
    return 180_000
  }
  if (request.operation === 'image.remove-bg') {
    // Cold rembg imports and original on-demand model download/inference need their own budget.
    return 'mode' in request && request.mode === 'check' ? 120_000 : 660_000
  }
  if (request.operation === 'videogates.run') {
    if ('matchPath' in request && typeof request.matchPath === 'string') {
      // At most 50 clips: 30s probe each and optional two 30s frames; font/audio/hash margin.
      return 'matchSheet' in request && request.matchSheet === true ? 4_800_000 : 1_800_000
    }
    // Audio decode plus up to 100 pixel assertions, declared gates, hashing and persistence.
    return 600_000
  }
  if (request.operation === 'shortvideo.run') {
    return 300_000
  }
  if (request.operation === 'motion.render' || request.operation === 'motion.frames') {
    // Two 180s audits, up to 1200s rendering, runtime checks and production persistence.
    return 1_650_000
  }
  if (request.operation === 'clipify.run') {
    if ('mode' in request && request.mode === 'render') {
      // Two 300s media phases, original helpers, font provisioning, stream checks and persistence.
      return 1_500_000
    }
    if ('mode' in request && request.mode === 'probe') {
      return 150_000
    }
    // Original helper has a 120s child limit; leave time for hashes, persistence and cleanup.
    return 180_000
  }
  if (request.operation === 'paperslides.run') {
    // Headless browser startup and up to 60s for existing on-demand font provisioning.
    return 'mode' in request && request.mode === 'render' ? 300_000 : 90_000
  }
  if (request.operation === 'rss.fetch') {
    return 180_000
  }
  if (request.operation === 'news.fetch') {
    // Original source/body pools and up to six redirect hops exceed the default 30s budget.
    return 1_200_000
  }
  if (request.operation === 'news.enrich') {
    return 90_000
  }
  if (request.operation === 'trends.list') {
    return 120_000
  }
  if (request.operation === 'attribution.run' && 'mode' in request && request.mode === 'comments') {
    // SnowNLP/jieba cold start and analysis have a 60s child budget; include host cleanup.
    return 90_000
  }
  if (request.operation === 'batch.run') {
    // Up to 50 serial members, using the same common export budget and host cleanup margin.
    return 'mode' in request && request.mode === 'preview' ? 30_000 : 50 * 90_000 + 30_000
  }
  if (request.operation === 'xhs.run') {
    if ('mode' in request && request.mode === 'materials') {
      // One 30s metadata probe per source and up to 300 serial 30s frames; same host/panel budget.
      const count =
        'materialPaths' in request && Array.isArray(request.materialPaths)
          ? request.materialPaths.length
          : 50
      const samples =
        'framesPerVideo' in request &&
        typeof request.framesPerVideo === 'number' &&
        Number.isInteger(request.framesPerVideo) &&
        request.framesPerVideo >= 0 &&
        request.framesPerVideo <= 300
          ? request.framesPerVideo
          : 6
      const files = Math.min(50, Math.max(1, count))
      return (files * 30 + Math.min(300, files * samples) * 30 + 90) * 1000
    }
    // Selected media inspection, cover rendering and up to 300 sequential frame checks/copies.
    return 'mode' in request && request.mode === 'check' ? 30_000 : 1_200_000
  }
  const video = request.operation === 'aivideo.generate'
  if (request.operation !== 'image.generate' && !video) {
    return null
  }
  if ('mode' in request && request.mode === 'check') {
    return 30_000
  }
  const parameters = 'parameters' in request ? request.parameters : undefined
  const fields = parameters && typeof parameters === 'object' ? parameters : {}
  const count = 'count' in fields ? fields.count : 1
  const timeout = 'timeout' in fields ? fields.timeout : video ? 900 : 180
  const interval = 'pollInterval' in fields ? fields.pollInterval : video ? 10 : 5
  const bounded = (value: unknown, fallback: number, maximum: number): number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= maximum
      ? value
      : fallback
  const images = bounded(count, 1, 4)
  if (video) {
    // Submit/final poll/retrieve: 60s each; download: 300s; local inspection: 30s.
    // Include MiniMax file retrieval even when the provider comes from host configuration.
    return (bounded(timeout, 900, 900) + bounded(interval, 10, 60) + 510) * 1000
  }
  // Original authority: up to 180s POST per image, 120s download per image;
  // async POST/GET 30s each, polling may overshoot by one sleep interval.
  const syncSeconds = images * (180 + 120)
  const asyncSeconds = bounded(timeout, 180, 900) + bounded(interval, 5, 900) + 60 + images * 120
  return (Math.max(syncSeconds, asyncSeconds) + 30) * 1000
}
