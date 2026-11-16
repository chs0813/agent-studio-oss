import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { isPathInsideOrEqual } from '../../shared/cross-platform-path'

function decodeSourceRequest(encoded: string): Buffer {
  const bytes = Buffer.from(encoded, 'base64')
  if (!encoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || bytes.toString('base64') !== encoded) {
    throw new Error('n8n_easel_source_request_invalid')
  }
  try {
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new Error('n8n_easel_source_request_invalid')
  }
  return bytes
}

async function sourceRequestDirectory(
  workspacePath: string,
  outputDirectory: string,
  create: boolean
) {
  const root = await realpath(workspacePath)
  const outputs = join(root, 'outputs')
  const requestedRoot = resolve(workspacePath)
  const requested = resolve(requestedRoot, outputDirectory)
  const directory = isPathInsideOrEqual(requestedRoot, requested)
    ? resolve(root, relative(requestedRoot, requested))
    : requested
  if (directory === outputs || !isPathInsideOrEqual(outputs, directory)) {
    throw new Error('n8n_easel_source_request_directory')
  }
  let current = root
  for (const segment of relative(root, directory).split(sep)) {
    current = join(current, segment)
    if (create) {
      try {
        await mkdir(current, { mode: 0o700 })
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
          throw error
        }
      }
    }
    if (
      !(await lstat(current)).isDirectory() ||
      !isPathInsideOrEqual(outputs, await realpath(current))
    ) {
      throw new Error('n8n_easel_source_request_directory')
    }
  }
  return directory
}

type SourceRequestInput = {
  workspacePath: string
  text: string
  outputDirectory: string
}

export function prepareN8nEaselSourceRequest(input: SourceRequestInput) {
  return resolveSourceRequest(input, true)
}

export function readN8nEaselSourceRequest(input: SourceRequestInput) {
  return resolveSourceRequest(input, false)
}

async function resolveSourceRequest(
  input: SourceRequestInput,
  create: boolean
): Promise<{
  text: string
  sourceRequest?: { path: string; sha256: string; sizeBytes: number }
}> {
  const lines = [...input.text.matchAll(/^source_request_base64=([^\r\n]*)\r?$/gm)]
  if (lines.length === 0) {
    return { text: input.text }
  }
  const line = lines[0]
  if (lines.length !== 1 || !line || line[1] === undefined) {
    throw new Error('n8n_easel_source_request_invalid')
  }
  const bytes = decodeSourceRequest(line[1])
  const digest = createHash('sha256').update(bytes).digest('hex')
  const directory = await sourceRequestDirectory(input.workspacePath, input.outputDirectory, create)
  const path = join(directory, `source-request-${digest}.json`)
  if (create) {
    try {
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
      return transportSourceRequest(input.text, line, path, bytes, digest)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
        throw error
      }
    }
  }
  if (!(await lstat(path)).isFile() || !(await readFile(path)).equals(bytes)) {
    throw new Error('n8n_easel_source_request_changed')
  }
  return transportSourceRequest(input.text, line, path, bytes, digest)
}

function transportSourceRequest(
  text: string,
  line: RegExpExecArray,
  path: string,
  bytes: Buffer,
  digest: string
) {
  const sha256 = `sha256:${digest}`
  const prefix = text.slice(0, line.index)
  const transport = [
    `source_request_file=${JSON.stringify(path)}`,
    `source_request_sha256=${sha256}`,
    `source_request_size_bytes=${bytes.length}`,
    '先核对文件SHA与字节数，再执行 `orca factory call --input <source_request_file>` 原样提交；不要转抄、重建或重新序列化JSON。'
  ].join('\n')
  return {
    text: prefix + transport + text.slice(line.index + line[0].length),
    sourceRequest: { path, sha256, sizeBytes: bytes.length }
  }
}
