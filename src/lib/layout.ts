/** Sizes and limits of the resizable layout (#22). */

/** Below this window width the sidebar is a drawer over the workspace. */
export const NARROW_QUERY = "(max-width: 1023px)";
/** From this width up, request and response can sit side by side. */
export const WIDE_QUERY = "(min-width: 1280px)";

export const SIDEBAR_WIDTH = { min: 224, max: 520, initial: 288 };
/** The request pane's share of the space, in percent. */
export const PANE_SPLIT = { min: 20, max: 80, initial: 50 };

/** `value` kept within the limits, as a whole number. */
export function clampSize(
  value: number,
  { min, max, initial }: { min: number; max: number; initial: number },
): number {
  if (!Number.isFinite(value)) return initial;
  return Math.round(Math.min(max, Math.max(min, value)));
}

/**
 * The size a splitter moves to for a key press, or null if the key isn't one
 * of its keys. `axis` is the direction the splitter moves in.
 */
export function splitterKey(
  key: string,
  axis: "x" | "y",
  value: number,
  limits: { min: number; max: number; initial: number },
  step: number,
): number | null {
  const [less, more] =
    axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
  if (key === less) return clampSize(value - step, limits);
  if (key === more) return clampSize(value + step, limits);
  if (key === "Home") return limits.min;
  if (key === "End") return limits.max;
  if (key === "Enter") return limits.initial;
  return null;
}
