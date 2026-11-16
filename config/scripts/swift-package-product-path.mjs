import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export function stageSwiftPackageProduct({
  packagePath,
  productName,
  triple,
  stageDirectory,
  runBuild,
  getBinPath,
  copyFile
}) {
  const buildArgs = ['build', '-c', 'release', '--package-path', packagePath, '--triple', triple]
  runBuild(buildArgs)

  const showBinPathArgs = [
    'build',
    '--show-bin-path',
    '-c',
    'release',
    '--package-path',
    packagePath,
    '--triple',
    triple
  ]
  const binPath = String(getBinPath(showBinPathArgs)).trim()
  if (!binPath) {
    throw new Error(`SwiftPM returned an empty binary path for ${triple}`)
  }

  const sourcePath = join(binPath, productName)
  if (!existsSync(sourcePath)) {
    throw new Error(`SwiftPM product does not exist after build: ${sourcePath}`)
  }

  mkdirSync(stageDirectory, { recursive: true })
  const stagedPath = join(stageDirectory, `${productName}-${triple}`)
  copyFile(sourcePath, stagedPath)
  return stagedPath
}
