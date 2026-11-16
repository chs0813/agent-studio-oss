import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '../../shared/child-process/run-process'
import type { ProcessResult, ProcessSpec } from '../../shared/child-process/process-spec'

export type FactoryPythonState = 'override' | 'ready' | 'missing' | 'installing' | 'failed'

export type FactoryPythonStatus = {
  state: FactoryPythonState
  interpreter: string | null
  requirementsHash: string
  detail: string
}

type Dependencies = {
  userDataPath: string
  bundleRoot: string
  override?: string
  platform?: NodeJS.Platform
  run?: (spec: ProcessSpec) => Promise<ProcessResult>
}

const READY_MARKER = '.factory-ready'
// Why: environments from the earlier build-then-rename layout have broken tool shebangs;
// requiring this layout makes them reinstall instead of reading as ready.
const ENVIRONMENT_LAYOUT = 2
const INSTALL_TIMEOUT_MS = 45 * 60_000
const PYTHON_CANDIDATES = ['python3.12', 'python3.11', 'python3.10', 'python3']
const REMOTION_LOCK_FILES = ['package.json', 'package-lock.json']

/** Owns the factory module environment: one venv plus the locked Remotion renderer per
 *  upstream-derived requirements and lock set. */
export class FactoryPythonRuntime {
  private installing: Promise<FactoryPythonStatus> | null = null
  private lastFailure: string | null = null

  constructor(private readonly deps: Dependencies) {}

  /** Interpreter for module execution; undefined lets callers fall back to the host default. */
  interpreter(): string | undefined {
    if (this.deps.override) {
      return this.deps.override
    }
    return this.isReady() ? this.pythonPath() : undefined
  }

  /** Managed Remotion project root; undefined keeps the module's own default. */
  remotionRoot(): string | undefined {
    return !this.deps.override && this.isReady()
      ? join(this.environmentDirectory(), 'remotion')
      : undefined
  }

  status(): FactoryPythonStatus {
    const requirementsHash = this.requirementsHash()
    if (this.deps.override) {
      return {
        state: 'override',
        interpreter: this.deps.override,
        requirementsHash,
        detail: 'ORCA_MEDIA_PYTHON selects the interpreter; the managed environment is not used.'
      }
    }
    if (this.installing) {
      return { state: 'installing', interpreter: null, requirementsHash, detail: 'Installing.' }
    }
    if (this.isReady()) {
      return {
        state: 'ready',
        interpreter: this.pythonPath(),
        requirementsHash,
        detail: 'Managed factory environment (Python + Remotion) matches the bundled locks.'
      }
    }
    return {
      state: this.lastFailure ? 'failed' : 'missing',
      interpreter: null,
      requirementsHash,
      detail:
        this.lastFailure ??
        'Managed factory environment (Python + Remotion) is not installed; run `orca factory runtime install`.'
    }
  }

  /** Single-flight install; callers see the final state once the build settles. */
  install(): Promise<FactoryPythonStatus> {
    if (this.deps.override || this.isReady()) {
      return Promise.resolve(this.status())
    }
    // Status is read after the in-flight marker clears, so callers see the final state.
    this.installing ??= this.build()
      .finally(() => {
        this.installing = null
      })
      .then(() => this.status())
    return this.installing
  }

  /** Builds in place: venv console scripts embed the interpreter's absolute path, so a
   *  renamed environment breaks every tool entry point. The ready marker is written last,
   *  so an interrupted build never reads as ready and the next install starts clean. */
  private async build(): Promise<void> {
    const target = this.environmentDirectory()
    await rm(target, { recursive: true, force: true })
    await mkdir(join(this.deps.userDataPath, 'factory-python'), { recursive: true })
    try {
      const installer = await this.createEnvironment(target)
      const python = this.pythonPath(target)
      await this.check(
        installer === 'uv'
          ? ['uv', ['pip', 'install', '--python', python, '-r', this.requirementsPath()]]
          : [python, ['-m', 'pip', 'install', '-r', this.requirementsPath()]]
      )
      await this.check([python, ['-m', 'playwright', 'install', 'chromium']])
      await this.installRemotion(join(target, 'remotion'))
      await writeFile(
        join(target, READY_MARKER),
        JSON.stringify({
          requirementsHash: this.requirementsHash(),
          layout: ENVIRONMENT_LAYOUT,
          installer
        })
      )
      this.lastFailure = null
      await this.removeSupersededEnvironments()
    } catch (error) {
      await rm(target, { recursive: true, force: true })
      this.lastFailure = `Factory Python install failed: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  /** Each lock change gets a new directory; drop the ones the current locks no longer name. */
  private async removeSupersededEnvironments(): Promise<void> {
    const root = join(this.deps.userDataPath, 'factory-python')
    const current = this.requirementsHash()
    for (const entry of await readdir(root)) {
      if (entry !== current && /^[0-9a-f]{16}$/.test(entry)) {
        await rm(join(root, entry), { recursive: true, force: true })
      }
    }
  }

  /** Restores the SDK's exact Remotion lock; the bundle stays read-only. */
  private async installRemotion(directory: string): Promise<void> {
    await mkdir(directory, { recursive: true })
    for (const file of REMOTION_LOCK_FILES) {
      await copyFile(join(this.remotionLockDirectory(), file), join(directory, file))
    }
    await this.check([
      'npm',
      ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', directory]
    ])
  }

  private async createEnvironment(directory: string): Promise<'uv' | 'venv'> {
    if (await this.succeeds(['uv', ['--version']])) {
      await this.check(['uv', ['venv', '--python', '3.11', directory]])
      return 'uv'
    }
    for (const candidate of PYTHON_CANDIDATES) {
      if (
        await this.succeeds([
          candidate,
          ['-c', 'import sys; raise SystemExit(sys.version_info < (3, 10))']
        ])
      ) {
        await this.check([candidate, ['-m', 'venv', directory]])
        return 'venv'
      }
    }
    throw new Error('Install uv or Python 3.10+ on this host first.')
  }

  private async succeeds([program, args]: [string, string[]]): Promise<boolean> {
    try {
      const result = await this.run(program, args, 30_000)
      return !result.timedOut && result.code === 0
    } catch {
      return false
    }
  }

  private async check([program, args]: [string, string[]]): Promise<void> {
    const result = await this.run(program, args, INSTALL_TIMEOUT_MS)
    if (result.timedOut || result.code !== 0) {
      const tail = result.stderr.trim().split('\n').slice(-3).join(' ')
      throw new Error(`${program} ${args[0] ?? ''} failed${tail ? `: ${tail}` : ''}`)
    }
  }

  private run(program: string, args: string[], timeoutMs: number) {
    return (this.deps.run ?? runProcess)({
      program,
      args,
      timeoutMs,
      maxOutputBytes: 4 * 1024 * 1024
    })
  }

  private isReady(): boolean {
    try {
      const marker: unknown = JSON.parse(
        readFileSync(join(this.environmentDirectory(), READY_MARKER), 'utf8')
      )
      return (
        typeof marker === 'object' &&
        marker !== null &&
        'requirementsHash' in marker &&
        marker.requirementsHash === this.requirementsHash() &&
        'layout' in marker &&
        marker.layout === ENVIRONMENT_LAYOUT &&
        existsSync(this.pythonPath())
      )
    } catch {
      return false
    }
  }

  private requirementsPath(): string {
    return join(this.deps.bundleRoot, 'modules', 'vendor', 'requirements.txt')
  }

  private remotionLockDirectory(): string {
    return join(
      this.deps.bundleRoot,
      'modules/vendor/skills/video-production/vendor/video-pipeline-sdk/deps/remotion'
    )
  }

  private requirementsHash(): string {
    const hash = createHash('sha256').update(readFileSync(this.requirementsPath()))
    for (const file of REMOTION_LOCK_FILES) {
      hash.update(readFileSync(join(this.remotionLockDirectory(), file)))
    }
    return hash.digest('hex').slice(0, 16)
  }

  private environmentDirectory(): string {
    return join(this.deps.userDataPath, 'factory-python', this.requirementsHash())
  }

  private pythonPath(directory = this.environmentDirectory()): string {
    return (this.deps.platform ?? process.platform) === 'win32'
      ? join(directory, 'Scripts', 'python.exe')
      : join(directory, 'bin', 'python')
  }
}
