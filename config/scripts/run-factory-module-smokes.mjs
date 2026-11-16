#!/usr/bin/env node
// Runs every factory module smoke (Python unittest files) with one interpreter.
// Usage: ORCA_MEDIA_PYTHON=<factory python> pnpm test:factory-modules [name-filter]
// `orca factory runtime status` prints the managed interpreter path.
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { cpus } from 'node:os'
import { join, relative } from 'node:path'

const root = join(import.meta.dirname, '..', '..')
const filter = process.argv[2] ?? ''
const SMOKE = /^easel-.*-smoke\.py$/
const python = process.env.ORCA_MEDIA_PYTHON || 'python3'
const files = ['tests/tools', 'config/scripts']
  .flatMap((dir) => readdirSync(join(root, dir)).map((name) => join(root, dir, name)))
  .filter((path) => SMOKE.test(path.split('/').at(-1)) && path.includes(filter))
  .sort()

function run(path) {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(python, ['-B', path], {
      cwd: root,
      env: { ...process.env, ORCA_MEDIA_PYTHON: python, PYTHONDONTWRITEBYTECODE: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    const timer = setTimeout(() => child.kill('SIGKILL'), 10 * 60_000)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ path, code, seconds: Math.round((Date.now() - started) / 1000), output })
    })
  })
}

const results = []
const queue = [...files]
const workers = Array.from({ length: Math.max(1, Math.min(4, cpus().length - 1)) }, async () => {
  while (queue.length) {
    const result = await run(queue.shift())
    results.push(result)
    console.log(
      `${result.code === 0 ? 'PASS' : 'FAIL'} ${result.seconds}s ${relative(root, result.path)}`
    )
  }
})
console.log(`factory module smokes: ${files.length} files, python ${python}`)
await Promise.all(workers)
const failed = results.filter((result) => result.code !== 0)
for (const result of failed) {
  console.log(
    `\n--- ${relative(root, result.path)} (exit ${result.code})\n${result.output.slice(-3000)}`
  )
}
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`)
process.exitCode = failed.length ? 1 : 0
