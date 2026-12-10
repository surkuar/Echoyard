/** Common request headers offered as autocomplete in the Headers tab. */
export const COMMON_HEADERS = [
  "Accept",
  "Accept-Encoding",
  "Accept-Language",
  "Authorization",
  "Cache-Control",
  "Connection",
  "Content-Type",
  "Cookie",
  "If-Match",
  "If-Modified-Since",
  "If-None-Match",
  "Origin",
  "Pragma",
  "Referer",
  "User-Agent",
  "X-API-Key",
  "X-Correlation-ID",
  "X-Request-ID",
  "X-Requested-With",
];

const MIME = [
  "application/json",
  "application/xml",
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
  "text/html",
  "*/*",
];

const VALUES: Record<string, string[]> = {
  accept: MIME,
  "content-type": MIME,
  "accept-encoding": ["gzip, deflate, br", "gzip", "identity"],
  "accept-language": ["en-US,en;q=0.9", "en"],
  authorization: ["Bearer {{token}}", "Basic "],
  "cache-control": ["no-cache", "no-store", "max-age=0"],
  connection: ["keep-alive", "close"],
  pragma: ["no-cache"],
  "x-requested-with": ["XMLHttpRequest"],
};

export function headerValueSuggestions(key: string): string[] {
  return VALUES[key.trim().toLowerCase()] ?? [];
}
