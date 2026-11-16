import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { interruptNativeCliTurn } from './native-cli-interrupt'

class Child extends EventEmitter {
  stdin = new PassThrough()
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  kill = vi.fn(() => true)
}

it('signals a CLI that does not end its turn within the grace period', async () => {
  const child = new Child()
  await interruptNativeCliTurn(child, 10)
  expect(child.kill).toHaveBeenCalledWith('SIGINT')
})

it('leaves an exited CLI alone', async () => {
  const child = new Child()
  child.exitCode = 0
  await interruptNativeCliTurn(child, 10)
  expect(child.kill).not.toHaveBeenCalled()
})
