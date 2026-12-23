import { readFile } from "node:fs/promises";
import tls from "node:tls";
import { Agent, type Dispatcher, ProxyAgent } from "undici";
import { matchesHost, type NetworkSettings, proxyFor } from "./networkSettings";

/** Something in the network settings that stops a request being sent. */
export class SettingsError extends Error {}

async function read(file: string, what: string): Promise<Buffer> {
  try {
    return await readFile(file);
  } catch (err) {
    throw new SettingsError(
      `Couldn't read the ${what} file "${file}" (${(err as NodeJS.ErrnoException).code}). Check the network settings.`,
    );
  }
}

/** The usual authorities plus the user's own, which `ca` would replace. */
const withCa = (extra: Buffer): (string | Buffer)[] => [
  ...(tls.getCACertificates?.("default") ?? tls.rootCertificates),
  extra,
];

/**
 * The TLS options the settings give `url`: extra authorities, its client
 * certificate, and no certificate check when `insecure`.
 */
export async function tlsOptions(
  url: URL,
  settings: NetworkSettings,
  insecure: boolean,
) {
  const connect: tls.ConnectionOptions = {};
  let ca: (string | Buffer)[] | undefined;
  if (settings.caFile)
    ca = withCa(await read(settings.caFile, "CA certificate"));
  if (ca) connect.ca = ca;

  const cert =
    url.protocol === "https:"
      ? settings.clientCerts.find((c) => c.enabled && matchesHost(url, c.host))
      : undefined;
  if (cert) {
    if (cert.type === "pfx") connect.pfx = await read(cert.pfxFile, "PFX");
    else {
      connect.cert = await read(cert.certFile, "client certificate");
      connect.key = await read(cert.keyFile, "client key");
    }
    if (cert.passphrase) connect.passphrase = cert.passphrase;
  }
  if (insecure) connect.rejectUnauthorized = false;
  return { connect, ca };
}

/**
 * The connections for one request and its redirects. Each URL gets only what
 * applies to its host, so a client certificate isn't offered to another, and
 * the certificate check is only skipped for `insecureOrigin`. With `single`,
 * each origin gets one kept-alive connection, which NTLM needs: it
 * authenticates the connection, not the request.
 */
export function createConnections(
  settings: NetworkSettings,
  insecureOrigin?: string,
  { single = false } = {},
) {
  const made = new Map<string, Dispatcher | undefined>();

  const create = async (
    url: URL,
    tunnel: boolean,
  ): Promise<Dispatcher | undefined> => {
    let proxy;
    try {
      proxy = proxyFor(url, settings, process.env);
    } catch (err) {
      throw new SettingsError((err as Error).message);
    }
    const { connect, ca } = await tlsOptions(
      url,
      settings,
      url.origin === insecureOrigin,
    );

    const custom = Object.keys(connect).length > 0;
    if (proxy)
      return new ProxyAgent({
        uri: proxy.url,
        token: proxy.token,
        // Plain HTTP goes to the proxy as is; HTTPS and WebSockets are
        // tunnelled through it.
        proxyTunnel: tunnel || url.protocol === "https:",
        ...(custom ? { requestTls: connect } : {}),
        ...(ca ? { proxyTls: { ca } } : {}),
        ...(single ? { connections: 1 } : {}),
      });
    if (single) return new Agent({ connect, connections: 1 });
    return custom ? new Agent({ connect }) : undefined;
  };

  return {
    /** Undefined: connect the ordinary way. */
    async dispatcherFor(
      url: URL,
      { tunnel = false } = {},
    ): Promise<Dispatcher | undefined> {
      if (!made.has(url.origin))
        made.set(url.origin, await create(url, tunnel));
      return made.get(url.origin);
    },
    /** " (through the proxy …)" for error messages, or "". */
    via(url: URL): string {
      const proxy = proxyFor(url, settings, process.env);
      return proxy ? ` (through the proxy ${new URL(proxy.url).host})` : "";
    },
    close(): void {
      for (const d of made.values()) void d?.destroy();
    },
  };
}
