import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { _electron } from 'playwright'
import electron from 'electron'

const dir = import.meta.dirname
const userData = await mkdtemp(resolve(tmpdir(), 'studio-editor-spike-'))
const errors = []
const warnings = []
const samples = []
const cycles = Number(process.env.STUDIO_SPIKE_CYCLES ?? 8)
assert.ok(Number.isInteger(cycles) && cycles >= 8 && cycles <= 50, 'cycles must be 8..50')
let app
let failure
const build = JSON.parse(await readFile(resolve(dir, 'dist/bundle-metrics.json'), 'utf8'))
try {
  app = await _electron.launch({
    executablePath: electron,
    args: [resolve(dir, 'electron-main.cjs')],
    env: { ...process.env, STUDIO_SPIKE_USER_DATA: userData },
    timeout: 30000
  })
  const page = await app.firstWindow()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text())
    }
    if (message.type() === 'warning') {
      warnings.push(message.text())
    }
  })
  page.setDefaultTimeout(15000)
  const cdp = await page.context().newCDPSession(page)
  cdp.on('Log.entryAdded', ({ entry }) => {
    if (entry.level === 'error') {
      errors.push(entry.text)
      console.error(`Browser log: ${entry.text} (${entry.url ?? ''}:${entry.lineNumber ?? ''})`)
    }
  })
  await cdp.send('Log.enable')
  await page.evaluate(() =>
    addEventListener('securitypolicyviolation', (event) =>
      console.error(
        'CSP violation',
        JSON.stringify({
          directive: event.violatedDirective,
          blocked: event.blockedURI,
          source: event.sourceFile,
          line: event.lineNumber
        })
      )
    )
  )
  await page.getByRole('button', { name: '打开画布' }).waitFor()
  const sample = async (label) => {
    await cdp.send('HeapProfiler.collectGarbage')
    const heap = await cdp.send('Runtime.getHeapUsage')
    const dom = await cdp.send('Memory.getDOMCounters')
    const value = { label, heapBytes: heap.usedSize, ...dom }
    samples.push(value)
    return value
  }
  for (let cycle = 0; cycle < cycles; cycle++) {
    const start = Date.now()
    await page.getByRole('button', { name: '打开画布' }).click()
    await page.getByRole('status').filter({ hasText: '个节点已加载' }).waitFor()
    await page.getByText('node-0', { exact: true }).waitFor()
    await page.getByRole('button', { name: '验证往返' }).click()
    const message = await page.getByRole('status').innerText()
    assert.match(message, /验证 (6|500) 节点 \/ (5|499) 连线/)
    if (cycle === 0) {
      await page.getByRole('link', { name: 'React Flow' }).waitFor()
      // The upstream attribution check runs once after 1s; let it see the mounted canvas.
      await page.waitForTimeout(1100)
      const input = page.getByRole('textbox', { name: '模拟聊天输入' })
      await input.fill('isolated text')
      await input.press('Meta+a')
      await input.press('Backspace')
      assert.equal(await input.inputValue(), '')
      await page.getByRole('button', { name: '验证往返' }).click()
      assert.match(await page.getByRole('status').innerText(), /验证 6 节点 \/ 5 连线/)
      await page.getByRole('button', { name: '切换主题' }).click()
      await page.locator('.react-flow.dark').waitFor()
      await page.getByRole('button', { name: '切换主题' }).click()
      await page.locator('.react-flow.light').waitFor()
    }
    if (cycle === 1 || cycle % 10 === 9) {
      const snapshot = async () =>
        JSON.parse(await page.getByRole('textbox', { name: '导出的图定义' }).inputValue())
      await page.getByText('查看导出定义', { exact: true }).click()
      const original = await snapshot()
      const node = page.locator('.react-flow__node[data-id="node-0"]')
      const before = await node.getAttribute('style')
      const box = await node.boundingBox()
      assert.ok(box)
      const started = Date.now()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + 35, box.y + box.height / 2 + 25, { steps: 8 })
      await page.mouse.up()
      assert.notEqual(
        await node.getAttribute('style'),
        before,
        'Drag did not move the visible node'
      )
      const from = page.locator('.react-flow__node[data-id="node-0"] .source')
      const to = page.locator('.react-flow__node[data-id="node-2"] .target')
      await from.dragTo(to)
      await page.getByLabel('连线数量').filter({ hasText: '500 条连线' }).waitFor()
      await page.getByRole('button', { name: '验证往返' }).click()
      const edited = await snapshot()
      const added = edited.edges.filter((edge) => !original.edges.some((old) => old.id === edge.id))
      assert.equal(added.length, 1)
      assert.ok(added[0].id.length > 0)
      assert.deepEqual(added[0].source, { nodeId: 'node-0', port: 'output' })
      assert.deepEqual(added[0].target, { nodeId: 'node-2', port: 'input' })
      assert.deepEqual(edited.nodes, original.nodes)
      assert.deepEqual(
        edited.edges.filter((edge) => edge.id !== added[0].id),
        original.edges
      )
      await page.getByRole('button', { name: '验证往返' }).click()
      assert.deepEqual(await snapshot(), edited)
      await page.getByRole('button', { name: '恢复样例' }).click()
      const viewport = page.locator('.react-flow__viewport')
      const transform = await viewport.getAttribute('style')
      await page.mouse.move(800, 400)
      await page.mouse.wheel(0, -150)
      await page.waitForTimeout(250)
      assert.notEqual(
        await viewport.getAttribute('style'),
        transform,
        'Wheel did not zoom the canvas'
      )
      await page.getByRole('button', { name: '验证往返' }).click()
      assert.match(await page.getByRole('status').innerText(), /验证 500 节点 \/ 499 连线/)
      assert.deepEqual(await snapshot(), original)
      samples.push({ label: 'drag-connect-zoom-roundtrip-500', elapsedMs: Date.now() - started })
    }
    samples.push({ label: `open-${cycle}`, elapsedMs: Date.now() - start, message })
    await page.getByRole('button', { name: '关闭画布' }).click()
    await page.getByRole('status').filter({ hasText: '画布已关闭' }).waitFor()
    // FlowGram development StrictMode defers disposal by one 16ms frame.
    await page.waitForTimeout(100)
    await sample(`closed-${cycle}`)
    if (cycle === 0) {
      await page.getByRole('button', { name: '节点规模：6' }).click()
    }
  }
  await page.getByRole('button', { name: '读取生命周期' }).click()
  const lifecycle = JSON.parse(await page.locator('#lifecycle').innerText())
  assert.equal(lifecycle.initialized, lifecycle.disposed, 'Unbalanced editor disposal')
  assert.deepEqual(errors, [])
  const closed = samples.filter((value) => value.label.startsWith('closed-'))
  const drift = closed.at(-1).heapBytes - closed[1].heapBytes
  assert.ok(drift < 10 * 1024 * 1024, `Retained heap grew ${drift} bytes after warmup`)
  assert.ok(
    closed.at(-1).jsEventListeners <= closed[1].jsEventListeners + 10,
    'Retained listeners grew'
  )
  await mkdir(resolve(dir, 'results'), { recursive: true })
  await writeFile(
    resolve(dir, 'results/lifecycle.json'),
    JSON.stringify({ lifecycle, samples, errors, warnings }, null, 2)
  )
  console.log(JSON.stringify({ lifecycle, warmHeapDriftBytes: drift, samples, errors, warnings }))
} catch (error) {
  failure = String(error)
  console.error(String(error))
  const page = app?.windows()[0]
  if (page) {
    console.error((await page.locator('body').innerText()).slice(0, 2000))
  }
  console.error(JSON.stringify({ error: String(error), errors, warnings, samples }))
  process.exitCode = 1
} finally {
  try {
    await app?.close()
  } finally {
    await rm(userData, { recursive: true, force: true })
    await mkdir(resolve(dir, 'results'), { recursive: true })
    await writeFile(
      resolve(dir, `results/${build.editor}-${build.mode}-${cycles}cycles.json`),
      JSON.stringify({ build, passed: !failure, failure, samples, errors, warnings }, null, 2)
    )
  }
}
