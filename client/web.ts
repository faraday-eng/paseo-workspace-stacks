import { Platform } from "react-native";
import { z } from "zod";

// z.custom passes the original value through, so methods keep their `this`; a z.object parse
// would hand back a copy, and calling a browser method on the copy throws "Illegal invocation".
const hasMatchMedia = z.custom<{ matchMedia(query: string): unknown }>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    "matchMedia" in value &&
    typeof value.matchMedia === "function",
);
const hasMatches = z.custom<{ matches(selector: string): unknown }>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    "matches" in value &&
    typeof value.matches === "function",
);
const mediaQueryList = z.object({ matches: z.boolean() });
const focusEvent = z.object({ target: hasMatches });

function mediaMatches(query: string): boolean | null {
  const browser = hasMatchMedia.safeParse(globalThis);
  if (!browser.success) {
    return null;
  }
  const result = mediaQueryList.safeParse(browser.data.matchMedia(query));
  return result.success ? result.data.matches : null;
}

/**
 * Whether row controls can wait for hover. Not on native touch, nor in a browser whose primary
 * pointer can't hover, nor on any device with a touchscreen: a touch laptop reports its mouse as
 * primary, but a tap there never hovers. Checked on every render, since pointers can be plugged
 * in and out.
 */
export function controlsCanWaitForHover(): boolean {
  if (Platform.OS !== "web") {
    return false;
  }
  const primaryCanHover = mediaMatches("(hover: hover)") ?? true;
  const hasTouch = mediaMatches("(any-pointer: coarse)") ?? false;
  return primaryCanHover && !hasTouch;
}

/** Whether a focus event came from the keyboard rather than a click; always true on native. */
export function isKeyboardFocus(event: unknown): boolean {
  if (Platform.OS !== "web") {
    return true;
  }
  const parsed = focusEvent.safeParse(event);
  if (!parsed.success) {
    return true;
  }
  return parsed.data.target.matches(":focus-visible") === true;
}
