import { describe, expect, it } from "vitest";
import { clampSize, PANE_SPLIT, splitterKey } from "./layout";

describe("clampSize", () => {
  it("keeps a size within its limits", () => {
    expect(clampSize(5, PANE_SPLIT)).toBe(20);
    expect(clampSize(95, PANE_SPLIT)).toBe(80);
    expect(clampSize(33.4, PANE_SPLIT)).toBe(33);
    expect(clampSize(NaN, PANE_SPLIT)).toBe(50);
  });
});

describe("splitterKey", () => {
  const press = (key: string, axis: "x" | "y" = "x", value = 50) =>
    splitterKey(key, axis, value, PANE_SPLIT, 5);

  it("moves along its own axis only", () => {
    expect(press("ArrowLeft")).toBe(45);
    expect(press("ArrowRight")).toBe(55);
    expect(press("ArrowUp")).toBeNull();
    expect(press("ArrowUp", "y")).toBe(45);
    expect(press("ArrowDown", "y")).toBe(55);
    expect(press("ArrowRight", "y")).toBeNull();
  });

  it("jumps to the ends and resets, and stops at the limits", () => {
    expect(press("Home")).toBe(20);
    expect(press("End")).toBe(80);
    expect(press("Enter", "x", 70)).toBe(50);
    expect(press("ArrowRight", "x", 79)).toBe(80);
    expect(press("a")).toBeNull();
  });
});
