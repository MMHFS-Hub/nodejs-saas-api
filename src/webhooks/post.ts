import { lookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/** Networks that nobody outside may reach through this server. */
const inside = new BlockList();
for (const [network, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  inside.addSubnet(network, bits, "ipv4");
}
for (const [network, bits] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  inside.addSubnet(network, bits, "ipv6");
}

export const isInside = (address: string) =>
  inside.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

/**
 * Looks up a name, and refuses it if it leads into the own network. The
 * connection uses exactly the address that was checked, so a name that changes
 * its address in between is no way around it.
 */
const outsideOnly: LookupFunction = (name, options, done) => {
  lookup(name, { ...options, all: true }, (error, addresses) => {
    if (error) return done(error, "", 0);
    const [first] = addresses;
    if (!first || addresses.some(({ address }) => isInside(address))) {
      return done(new Error(`${name} is not on the internet.`), "", 0);
    }
    if (options.all) return done(null, addresses);
    done(null, first.address, first.family);
  });
};

/** Sends a message to another program, and returns the status of its answer. */
export function postOutside(
  url: string,
  body: string,
  headers: Record<string, string>,
): Promise<number> {
  const { hostname } = new URL(url);
  const address = hostname.replace(/^\[|\]$/g, "");

  return new Promise((resolve, reject) => {
    // A plain address in the link is not looked up, so it is checked here.
    if (isIP(address) && isInside(address)) {
      return reject(new Error(`${address} is not on the internet.`));
    }

    const sent = request(
      url,
      {
        method: "POST",
        headers: { ...headers, "content-length": Buffer.byteLength(body) },
        lookup: outsideOnly,
        timeout: 10_000,
      },
      (answer) => {
        // Only the status counts. Redirects are not followed.
        answer.resume();
        resolve(answer.statusCode ?? 0);
      },
    );
    sent.on("timeout", () => sent.destroy(new Error("No answer in time.")));
    sent.on("error", reject);
    sent.end(body);
  });
}
