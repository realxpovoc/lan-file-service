import { networkInterfaces } from 'node:os';

function privateAddressRank(address: string): number {
  const octets = address.split('.').map(Number);
  if (octets[0] === 10) return 0;
  if (octets[0] === 172 && octets[1] !== undefined && octets[1] >= 16 && octets[1] <= 31) return 0;
  if (octets[0] === 192 && octets[1] === 168) return 0;
  return 1;
}

export function getLanUrls(port: number, secure: boolean): string[] {
  const addresses = new Set<string>();
  for (const interfaces of Object.values(networkInterfaces())) {
    for (const entry of interfaces ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.add(entry.address);
    }
  }
  const protocol = secure ? 'https' : 'http';
  return [...addresses]
    .sort((left, right) => privateAddressRank(left) - privateAddressRank(right) || left.localeCompare(right, 'en', { numeric: true }))
    .map((address) => `${protocol}://${address}:${port}/`);
}
