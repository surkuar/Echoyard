/** Trigger a browser download of `data` as a pretty-printed JSON file. */
export function downloadJson(filename: string, data: unknown): void {
  downloadText(filename, JSON.stringify(data, null, 2), "application/json");
}

/** Trigger a browser download of `text` as a file of the given type. */
export function downloadText(
  filename: string,
  text: string,
  type: string,
): void {
  downloadBlob(filename, new Blob([text], { type }));
}

/** A filesystem-friendly name, e.g. "My API" -> "My_API". */
export function safeFilename(name: string): string {
  return (
    name
      .trim()
      .replace(/[^\w.-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "collection"
  );
}

/** Trigger a browser download of a Blob. */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
