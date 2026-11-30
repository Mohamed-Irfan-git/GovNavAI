import type { KeyboardEvent } from "react";

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * Arrow keys for a role="radiogroup" of buttons (WAI-ARIA radio group pattern): Left/Up and
 * Right/Down move to the previous or next option and select it, Home and End jump to the
 * first and last. Pair it with a roving tabindex (0 on the checked option, -1 on the rest),
 * so the group is one Tab stop.
 */
export function radioGroupKeyDown<T>(e: KeyboardEvent<HTMLElement>, options: readonly T[], current: T, select: (v: T) => void) {
  const at = options.indexOf(current);
  let next: number;
  if (e.key in STEP) next = (at + (STEP[e.key] ?? 0) + options.length) % options.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = options.length - 1;
  else return;
  e.preventDefault();
  const value = options[next];
  if (value === undefined) return;
  select(value);
  e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
}
