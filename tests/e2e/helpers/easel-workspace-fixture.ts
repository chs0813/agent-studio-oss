import { dirname } from 'node:path'
import { runProcess } from '../../../src/shared/child-process/run-process'

/** Each app owns its physical content directory; isolated userData alone is insufficient. */
export async function cloneEaselTestWorkspace(
  source: string,
  destination: string
): Promise<string> {
  const result = await runProcess({
    program: 'git',
    args: ['clone', '--local', '--no-hardlinks', '--', source, destination],
    cwd: dirname(destination),
    timeoutMs: 30_000
  })
  if (result.code !== 0) {
    throw new Error(`Could not create isolated Easel test workspace: ${result.stderr}`)
  }
  return destination
}
