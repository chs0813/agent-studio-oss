import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'

// Match the plugin build: its shared TypeScript contracts use extensionless imports.
const bundled = await build({
  entryPoints: ['resources/plugins/launch/agent-studio.easel/frontend/panel-bridge.js'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser'
})
const bridgeUrl = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`

let sequence = 0
async function panel(context) {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const previousWindow = globalThis.window
  let listener
  let posted
  const parent = {
    postMessage: (message) => {
      posted = message
    }
  }
  globalThis.window = {
    parent,
    addEventListener: (_, callback) => {
      listener = callback
    }
  }
  context.after(() => {
    if (previousWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = previousWindow
    }
  })
  const bridge = await import(`${bridgeUrl}#test=${++sequence}`)
  return {
    call: bridge.call,
    reply: () =>
      listener({
        source: parent,
        data: { type: 'orca-panel-action-result', requestId: posted.requestId, ok: true }
      })
  }
}

test('an infographic reply can arrive after the bounded host conversion finishes', async (context) => {
  const bridge = await panel(context)
  let settled = false
  const result = bridge.call('content.write', { operation: 'infographic.render' }).then((value) => {
    settled = true
    return value
  })
  context.mock.timers.tick(90_001)
  await Promise.resolve()
  assert.equal(settled, false)
  bridge.reply()
  assert.equal((await result).ok, true)
})

test('a card reply can arrive after its bounded host conversion', async (context) => {
  const bridge = await panel(context)
  const result = bridge.call('content.write', { operation: 'cards.run' })
  context.mock.timers.tick(90_001)
  bridge.reply()
  assert.equal((await result).ok, true)
})

test('a missing card reply remains bounded', async (context) => {
  const bridge = await panel(context)
  const result = bridge.call('content.write', { operation: 'cards.run' })
  context.mock.timers.tick(105_001)
  assert.equal((await result).ok, false)
})

test('a missing infographic reply remains bounded', async (context) => {
  const bridge = await panel(context)
  const result = bridge.call('content.write', { operation: 'infographic.render' })
  context.mock.timers.tick(195_001)
  assert.equal((await result).ok, false)
})

test('other panel calls keep their existing waiting deadline', async (context) => {
  const bridge = await panel(context)
  const result = bridge.call('content.write', { operation: 'mindmap.render' })
  context.mock.timers.tick(45_001)
  assert.equal((await result).ok, false)
})

test('a data report reply can arrive after its bounded host conversion', async (context) => {
  const bridge = await panel(context)
  let settled = false
  const result = bridge.call('content.write', { operation: 'data-report.run' }).then((value) => {
    settled = true
    return value
  })
  context.mock.timers.tick(90_001)
  await Promise.resolve()
  assert.equal(settled, false)
  bridge.reply()
  assert.equal((await result).ok, true)
})

test('the generated workshop script remains valid JavaScript after HTML insertion', () => {
  const panel = readFileSync(
    new URL('../../resources/plugins/launch/agent-studio.easel/panel.html', import.meta.url),
    'utf8'
  )
  const script = panel.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script)
  assert.doesNotThrow(() => new Script(script))
})
