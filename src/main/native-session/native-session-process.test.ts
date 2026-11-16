import { once } from 'node:events'
import { expect, it } from 'vitest'
import { spawnNativeSessionProcess } from './native-session-process'

it('keeps the explicit command and arguments when an options object contains launch fields', async () => {
  const options = {
    program: process.execPath,
    args: ['-e', 'process.stdout.write("wrong-options-arguments")'],
    stdio: 'pipe' as const
  }
  const child = spawnNativeSessionProcess(
    process.execPath,
    ['-e', 'process.stdout.write("explicit-arguments")'],
    options
  )
  let output = ''
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString()
  })
  child.stdin.on('error', () => {})
  child.on('error', () => {})
  try {
    await once(child, 'close')
    expect(output).toBe('explicit-arguments')
  } finally {
    child.kill('SIGKILL')
  }
})
