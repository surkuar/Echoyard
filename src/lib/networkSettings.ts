/**
 * How the server reaches APIs (#59): a proxy, client certificates and a custom
 * CA. The settings live on the server (see settingsStore); passwords and
 * passphrases are never sent back to the browser.
 */

export type ProxyMode =
  /** Connect directly. */
  | "none"
  /** Use HTTPS_PROXY, HTTP_PROXY and NO_PROXY from the server's environment. */
  | "env"
  | "custom";

export interface ProxySettings {
  mode: ProxyMode;
  url: string;
  username: string;
  password: string;
  /** Hosts to reach directly in "custom" mode, separated by commas. */
  noProxy: string;
}

export interface ClientCert {
  id: string;
  enabled: boolean;
  /** "api.example.com", "*.example.com", either with an optional ":port". */
  host: string;
  type: "pem" | "pfx";
  /** Paths on the server. */
  certFile: string;
  keyFile: string;
  pfxFile: string;
  passphrase: string;
}

export interface NetworkSettings {
  proxy: ProxySettings;
  /** A PEM file of extra certificate authorities to trust. */
  caFile: string;
  clientCerts: ClientCert[];
}

/** What the browser is shown: whether a secret is saved, not the secret. */
export interface PublicSettings {
  proxy: Omit<ProxySettings, "password"> & { hasPassword: boolean };
  caFile: string;
  clientCerts: (Omit<ClientCert, "passphrase"> & { hasPassphrase: boolean })[];
}

/** What the browser saves. A secret left undefined keeps the saved one. */
export interface SettingsUpdate {
  proxy: Omit<ProxySettings, "password"> & { password?: string };
  caFile: string;
  clientCerts: (Omit<ClientCert, "passphrase"> & { passphrase?: string })[];
}

export const DEFAULT_NO_PROXY = "localhost, 127.0.0.1, [::1]";

export const defaultSettings = (): NetworkSettings => ({
  proxy: {
    mode: "none",
    url: "",
    username: "",
    password: "",
    noProxy: DEFAULT_NO_PROXY,
  },
  caFile: "",
  clientCerts: [],
});

const HOST_PATTERN =
  /^(\*\.)?([a-z0-9_-]+(\.[a-z0-9_-]+)*|\[[0-9a-f:.]+\])(:\d{1,5})?$/i;

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** A secret: the new text, or the saved one when none is given. */
const secret = (v: unknown, saved = "") => (typeof v === "string" ? v : saved);

function checkProxyUrl(text: string): void {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("The proxy URL should look like http://proxy.local:8080.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error("Only http:// and https:// proxies are supported.");
  if (url.username || url.password)
    throw new Error(
      "Put the proxy login in the Username and Password fields, not the URL.",
    );
}

function parseCert(
  input: unknown,
  previous: ClientCert[],
  i: number,
): ClientCert {
  const c = isObj(input) ? input : {};
  const id = str(c.id) || `cert-${i + 1}`;
  const cert: ClientCert = {
    id,
    enabled: c.enabled !== false,
    host: str(c.host).toLowerCase(),
    type: c.type === "pfx" ? "pfx" : "pem",
    certFile: str(c.certFile),
    keyFile: str(c.keyFile),
    pfxFile: str(c.pfxFile),
    passphrase: secret(
      c.passphrase,
      previous.find((p) => p.id === id)?.passphrase,
    ),
  };
  if (!cert.enabled) return cert;
  if (!HOST_PATTERN.test(cert.host))
    throw new Error(
      `Client certificate ${i + 1}: give a host such as api.example.com, *.example.com or localhost:8443, without https:// or a path.`,
    );
  if (cert.type === "pfx" && !cert.pfxFile)
    throw new Error(`Client certificate for ${cert.host}: give the PFX file.`);
  if (cert.type === "pem" && (!cert.certFile || !cert.keyFile))
    throw new Error(
      `Client certificate for ${cert.host}: give both the certificate and the key file.`,
    );
  return cert;
}

/** Check settings from the browser or the file. Throws a readable message. */
export function parseSettings(
  input: unknown,
  previous: NetworkSettings = defaultSettings(),
): NetworkSettings {
  if (!isObj(input)) throw new Error("The settings aren't an object.");
  const p = isObj(input.proxy) ? input.proxy : {};
  const proxy: ProxySettings = {
    mode: p.mode === "env" || p.mode === "custom" ? p.mode : "none",
    url: str(p.url),
    username: str(p.username),
    password: secret(p.password, previous.proxy.password),
    noProxy:
      typeof p.noProxy === "string" ? p.noProxy.trim() : DEFAULT_NO_PROXY,
  };
  if (proxy.mode === "custom") checkProxyUrl(proxy.url);
  const certs = Array.isArray(input.clientCerts) ? input.clientCerts : [];
  return {
    proxy,
    caFile: str(input.caFile),
    clientCerts: certs.map((c, i) => parseCert(c, previous.clientCerts, i)),
  };
}

export function publicSettings({
  proxy: { password, ...proxy },
  caFile,
  clientCerts,
}: NetworkSettings): PublicSettings {
  return {
    proxy: { ...proxy, hasPassword: !!password },
    caFile,
    clientCerts: clientCerts.map(({ passphrase, ...c }) => ({
      ...c,
      hasPassphrase: !!passphrase,
    })),
  };
}

const portOf = (url: URL) =>
  url.port || (url.protocol === "https:" ? "443" : "80");

/** "host:port" or "host" (IPv6 in brackets) split apart. */
function splitHost(pattern: string): { host: string; port?: string } {
  const m = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(pattern);
  return m ? { host: m[1], port: m[2] } : { host: pattern };
}

/** Whether a client certificate's host pattern covers `url`. */
export function matchesHost(url: URL, pattern: string): boolean {
  const { host, port } = splitHost(pattern.toLowerCase());
  if (port && port !== portOf(url)) return false;
  return host.startsWith("*.")
    ? url.hostname.endsWith(host.slice(1))
    : url.hostname === host;
}

export const isLoopback = (url: URL) =>
  url.hostname === "localhost" ||
  url.hostname === "[::1]" ||
  /^127(\.\d{1,3}){3}$/.test(url.hostname);

/**
 * Whether a no-proxy list covers `url`. As curl does: "*" is everything, and a
 * domain also covers its subdomains. Address ranges aren't supported.
 */
export function bypassesProxy(url: URL, noProxy: string): boolean {
  return noProxy
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
    .some((entry) => {
      if (entry === "*") return true;
      // A bare IPv6 address has several colons and no port.
      const { host, port } =
        entry.split(":").length > 2 && !entry.startsWith("[")
          ? { host: `[${entry}]`, port: undefined }
          : splitHost(entry);
      if (port && port !== portOf(url)) return false;
      const domain = host.replace(/^\*?\./, "");
      return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
    });
}

export interface ProxyChoice {
  /** Without any login. */
  url: string;
  /** The Proxy-Authorization header's value. */
  token?: string;
}

const basic = (username: string, password: string) =>
  `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;

/** The environment's proxy for `url`, if any. */
function envProxy(
  url: URL,
  env: Record<string, string | undefined>,
): ProxyChoice | null {
  // A proxy elsewhere can't reach this machine, mock servers included.
  const noProxy = env.no_proxy || env.NO_PROXY || "";
  if (isLoopback(url) || bypassesProxy(url, noProxy)) return null;
  const value =
    url.protocol === "https:"
      ? env.https_proxy || env.HTTPS_PROXY
      : env.http_proxy || env.HTTP_PROXY;
  if (!value) return null;
  let proxy: URL;
  try {
    proxy = new URL(value.includes("://") ? value : `http://${value}`);
  } catch {
    throw new Error("The proxy in the server's environment isn't a valid URL.");
  }
  const { username, password } = proxy;
  proxy.username = "";
  proxy.password = "";
  return {
    url: proxy.origin,
    ...(username || password
      ? {
          token: basic(
            decodeURIComponent(username),
            decodeURIComponent(password),
          ),
        }
      : {}),
  };
}

/** Which proxy a request for `url` goes through, or null to go direct. */
export function proxyFor(
  url: URL,
  { proxy }: NetworkSettings,
  env: Record<string, string | undefined> = {},
): ProxyChoice | null {
  if (proxy.mode === "env") return envProxy(url, env);
  if (proxy.mode !== "custom" || bypassesProxy(url, proxy.noProxy)) return null;
  return {
    url: proxy.url,
    ...(proxy.username || proxy.password
      ? { token: basic(proxy.username, proxy.password) }
      : {}),
  };
}

/** Whether any request could need more than a plain connection. */
export const changesConnections = (s: NetworkSettings): boolean =>
  s.proxy.mode !== "none" || !!s.caFile || s.clientCerts.some((c) => c.enabled);
