function isPublicIpv4(address: string): boolean {
  const octets = address.split('.').map(Number)
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false
  const [first, second, third] = octets
  if (first === 0 || first === 10 || first === 127 || first >= 224) return false
  if (first === 100 && second >= 64 && second <= 127) return false
  if (first === 169 && second === 254) return false
  if (first === 172 && second >= 16 && second <= 31) return false
  if (first === 192 && (second === 0 || second === 168 || (second === 88 && third === 99))) return false
  if (first === 198 && (second === 18 || second === 19 || (second === 51 && third === 100))) return false
  if (first === 203 && second === 0 && third === 113) return false
  return true
}

function ipv6Words(address: string): number[] | undefined {
  let normalized = address.split('%')[0].toLowerCase()
  if (normalized.includes('.')) {
    const lastColon = normalized.lastIndexOf(':')
    if (lastColon < 0) return undefined
    const octets = normalized.slice(lastColon + 1).split('.').map(Number)
    if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return undefined
    const high = ((octets[0] << 8) | octets[1]).toString(16)
    const low = ((octets[2] << 8) | octets[3]).toString(16)
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`
  }

  const halves = normalized.split('::')
  if (halves.length > 2) return undefined
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const zeroCount = 8 - left.length - right.length
  if (zeroCount < 0 || (halves.length === 1 && zeroCount !== 0) || (halves.length === 2 && zeroCount === 0)) return undefined
  const groups = [...left, ...Array(zeroCount).fill('0'), ...right]
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return undefined
  return groups.map((group) => Number.parseInt(group, 16))
}

function embeddedIpv4(words: number[]): string {
  return [
    words[6] >> 8,
    words[6] & 0xff,
    words[7] >> 8,
    words[7] & 0xff,
  ].join('.')
}

export function isPublicAddress(address: string, family: number): boolean {
  if (family === 4) return isPublicIpv4(address)
  if (family !== 6) return false

  const words = ipv6Words(address)
  if (!words) return false

  const isIpv4Mapped = words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff
  const isWellKnownNat64 = words[0] === 0x64
    && words[1] === 0xff9b
    && words.slice(2, 6).every((word) => word === 0)
  if (isIpv4Mapped || isWellKnownNat64) return isPublicIpv4(embeddedIpv4(words))

  const [first, second] = words
  if (first < 0x2000 || first > 0x3fff) return false
  if (first === 0x2001 && [0, 2, 0x10, 0x20, 0xdb8].includes(second)) return false
  return first !== 0x2002
}
