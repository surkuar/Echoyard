/**
 * File and folder names for the workspace (#51), safe on Windows, macOS and
 * Linux, so a repository can be shared between them.
 */

const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

export function safeName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "-")
    .slice(0, 80)
    .replace(/^[\s.]+|[\s.]+$/g, "");
  if (!cleaned) return "untitled";
  return WINDOWS_DEVICE.test(cleaned) ? `_${cleaned}` : cleaned;
}

/** Whether `current` is `base`, or `base` numbered to tell it apart. */
export function namedAfter(current: string, base: string): boolean {
  const c = current.toLowerCase();
  const b = base.toLowerCase();
  return (
    c === b || (c.startsWith(`${b} `) && /^\d+$/.test(c.slice(b.length + 1)))
  );
}

export interface Named {
  /** The name it wants, without the extension. */
  base: string;
  /** The name it has in this directory now, if it is already there. */
  current?: string;
  /** Keep `current` even though it doesn't follow from `base`. */
  keep?: boolean;
}

/**
 * A different name for each item, ignoring case. Items keep the name they
 * have while it still fits; `taken` says which names are otherwise in use.
 */
export function assignNames(
  items: Named[],
  taken: (name: string) => boolean,
): string[] {
  const used = new Set<string>();
  const free = (name: string) => !used.has(name.toLowerCase()) && !taken(name);
  const claim = (name: string) => {
    used.add(name.toLowerCase());
    return name;
  };
  const names = items.map(({ base, current, keep }) =>
    current !== undefined &&
    (keep || namedAfter(current, base)) &&
    free(current)
      ? claim(current)
      : undefined,
  );
  return items.map(({ base }, i) => {
    if (names[i] !== undefined) return names[i];
    let name = base;
    for (let n = 2; !free(name); n++) name = `${base} ${n}`;
    return claim(name);
  });
}
