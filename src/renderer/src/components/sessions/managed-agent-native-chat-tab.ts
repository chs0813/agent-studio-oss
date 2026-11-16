export function resolveManagedNativeChatStartupCwd(args: {
  workspacePath: string | null
  worktreePath?: string | null
  defaultWorkspacePath?: string | null
}): string | undefined {
  return [args.workspacePath, args.worktreePath, args.defaultWorkspacePath]
    .map((value) => value?.trim())
    .find((value): value is string => Boolean(value))
}
