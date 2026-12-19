import type { ProxyResponse } from "./types";

/** How a response body can be previewed, if at all. */
export type PreviewKind = "image" | "pdf" | "audio" | "video" | "html";

const mimeOf = (contentType: string) =>
  contentType.split(";")[0].trim().toLowerCase();

export function previewKind(contentType: string): PreviewKind | null {
  const mime = mimeOf(contentType);
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (mime === "text/html" || mime === "application/xhtml+xml") return "html";
  return null;
}

const EXTENSIONS: Record<string, string> = {
  "application/json": "json",
  "application/xml": "xml",
  "text/xml": "xml",
  "text/html": "html",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/css": "css",
  "text/javascript": "js",
  "application/javascript": "js",
  "application/yaml": "yaml",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/gzip": "gz",
  "application/octet-stream": "bin",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/x-icon": "ico",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

/** The filename from a Content-Disposition header, if it names one. */
export function dispositionFilename(header: string): string | undefined {
  const star = /filename\*\s*=\s*([^;]+)/i.exec(header);
  if (star) {
    // RFC 5987: charset'lang'percent-encoded
    const value = star[1].trim().replace(/^"|"$/g, "");
    const encoded = value.includes("'")
      ? value.slice(value.lastIndexOf("'") + 1)
      : value;
    try {
      return decodeURIComponent(encoded) || undefined;
    } catch {
      // fall through to filename=
    }
  }
  const plain = /filename\s*=\s*("((?:\\.|[^"\\])*)"|[^;]+)/i.exec(header);
  if (!plain) return undefined;
  const name = (plain[2] ?? plain[1]).replace(/\\(.)/g, "$1").trim();
  return name || undefined;
}

/** Only a base name, without folders or characters that files can't have. */
function cleanName(name: string): string {
  return name
    .split(/[/\\]/)
    .pop()!
    .replace(/[<>:"|?*\u0000-\u001f]/g, "_")
    .replace(/^\.+/, "")
    .trim();
}

/**
 * A filename for saving a response: from Content-Disposition, else the last
 * part of the URL's path, else "response". Adds an extension from the
 * content type when the name has none.
 */
export function responseFilename(
  result: Pick<ProxyResponse, "headers" | "url" | "contentType">,
): string {
  const disposition = result.headers.find(
    ([k]) => k.toLowerCase() === "content-disposition",
  )?.[1];
  let name = disposition
    ? cleanName(dispositionFilename(disposition) ?? "")
    : "";
  if (!name) {
    try {
      const last = new URL(result.url).pathname.split("/").pop() ?? "";
      name = cleanName(decodeURIComponent(last));
    } catch {
      name = "";
    }
  }
  if (!name) name = "response";
  const ext = EXTENSIONS[mimeOf(result.contentType)];
  if (ext && !/\.[a-z0-9]{1,8}$/i.test(name)) name += `.${ext}`;
  return name;
}

/** The response body as bytes, as the server sent them. */
export function responseBytes(
  result: Pick<ProxyResponse, "body" | "bodyEncoding" | "rawBody">,
): Uint8Array<ArrayBuffer> {
  if (result.bodyEncoding === "utf8" && result.rawBody === undefined)
    return new TextEncoder().encode(result.body);
  const bin = atob(result.rawBody ?? result.body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** The response body as a Blob of its own content type. */
export function responseBlob(
  result: Pick<
    ProxyResponse,
    "body" | "bodyEncoding" | "rawBody" | "contentType"
  >,
): Blob {
  return new Blob([responseBytes(result)], {
    type: mimeOf(result.contentType) || "application/octet-stream",
  });
}

/** The response body as a data: URL, for previews (no URL to revoke). */
export function responseDataUrl(
  result: Pick<ProxyResponse, "body" | "bodyEncoding" | "contentType">,
): string {
  const mime = mimeOf(result.contentType) || "application/octet-stream";
  return result.bodyEncoding === "base64"
    ? `data:${mime};base64,${result.body}`
    : `data:${mime};charset=utf-8,${encodeURIComponent(result.body)}`;
}
