import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  closeElectronAppForE2E,
  cleanupE2EDaemons
} from '../../tests/e2e/helpers/electron-process-shutdown.ts'

export async function closeEaselWorkflowAcceptance(app, userDataDir, cleanupSubscription) {
  // E2E helpers unref their timers; a standalone script must stay alive until cleanup finishes.
  const cleanupKeepAlive = setInterval(() => {}, 1_000)
  try {
    try {
      if (app) {
        await closeElectronAppForE2E(app)
      }
    } finally {
      cleanupSubscription()
      await cleanupE2EDaemons(userDataDir)
    }
  } finally {
    clearInterval(cleanupKeepAlive)
  }
}

export function hash(value) {
  return createHash('sha256').update(value).digest('hex')
}
export function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`
}
export async function assertHidden(app) {
  assert(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible())
    )
  )
}

export async function poll(read, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await read()
    if (value) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('Acceptance state did not become ready within the deadline')
}
