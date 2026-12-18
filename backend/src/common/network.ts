import * as os from 'os';

/** The PC's LAN IPv4 addresses (virtual adapters excluded), for the board to show where the phone should connect. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (/vEthernet|VMware|VirtualBox|Hyper-V|WSL|Loopback|OpenVPN|TAP/i.test(name)) continue;
      out.push(a.address);
    }
  }
  return out;
}
