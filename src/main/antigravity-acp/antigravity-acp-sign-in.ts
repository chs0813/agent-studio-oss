import { signalProcessTree } from '../../shared/child-process/process-tree-termination'
import { AcpJsonRpcConnection } from '../native-session/acp-json-rpc-connection'
import {
  spawnNativeSessionProcess,
  type NativeSessionChildProcess,
  type NativeSessionSpawn
} from '../native-session/native-session-process'
import type { AntigravityAcpLaunch } from './antigravity-acp-install'

/** Google sign-in waits on the person in a browser; give up after this long. */
const SIGN_IN_TIMEOUT_MS = 10 * 60_000

/**
 * One sign-in: start the server, ask it to authenticate with the Google account method, and let
 * it run its own browser flow. The server stores the login itself; Studio never sees a token.
 */
export class AntigravityAcpSignIn {
  private child: NativeSessionChildProcess | null = null

  constructor(
    private readonly launch: AntigravityAcpLaunch,
    private readonly spawnProcess: NativeSessionSpawn = spawnNativeSessionProcess,
    /** A new account signs in under its own home so the active login stays untouched. */
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  async run(methodId = 'oauth-personal'): Promise<void> {
    const child = this.spawnProcess(this.launch.program, this.launch.args, {
      env: this.env,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.child = child
    const connection = new AcpJsonRpcConnection({
      provider: 'Antigravity',
      timeoutMs: SIGN_IN_TIMEOUT_MS,
      write: (chunk) => child.stdin.write(chunk),
      onServerRequest: () => undefined,
      onNotification: () => undefined
    })
    child.stdout.on('data', (chunk: Buffer) => connection.receive(chunk.toString()))
    child.stderr.on('data', () => undefined)
    child.once('error', (error) => connection.rejectPending(error))
    child.once('close', () =>
      connection.rejectPending(new Error('antigravity_acp_sign_in_interrupted'))
    )
    try {
      await connection.request('initialize', {
        protocolVersion: 1,
        clientInfo: { name: 'agent-studio', version: '1.0.0' },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }
      })
      await connection.request('authenticate', { methodId })
    } finally {
      await this.stop()
    }
  }

  async stop(): Promise<void> {
    const child = this.child
    this.child = null
    if (child && child.exitCode === null && child.signalCode === null) {
      await signalProcessTree(child, 'SIGTERM')
    }
  }
}
