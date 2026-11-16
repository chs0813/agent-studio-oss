import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

const DESKTOP_OUTPUTS = [
  ['out', 'main', 'index.js'],
  ['out', 'preload', 'index.js'],
  ['out', 'renderer', 'index.html']
]

/**
 * Refuse to install a package that predates the current compiled desktop
 * outputs. A successful compile and a successful copy are separate facts;
 * this closes the gap where an older dist/ app could otherwise be selected.
 */
export function assertPackagedAppFresh({ root, sourceApp }) {
  const appAsar = join(sourceApp, 'Contents', 'Resources', 'app.asar')
  if (!existsSync(appAsar)) {
    throw new Error(`构建产物缺少 app.asar：${appAsar}`)
  }

  const missingOutputs = []
  const newerOutputs = []
  const packagedAt = statSync(appAsar).mtimeMs
  for (const segments of DESKTOP_OUTPUTS) {
    const output = join(root, ...segments)
    if (!existsSync(output)) {
      missingOutputs.push(output)
      continue
    }
    if (statSync(output).mtimeMs > packagedAt) {
      newerOutputs.push(output)
    }
  }

  if (missingOutputs.length > 0) {
    throw new Error(
      `缺少当前桌面编译输出，请先执行 pnpm run build:mac:local：\n${missingOutputs.join('\n')}`
    )
  }
  if (newerOutputs.length > 0) {
    throw new Error(
      `构建产物已过期，app.asar 早于当前桌面输出；请重新执行 pnpm run build:mac:local：\n${newerOutputs.join('\n')}`
    )
  }
}
