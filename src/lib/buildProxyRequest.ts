import type { ProxyRequest, RequestDraft } from "./types";

/** Turn the editable draft into the wire format the proxy expects. */
export function buildProxyRequest(draft: RequestDraft): ProxyRequest {
  const headers: [string, string][] = draft.headers
    .filter((h) => h.enabled && h.key)
    .map((h) => [h.key, h.value]);

  let body: ProxyRequest["body"];
  const b = draft.body;
  if (b.mode === "raw") {
    body = { type: "text", text: b.raw };
    const hasCT = headers.some(([k]) => k.toLowerCase() === "content-type");
    if (!hasCT) {
      const ct = {
        json: "application/json",
        xml: "application/xml",
        text: "text/plain",
      }[b.rawLanguage];
      headers.push(["Content-Type", ct]);
    }
  } else if (b.mode === "urlencoded") {
    body = {
      type: "urlencoded",
      fields: b.urlencoded
        .filter((f) => f.enabled && f.key)
        .map((f) => [f.key, f.value]),
    };
  } else if (b.mode === "form-data") {
    body = {
      type: "form-data",
      fields: b.formData
        .filter((f) => f.enabled && f.key)
        .map((f) => [f.key, f.value]),
    };
  }

  let url = draft.url.trim();
  if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;

  return { method: draft.method, url, headers, body };
}
