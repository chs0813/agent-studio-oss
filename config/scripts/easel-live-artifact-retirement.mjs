import assert from 'node:assert/strict'
import { lstat, readFile, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Retire the caller's completed disposable run only after the original cold-read proof. */
export async function retireEaselLiveArtifacts(directory, receiptPath, sourceHashes) {
  const target = resolve(directory)
  const receiptTarget = resolve(receiptPath)
  const receiptRelative = relative(target, receiptTarget)
  assert(
    receiptRelative.startsWith(`..${sep}`) || isAbsolute(receiptRelative),
    'Receipt must survive outside the retired run'
  )
  const info = await lstat(target)
  assert(info.isDirectory() && !info.isSymbolicLink(), 'Require the actual owned run directory')
  const read = async (name) => JSON.parse(await readFile(join(target, name), 'utf8'))
  const [live, parent, cold] = await Promise.all([
    read('result.json'),
    read('parent-result.json'),
    read('cold-result.json')
  ])
  assert.equal(parent.code, 0)
  assert.equal(live.status, 'passed')
  assert.equal(live.model, 'agent-gateway-auto')
  assert.deepEqual(live.systems.map((system) => system.system).sort(), ['claude', 'grok', 'hermes'])
  assert(
    live.systems.every((system) => system.status === 'completed' && system.sends === 1),
    'Do not retire uncertain native turns'
  )
  assert.equal(cold.status, 'passed')
  assert.equal(cold.nativeResults, 3)
  assert.equal(cold.additionalModelTurns, 0)
  assert.equal(cold.additionalEngineExecutions, 0)
  assert.match(live.artifact.sha256, /^[a-f0-9]{64}$/)
  assert.equal(cold.actualFileSha256, live.artifact.sha256)
  const receipt = {
    status: 'passed',
    model: live.model,
    coldVerified: true,
    sourceHashes,
    systems: live.systems.map(({ system, managedAgentId, status, sends }) => ({
      system,
      managedAgentId,
      status,
      sends
    })),
    artifactSha256: live.artifact.sha256,
    cleanupCompleted: false
  }
  await writeFile(receiptTarget, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
  // Node removes links inside this disposable tree without following their shared targets.
  await rm(target, { recursive: true, force: false })
  receipt.cleanupCompleted = true
  await writeFile(receiptTarget, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
  return receiptTarget
}
