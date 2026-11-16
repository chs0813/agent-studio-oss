import { createServer } from 'node:http'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createEaselContentOperations } from './easel-content-operations'
import { openEaselProductionArtifact } from './easel-production-artifact'

describe.runIf(process.env.ORCA_EASEL_GATEWAY_VIDEO_SMOKE === '1')(
  'Gateway video consumption through the existing Easel facade',
  () => {
    it.each(['task', 'inline', 'external', 'redirect', 'native-duration', 'provider-auto'])(
      'persists, recovers and opens the real %s video bytes',
      async (mode) => {
        const video = await readFile(new URL('./fixtures/gateway-video.mp4', import.meta.url))
        const workspace = await mkdtemp(join(tmpdir(), 'easel-gateway-video-'))
        const calls: string[] = []
        let submittedDuration: unknown
        let submittedHasDuration = false
        const externalHeaders: (string | undefined)[] = []
        const external = createServer((req, res) => {
          externalHeaders.push(req.headers.authorization)
          res.writeHead(200, { 'content-type': 'video/mp4' }).end(video)
        })
        await new Promise<void>((done) => external.listen(0, '127.0.0.1', done))
        const externalAddress = external.address()
        if (!externalAddress || typeof externalAddress === 'string') {
          throw new Error('Missing external fixture address')
        }
        const externalUrl = `http://127.0.0.1:${externalAddress.port}/clip.mp4`
        const server = createServer(async (req, res) => {
          calls.push(`${req.method} ${req.url}`)
          if (req.headers.authorization !== 'Bearer fixture-gateway-token') {
            res.writeHead(401).end('missing authentication')
            return
          }
          if (req.method === 'POST') {
            const chunks: Buffer[] = []
            for await (const chunk of req) {
              chunks.push(Buffer.from(chunk))
            }
            const submitted = JSON.parse(Buffer.concat(chunks).toString())
            expect(submitted).toMatchObject({
              model: 'auto',
              prompt: 'Animate a blue square',
              size: '1:1'
            })
            submittedDuration = submitted.seconds
            submittedHasDuration = Object.hasOwn(submitted, 'seconds')
            res.writeHead(mode === 'inline' ? 200 : 202, { 'content-type': 'application/json' })
            res.end(
              JSON.stringify(
                mode === 'inline'
                  ? { id: 'video_inline', status: 'completed', b64_video: video.toString('base64') }
                  : { id: 'video_task', status: 'queued' }
              )
            )
          } else if (req.url?.endsWith('/content')) {
            if (mode === 'redirect') {
              res.writeHead(302, { location: externalUrl }).end()
              return
            }
            res.writeHead(200, { 'content-type': 'video/mp4' }).end(video)
          } else {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(
              JSON.stringify({
                id: 'video_task',
                status: 'completed',
                content_url: mode === 'external' ? externalUrl : '/v1/videos/video_task/content'
              })
            )
          }
        })
        await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
        const address = server.address()
        if (!address || typeof address === 'string') {
          throw new Error('Missing local fixture address')
        }
        try {
          const operations = createEaselContentOperations({
            bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
            python: process.env.ORCA_MEDIA_PYTHON,
            resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
            resolveEnvironment: async () => ({
              VIDEO_PROVIDER: 'openai-compatible',
              VIDEO_MODEL: 'auto',
              VIDEO_BASE_URL: `http://127.0.0.1:${address.port}/v1`,
              VIDEO_API_KEY: 'fixture-gateway-token'
            }),
            chooseFiles: async () => []
          })
          const pending = operations.execute({
            operation: 'aivideo.generate',
            mode: 'text2video',
            provider: mode === 'provider-auto' ? 'auto' : 'openai-compatible',
            model: 'auto',
            prompt: 'Animate a blue square',
            parameters: {
              ratio: '1:1',
              ...(mode === 'native-duration' ? {} : { duration: 4 }),
              pollInterval: 1,
              timeout: 10
            },
            outputPath: 'outputs/gateway/clip.mp4'
          })
          if (mode === 'redirect') {
            await expect(pending).rejects.toThrow('must not redirect credentials')
            expect(externalHeaders).toEqual([])
            return
          }
          const result = await pending
          if (mode === 'native-duration') {
            expect(submittedHasDuration).toBe(false)
          } else {
            expect(submittedDuration).toBe(4)
          }
          expect(externalHeaders).toEqual(mode === 'external' ? [undefined] : [])
          expect(result.value.kind).toBe('video_generation')
          if (result.value.kind !== 'video_generation') {
            throw new Error('Wrong result kind')
          }
          expect(result.value.artifacts).toHaveLength(1)
          const artifact = result.value.artifacts[0]
          if (!artifact) {
            throw new Error('Missing artifact')
          }
          expect(await readFile(join(workspace, artifact.path))).toEqual(video)
          const id = result.value.recordPath?.split('/').at(-1)?.replace('.json', '')
          if (!id) {
            throw new Error('Missing production record')
          }
          const recovered = await operations.execute({ operation: 'production.get', id })
          expect(recovered.value.kind).toBe('production_record')
          if (recovered.value.kind !== 'production_record') {
            throw new Error('Wrong recovered result')
          }
          expect(recovered.value.record.value).toEqual(result.value)
          const open = vi.fn(async () => '')
          expect(await openEaselProductionArtifact(workspace, artifact, open)).toEqual({
            accepted: true
          })
          expect(open).toHaveBeenCalledWith(await realpath(join(workspace, artifact.path)))
          expect(calls).toContain('POST /v1/videos')
          expect(calls.some((call) => call.endsWith('/content'))).toBe(
            mode === 'task' || mode === 'native-duration' || mode === 'provider-auto'
          )
        } finally {
          await new Promise<void>((done) => server.close(() => done()))
          await new Promise<void>((done) => external.close(() => done()))
          await rm(workspace, { recursive: true, force: true })
        }
      },
      30_000
    )
  }
)
