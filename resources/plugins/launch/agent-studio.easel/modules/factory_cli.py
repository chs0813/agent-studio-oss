"""Point Agents of every system at the Studio factory CLI instead of bundled script paths."""

# Request JSON keeps the same shape as the host operation (operation plus fields).
FILE_CALL = ('把请求 JSON（含 operation）写入工作区内文件后执行 `orca factory call --input <文件>`'
             '（可执行文件取环境变量 ORCA_CLI_COMMAND，未设置时用 orca，工作区为当前目录；不传凭据、端点、执行宿主或 workspace；'
             'ok=false 如实报告，不改用其他脚本）')
