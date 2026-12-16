/**
 * Client address allow-list for the HTTP transport (DA_MCP_ALLOWED_CLIENTS): a
 * second lock next to the token. Entries are IPv4 addresses (`192.168.1.20`) or
 * CIDR blocks (`10.0.0.0/8`); an IPv4-mapped client (`::ffff:10.1.2.3`, as Node
 * reports it when listening on `::`) is matched as its IPv4 address.
 */
import { DaMcpError } from '../errors.js'

/** One listed network: its base address and mask, as unsigned 32-bit numbers. */
export interface ClientNetwork {
  readonly base: number
  readonly mask: number
}

function parseIpv4(text: string): number | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  const octets = parts.map(Number)
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0)) return null
  return ((octets[0]! << 24) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!) >>> 0
}

/**
 * Parse DA_MCP_ALLOWED_CLIENTS. Empty or unset → null: any client may connect,
 * as before. An entry that is not an IPv4 address or CIDR block throws, so a
 * typo stops the server at start-up instead of silently changing who gets in.
 */
export function parseAllowedClients(raw: string): ClientNetwork[] | null {
  const entries = raw.split(',').map((entry) => entry.trim()).filter((entry) => entry.length > 0)
  if (entries.length === 0) return null
  return entries.map((entry) => {
    const [address, prefix] = entry.split('/')
    const base = parseIpv4(address ?? '')
    const bits = prefix === undefined ? 32 : Number(prefix)
    if (base === null || !Number.isInteger(bits) || bits < 0) {
      throw new DaMcpError(
        'INVALID_ARGUMENT',
        `DA_MCP_ALLOWED_CLIENTS: "${entry}" is not an IPv4 address or CIDR block`,
      )
    }
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
    return { base: (base & mask) >>> 0, mask }
  })
}

/** Whether `remote` (the socket's remoteAddress) is inside one of `networks`. */
export function isClientAllowed(
  remote: string | undefined,
  networks: readonly ClientNetwork[],
): boolean {
  if (remote === undefined) return false
  const ip = parseIpv4(remote.startsWith('::ffff:') ? remote.slice('::ffff:'.length) : remote)
  if (ip === null) return false
  return networks.some((network) => ((ip & network.mask) >>> 0) === network.base)
}
