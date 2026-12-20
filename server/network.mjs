import { BlockList } from "node:net";
import { networkInterfaces } from "node:os";
const port = Number(process.env.PORT || 8444);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("Invalid port");
function priority({ name }) {
  if (/wi-fi|wlan/i.test(name)) return 0;
  return /vEthernet|VMware|VirtualBox|WSL/i.test(name) ? 2 : 1;
}
const ips = Object.entries(networkInterfaces())
  .flatMap(([name, list]) =>
    list
      .filter(
        (i) =>
          i.family === "IPv4" &&
          /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address),
      )
      .map((i) => ({ ip: i.address, name, cidr: i.cidr })),
  )
  .sort((a, b) => priority(a) - priority(b));
const ip = process.env.DROPGO_IP || ips[0]?.ip || "127.0.0.1";
if (ip !== "127.0.0.1" && !ips.some((i) => i.ip === ip))
  throw Error("Invalid local IP");
// Check the actual socket address, never proxy headers.
const allowed = new BlockList();
allowed.addAddress("127.0.0.1");
const cidr = ips.find((i) => i.ip === ip)?.cidr;
if (cidr) {
  const prefix = Number(cidr.split("/")[1]);
  const minimum = ip.startsWith("10.") ? 8 : ip.startsWith("172.") ? 12 : 16;
  allowed.addSubnet(ip, Math.max(minimum, prefix));
}
const local = "127.0.0.1:" + port,
  host = ip + ":" + port,
  url = "https://" + host;
const localIPs = new Set(["127.0.0.1", ...ips.map((i) => i.ip)]);
export { localIPs, allowed, port, ip, local, url };
