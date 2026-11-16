/** Render an existing project using the pinned host runtime, without loading its Node config. */
const fs = require('node:fs')
const path = require('node:path')

function within(root, file) {
  const relative = path.relative(root, file)
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)
}

async function main() {
  const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  const project = fs.realpathSync(job.project)
  const dependencies = fs.realpathSync(path.join(job.runtimeRoot, 'node_modules'))
  const load = (name) => require(require.resolve(name, { paths: [job.runtimeRoot] }))
  const packageVersion = (name) =>
    JSON.parse(fs.readFileSync(path.join(dependencies, name, 'package.json'), 'utf8')).version
  const version = packageVersion('remotion')
  for (const name of ['@remotion/bundler', '@remotion/renderer', '@remotion/cli']) {
    if (packageVersion(name) !== version) {
      throw new Error('Restore matching versions of the installed Remotion components')
    }
  }
  const { bundle } = load('@remotion/bundler')
  const { getCompositions, renderStill, renderMedia } = load('@remotion/renderer')
  const sourceBoundary = {
    apply(compiler) {
      compiler.hooks.normalModuleFactory.tap('MotionSourceBoundary', (factory) => {
        factory.hooks.afterResolve.tap('MotionSourceBoundary', (resolved) => {
          const resource = resolved?.createData?.resource?.split('?')[0]
          if (resource && path.isAbsolute(resource)) {
            const real = fs.realpathSync(resource)
            if (!within(project, real) && !within(dependencies, real)) {
              throw new Error('Remotion import is outside the project and installed runtime')
            }
          }
        })
      })
    }
  }
  const serveUrl = await bundle({
    entryPoint: path.join(project, job.entryPoint),
    rootDir: project,
    // Keep generated bundles inside the job temporary directory so the host retires them too.
    outDir: path.join(path.dirname(project), 'bundle'),
    publicDir: fs.existsSync(path.join(project, 'public')) ? path.join(project, 'public') : null,
    webpackOverride: (config) => ({
      ...config,
      resolve: { ...config.resolve, modules: [dependencies, ...(config.resolve.modules || [])] },
      plugins: [...(config.plugins || []), sourceBoundary]
    })
  })
  const errors = []
  const onBrowserLog = (log) => {
    if (log.type === 'error') {
      errors.push(log.text)
    }
  }
  const browser = { browserExecutable: job.browser, logLevel: 'error', onBrowserLog }
  const compositions = await getCompositions(serveUrl, browser)
  const composition = compositions.find((item) => item.id === job.compositionId)
  if (!composition) {
    throw new Error(`Choose a real composition: ${compositions.map((item) => item.id).join(', ')}`)
  }
  if (!job.frames && composition.fps !== job.fps) {
    throw new Error(`Requested FPS must match the composition (${composition.fps})`)
  }
  const metadata = {
    id: composition.id,
    width: composition.width,
    height: composition.height,
    fps: composition.fps,
    durationInFrames: composition.durationInFrames
  }
  if (job.frames) {
    if (
      !job.frames.length ||
      job.frames.some(
        (item) =>
          !Number.isInteger(item.frame) ||
          item.frame < 0 ||
          item.frame >= composition.durationInFrames
      )
    ) {
      throw new Error(
        `Frame indices must be within the actual composition (0-${composition.durationInFrames - 1})`
      )
    }
    for (const item of job.frames) {
      await renderStill({
        ...browser,
        composition,
        serveUrl,
        frame: item.frame,
        imageFormat: 'png',
        output: item.output,
        overwrite: false
      })
      if (errors.length) {
        throw new Error(`Remotion browser resources failed: ${errors.join('\n')}`)
      }
    }
    process.stdout.write(
      JSON.stringify({
        version,
        audits: {
          composition: metadata,
          renderedFrames: job.frames.map((item) => item.frame),
          browserErrors: errors,
          semanticReview: 'unverified'
        }
      })
    )
    return
  }
  const frame = Math.floor(composition.durationInFrames / 2)
  await renderStill({
    ...browser,
    composition,
    serveUrl,
    frame,
    imageFormat: 'png',
    output: job.preview,
    overwrite: false
  })
  if (errors.length) {
    throw new Error(`Remotion browser resources failed: ${errors.join('\n')}`)
  }
  await renderMedia({
    ...browser,
    composition,
    serveUrl,
    outputLocation: job.output,
    codec: 'h264',
    concurrency: 1,
    // Streaming encoding stalled on the original multi-scene FX; render frames before encoding.
    disallowParallelEncoding: true,
    overwrite: false,
    crf: { draft: 28, standard: 18, high: 15 }[job.quality]
  })
  if (errors.length) {
    throw new Error(`Remotion browser resources failed: ${errors.join('\n')}`)
  }
  process.stdout.write(
    JSON.stringify({
      version,
      audits: {
        composition: metadata,
        previewFrame: frame,
        browserErrors: errors,
        semanticReview: 'unverified'
      }
    })
  )
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
})
