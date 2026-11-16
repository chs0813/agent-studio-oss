// Compatibility barrel for Studio surfaces that still import the pre-v1.4.201
// shared type path. The canonical definitions now live in focused modules;
// keeping this barrel avoids a second copy while the renderer migration lands.
export type { TerminalTab } from './terminal-tab-types'
export type { TuiAgent } from './tui-agent'
export type { Worktree } from './worktree/types'
