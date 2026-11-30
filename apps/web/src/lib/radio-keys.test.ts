import type { KeyboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { radioGroupKeyDown } from "./radio-keys";

function group(n: number) {
  const el = document.createElement("div");
  for (let i = 0; i < n; i += 1) {
    const b = document.createElement("button");
    b.setAttribute("role", "radio");
    el.append(b);
  }
  document.body.append(el);
  return el;
}

function press(el: HTMLElement, key: string) {
  const preventDefault = vi.fn();
  return { key, currentTarget: el, preventDefault } as unknown as KeyboardEvent<HTMLElement> & { preventDefault: typeof preventDefault };
}

describe("radioGroupKeyDown", () => {
  const options = ["si", "ta", "en"] as const;

  it("moves to and selects the next and previous option, wrapping round", () => {
    const el = group(3);
    const select = vi.fn();
    radioGroupKeyDown(press(el, "ArrowRight"), options, "si", select);
    expect(select).toHaveBeenLastCalledWith("ta");
    expect(document.activeElement).toBe(el.children[1]);
    radioGroupKeyDown(press(el, "ArrowLeft"), options, "si", select);
    expect(select).toHaveBeenLastCalledWith("en");
    radioGroupKeyDown(press(el, "ArrowDown"), options, "en", select);
    expect(select).toHaveBeenLastCalledWith("si");
    radioGroupKeyDown(press(el, "End"), options, "si", select);
    expect(select).toHaveBeenLastCalledWith("en");
  });

  it("leaves other keys alone", () => {
    const el = group(3);
    const select = vi.fn();
    const e = press(el, "Tab");
    radioGroupKeyDown(e, options, "si", select);
    expect(select).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
});
