const CODEX_ACTIVE_WRITER_PATTERN = /already has an active writer/iu

export function isCodexActiveWriterError(error: unknown): error is Error {
  return (
    error instanceof Error &&
    (error.name === 'CodexActiveWriterError' || CODEX_ACTIVE_WRITER_PATTERN.test(error.message))
  )
}

/** Codex refuses to resume an archived thread until it is unarchived. */
export function isCodexArchivedThreadError(error: unknown): boolean {
  return error instanceof Error && /\bis archived\b/i.test(error.message)
}

export function codexRequestError(message: string | undefined): Error {
  const detail = message ?? 'Codex app-server request failed'
  if (CODEX_ACTIVE_WRITER_PATTERN.test(detail)) {
    const error = new Error(
      '该 Codex 会话正在 Codex App 或另一个进程中使用。请先关闭原会话后重试；Agent Studio 不会强行抢占写入锁。'
    )
    error.name = 'CodexActiveWriterError'
    return error
  }
  return new Error(detail)
}
