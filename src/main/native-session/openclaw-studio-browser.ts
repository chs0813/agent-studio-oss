/**
 * OpenClaw 2026.10.5 cannot turn its browser tool off for one Studio process.
 * `openclaw acp` has no tool-deny flag. `browser.enabled` and
 * `plugins.entries.browser.enabled` are shared gateway config. `OPENCLAW_BROWSER_HEADLESS`
 * only chooses headed or headless. `OPENCLAW_SKIP_BROWSER_CONTROL_SERVER` is an updater
 * handoff switch, not a tool deny. Studio therefore leaves `~/.openclaw` unchanged.
 */
export const OPENCLAW_STUDIO_NATIVE_BROWSER = {
  deniedByLaunch: false,
  reason:
    'OpenClaw has no per-session launch flag or environment variable that removes the browser tool. Turning it off requires shared gateway config (browser.enabled or plugins.entries.browser.enabled), which Studio does not change.'
} as const

/** Env added to a Studio-launched OpenClaw ACP process. It does not disable the browser tool. */
export function openClawStudioChildEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...base,
    OPENCLAW_HIDE_BANNER: '1',
    OPENCLAW_SUPPRESS_NOTES: '1'
  }
}
