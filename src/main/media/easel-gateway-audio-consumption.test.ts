import { createServer } from 'node:http'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createEaselContentOperations } from './easel-content-operations'
import { openEaselProductionArtifact } from './easel-production-artifact'

describe.runIf(process.env.ORCA_EASEL_GATEWAY_AUDIO_SMOKE === '1')(
  'Gateway audio through the existing Easel execution owner',
  () => {
    it('does not forward audio credentials across redirects', async () => {
      const workspace = await mkdtemp(join(tmpdir(), 'easel-gateway-audio-redirect-'))
      let redirectedCalls = 0
      const target = createServer((_req, res) => {
        redirectedCalls++
        res.writeHead(200).end('wrong')
      })
      await new Promise<void>((done) => target.listen(0, '127.0.0.1', done))
      const address = target.address()
      if (!address || typeof address === 'string') {
        throw new Error('Missing redirect target')
      }
      const source = createServer((_req, res) =>
        res.writeHead(307, { location: `http://127.0.0.1:${address.port}/stolen` }).end()
      )
      await new Promise<void>((done) => source.listen(0, '127.0.0.1', done))
      const origin = source.address()
      if (!origin || typeof origin === 'string') {
        throw new Error('Missing source')
      }
      try {
        const operations = createEaselContentOperations({
          bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
          resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
          resolveEnvironment: async () => ({
            MUSIC_MODEL: 'auto',
            MUSIC_BASE_URL: `http://127.0.0.1:${origin.port}/v1`,
            MUSIC_API_KEY: 'fixture-gateway-token'
          }),
          chooseFiles: async () => []
        })
        await expect(
          operations.execute({
            operation: 'music.run',
            mode: 'generate',
            provider: 'agent-gateway',
            prompt: 'Blue instrumental',
            parameters: { instrumental: true, format: 'wav' }
          })
        ).rejects.toThrow(/redirect credentials/)
        expect(redirectedCalls).toBe(0)
      } finally {
        await new Promise<void>((done) => source.close(() => done()))
        await new Promise<void>((done) => target.close(() => done()))
        await rm(workspace, { recursive: true, force: true })
      }
    }, 30_000)
    it.each(['speech', 'music'])(
      'persists, recovers and opens actual %s bytes',
      async (kind) => {
        const mp3 = await readFile(new URL('./fixtures/gateway-audio.mp3', import.meta.url))
        const wav = await readFile(new URL('./fixtures/gateway-audio.wav', import.meta.url))
        const bodies: Record<string, unknown>[] = []
        const workspace = await mkdtemp(join(tmpdir(), 'easel-gateway-audio-'))
        const server = createServer(async (req, res) => {
          if (req.headers.authorization !== 'Bearer fixture-gateway-token') {
            res.writeHead(401).end()
            return
          }
          const chunks: Buffer[] = []
          for await (const chunk of req) {
            chunks.push(Buffer.from(chunk))
          }
          bodies.push(
            z.record(z.string(), z.unknown()).parse(JSON.parse(Buffer.concat(chunks).toString()))
          )
          const speech = req.url === '/v1/audio/speech'
          res
            .writeHead(200, {
              'content-type': speech ? 'audio/mpeg' : 'audio/wav',
              'x-agent-gateway-provider': 'fixture-provider',
              'x-agent-gateway-model': 'fixture-media-model'
            })
            .end(speech ? mp3 : wav)
        })
        await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
        const address = server.address()
        if (!address || typeof address === 'string') {
          throw new Error('Missing fixture address')
        }
        const base = `http://127.0.0.1:${address.port}/v1`
        try {
          const operations = createEaselContentOperations({
            bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
            resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
            resolveEnvironment: async () => ({
              VOICE_PROVIDER: 'openai-compatible',
              VOICE_MODEL: 'auto',
              VOICE_BASE_URL: base,
              VOICE_API_KEY: 'fixture-gateway-token',
              MUSIC_MODEL: 'auto',
              MUSIC_BASE_URL: base,
              MUSIC_API_KEY: 'fixture-gateway-token'
            }),
            chooseFiles: async () => []
          })
          if (kind === 'music') {
            const checked = await operations.execute({
              operation: 'music.run',
              mode: 'check',
              provider: 'agent-gateway'
            })
            expect(checked.value).toMatchObject({
              kind: 'music',
              mode: 'check',
              accessVerified: false
            })
            const history = await operations.execute({ operation: 'production.list' })
            expect(history.value).toMatchObject({ kind: 'production_records', total: 0 })
            expect(bodies).toHaveLength(0)
          }
          const request =
            kind === 'speech'
              ? ({
                  operation: 'tts.run',
                  mode: 'speak',
                  text: 'Blue mug',
                  parameters: { engine: 'closed' },
                  outputPath: 'outputs/gateway/speech.mp3',
                  subtitlePath: 'outputs/gateway/speech.srt'
                } as const)
              : ({
                  operation: 'music.run',
                  mode: 'generate',
                  provider: 'agent-gateway',
                  prompt: 'Blue instrumental',
                  parameters: { instrumental: true, format: 'wav' },
                  outputPath: 'outputs/gateway/music.wav'
                } as const)
          const result = await operations.execute(request)
          expect(bodies).toHaveLength(1)
          expect(bodies[0]).toMatchObject({ model: 'auto' })
          if (kind === 'speech') {
            expect(bodies[0]).not.toHaveProperty('voice')
            expect(bodies[0]).toMatchObject({ input: 'Blue mug', response_format: 'mp3' })
          } else {
            expect(bodies[0]).toMatchObject({
              operation: 'music_generation',
              response_format: 'wav'
            })
            expect(bodies[0]?.prompt).toContain('Blue instrumental')
          }
          if (result.value.kind !== 'speech' && result.value.kind !== 'music') {
            throw new Error('Unexpected audio result')
          }
          if (result.value.kind === 'music' && result.value.mode !== 'generate') {
            throw new Error('Expected generated music, received a check result')
          }
          const artifact = result.value.artifacts.find((item) =>
            item.mediaType.startsWith('audio/')
          )
          if (!artifact) {
            throw new Error('No saved audio artifact')
          }
          expect((await readFile(join(workspace, artifact.path))).length).toBeGreaterThan(0)
          const id = result.value.recordPath?.split('/').at(-1)?.replace('.json', '')
          if (!id) {
            throw new Error('No production record')
          }
          const recovered = await operations.execute({ operation: 'production.get', id })
          if (recovered.value.kind !== 'production_record') {
            throw new Error('Wrong recovered result')
          }
          expect(recovered.value.record.value).toEqual(result.value)
          const open = vi.fn(async () => '')
          expect(await openEaselProductionArtifact(workspace, artifact, open)).toEqual({
            accepted: true
          })
          expect(open).toHaveBeenCalledWith(await realpath(join(workspace, artifact.path)))
        } finally {
          await new Promise<void>((done) => server.close(() => done()))
          await rm(workspace, { recursive: true, force: true })
        }
      },
      30_000
    )
  }
)
