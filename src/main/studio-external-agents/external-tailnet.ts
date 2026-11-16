import { runProcess } from '../../shared/child-process/run-process'
import { z } from 'zod'

export type TailscaleCommand = (args: string[]) => Promise<string>
export const runTailscale: TailscaleCommand = async (args) => {
  const binaries =
    process.platform === 'darwin'
      ? ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'tailscale']
      : ['tailscale']
  for (const binary of binaries) {
    try {
      const result = await runProcess({
        program: binary,
        args,
        timeoutMs: 5000,
        maxOutputBytes: 65_536
      })
      if (result.code !== 0 || result.timedOut || result.outputTruncated) {
        throw new Error('external_tailscale_unavailable')
      }
      return result.stdout
    } catch (error) {
      const missing = z.object({ code: z.literal('ENOENT') }).safeParse(error)
      if (!missing.success) {
        throw new Error('external_tailscale_unavailable')
      }
    }
  }
  throw new Error('external_tailscale_not_installed')
}

export function isTailnetAddress(value: string): boolean {
  const ip = value.replace(/^::ffff:/i, '')
  const octets = ip.split('.')
  if (
    octets.length === 4 &&
    octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  ) {
    return Number(octets[0]) === 100 && Number(octets[1]) >= 64 && Number(octets[1]) <= 127
  }
  return /^fd7a:115c:a1e0:/i.test(ip) && z.ipv6().safeParse(ip).success
}

export async function tailscaleAddress(command: TailscaleCommand): Promise<string | null> {
  try {
    const address = (await command(['ip', '-4'])).trim()
    return z.ipv4().safeParse(address).success && isTailnetAddress(address) ? address : null
  } catch {
    return null
  }
}

export async function tailscaleNode(ip: string, command: TailscaleCommand): Promise<string | null> {
  try {
    const result = z
      .object({
        Node: z.object({ ComputedName: z.string().optional(), DNSName: z.string().optional() })
      })
      .parse(JSON.parse(await command(['whois', '--json', ip.replace(/^::ffff:/i, '')])))
    return (result.Node.ComputedName || result.Node.DNSName?.split('.')[0]) ?? null
  } catch {
    return null
  }
}
