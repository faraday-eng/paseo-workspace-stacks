import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";

export function isShownInSidebar(workspace: PluginWorkspaceSnapshot): boolean {
  return !workspace.background && workspace.archivingAt === null;
}

function timestamp(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The latest known activity, or null when an older host sent no timestamps. */
export function lastActivityAt(workspace: PluginWorkspaceSnapshot): number | null {
  const known = [workspace.statusEnteredAt, workspace.lastPromptAt, workspace.createdAt]
    .map(timestamp)
    .filter((value): value is number => value !== null);
  if (known.length === 0) {
    return null;
  }
  return Math.max(...known);
}

export function byMostRecentActivity(
  left: PluginWorkspaceSnapshot,
  right: PluginWorkspaceSnapshot,
): number {
  return (lastActivityAt(right) ?? 0) - (lastActivityAt(left) ?? 0);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "now", "5m", "3h", "2d", as in Paseo's own sidebar. */
export function formatAge(milliseconds: number): string {
  if (milliseconds < MINUTE) {
    return "now";
  }
  if (milliseconds < HOUR) {
    return `${Math.floor(milliseconds / MINUTE)}m`;
  }
  if (milliseconds < DAY) {
    return `${Math.floor(milliseconds / HOUR)}h`;
  }
  return `${Math.floor(milliseconds / DAY)}d`;
}
