/**
 * Workspace metadata key that files a workspace under another workspace on the same host,
 * overriding the creator Paseo recorded. Set by the add_to_group agent tool or the row's
 * "Move under…" action; `null` returns the workspace to its recorded creator.
 */
export const GROUP_UNDER_KEY = "workspaceStacks.groupUnder";

/** The workspace id a workspace is filed under, or null when it follows its recorded creator. */
export function groupUnderOf(
  metadata: Readonly<Record<string, unknown>> | null | undefined,
): string | null {
  const value = metadata?.[GROUP_UNDER_KEY];
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }
  return value.trim();
}
