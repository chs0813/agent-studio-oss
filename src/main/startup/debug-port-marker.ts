import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const DEBUG_PORT_MARKER_FILE = 'debug-port'
const DEFAULT_DEBUG_PORT = 9335

/**
 * The port a marker file asks for: an empty file means the default, a number names the port, and
 * anything else (or no file) means the port stays closed.
 */
export function readDebugPortMarker(userDataPath: string): number | null {
  let text: string
  try {
    text = readFileSync(join(userDataPath, DEBUG_PORT_MARKER_FILE), 'utf8').trim()
  } catch {
    return null
  }
  if (text === '') {
    return DEFAULT_DEBUG_PORT
  }
  const port = Number(text)
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null
}

/**
 * Opens Chromium's remote debugging port on loopback when the user data folder holds a `debug-port`
 * marker, so automation and monitoring can reach Studio however it was launched (a Dock click does
 * not carry the command-line switch). A switch already on the command line wins.
 */
export function configureDebugPortFromMarker(userDataPath = app.getPath('userData')): void {
  if (app.commandLine.hasSwitch('remote-debugging-port')) {
    return
  }
  const port = readDebugPortMarker(userDataPath)
  if (port === null) {
    return
  }
  app.commandLine.appendSwitch('remote-debugging-port', String(port))
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
}
