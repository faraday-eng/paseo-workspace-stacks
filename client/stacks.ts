import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import type { Group, GroupKey, WorkspaceRef } from "@getpaseo/plugin/client";

// Agents write these keys with Paseo's create_workspace / update_workspace metadata.
const STACK_KEY = "stack";
const STACK_ORDER_KEY = "stackOrder";
const STACK_NOTE_KEY = "stackNote";

const NAMED_PREFIX = "named:";
const CREATOR_PREFIX = "creator:";
const TREE_GROUP_PREFIX = "tree:";

/** Stack names that other workspaces inherit, read from one lookup query over all workspaces. */
export interface StackLookups {
  stackByWorkspaceKey: ReadonlyMap<string, string>;
  /** A creator's stack is the stack of its earliest-created named child. */
  stackByCreatorKey: ReadonlyMap<string, string>;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function isShownInSidebar(workspace: PluginWorkspaceSnapshot): boolean {
  return !workspace.background && workspace.archivingAt === null;
}

export function ownStackName(workspace: PluginWorkspaceSnapshot): string | null {
  return nonEmptyString(workspace.metadata[STACK_KEY]);
}

export function stackNote(workspace: PluginWorkspaceSnapshot): string | null {
  return nonEmptyString(workspace.metadata[STACK_NOTE_KEY]);
}

export function stackOrder(workspace: PluginWorkspaceSnapshot): number | null {
  const value = workspace.metadata[STACK_ORDER_KEY];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** groupBy for the lookup query; pair it with `orderBy: "createdAt"` and pass its groups to `buildStackLookups`. */
export function namedStackLookupKeys(workspace: PluginWorkspaceSnapshot): GroupKey[] {
  const name = ownStackName(workspace);
  if (name === null) {
    return [];
  }
  const ownKey = { key: `${NAMED_PREFIX}${workspace.ref.key}`, title: name };
  if (workspace.parentWorkspace === null) {
    return [ownKey];
  }
  return [ownKey, { key: `${CREATOR_PREFIX}${workspace.parentWorkspace.key}`, title: name }];
}

function lookupEntries(
  groups: readonly Group<WorkspaceRef>[],
  prefix: string,
): Map<string, string> {
  const entries = groups.flatMap((group): [string, string][] => {
    if (!group.key.startsWith(prefix) || group.title === null) {
      return [];
    }
    return [[group.key.slice(prefix.length), group.title]];
  });
  return new Map(entries);
}

export function buildStackLookups(groups: readonly Group<WorkspaceRef>[]): StackLookups {
  return {
    stackByWorkspaceKey: lookupEntries(groups, NAMED_PREFIX),
    stackByCreatorKey: lookupEntries(groups, CREATOR_PREFIX),
  };
}

function creatorStackName(creatorKey: string, lookups: StackLookups): string | null {
  return (
    lookups.stackByWorkspaceKey.get(creatorKey) ?? lookups.stackByCreatorKey.get(creatorKey) ?? null
  );
}

/**
 * The one place that decides which stack a workspace joins, in this order:
 * 1. its own `stack`;
 * 2. the stack its own children were named into, so a session stays with the PRs it opened even
 *    when a sibling of it was named into another stack;
 * 3. its creator's stack, own or from the creator's children. Only one creator level is followed.
 */
function stackNameFor(workspace: PluginWorkspaceSnapshot, lookups: StackLookups): string | null {
  const own = ownStackName(workspace);
  if (own !== null) {
    return own;
  }
  const fromOwnChildren = lookups.stackByCreatorKey.get(workspace.ref.key);
  if (fromOwnChildren !== undefined) {
    return fromOwnChildren;
  }
  if (workspace.parentWorkspace === null) {
    return null;
  }
  return creatorStackName(workspace.parentWorkspace.key, lookups);
}

/** Workspaces in no stack group with the workspace that created them, which leads the group. */
export function stackGroup(workspace: PluginWorkspaceSnapshot, lookups: StackLookups): GroupKey {
  const name = stackNameFor(workspace, lookups);
  if (name !== null) {
    // Keyed by project name so one stack spans the same project on several hosts.
    return { key: `stack:${workspace.projectDisplayName}:${name}`, title: name };
  }
  const creatorKey = workspace.parentWorkspace?.key ?? workspace.ref.key;
  return { key: `${TREE_GROUP_PREFIX}${creatorKey}` };
}

export function treeCreatorKey(groupKey: string): string | null {
  if (!groupKey.startsWith(TREE_GROUP_PREFIX)) {
    return null;
  }
  return groupKey.slice(TREE_GROUP_PREFIX.length);
}

function timestamp(value: string | null): number {
  if (value === null) {
    return 0;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function lastActivity(workspace: PluginWorkspaceSnapshot): number {
  return Math.max(
    timestamp(workspace.statusEnteredAt),
    timestamp(workspace.lastPromptAt),
    timestamp(workspace.createdAt),
  );
}

export function byMostRecentActivity(
  left: PluginWorkspaceSnapshot,
  right: PluginWorkspaceSnapshot,
): number {
  return lastActivity(right) - lastActivity(left);
}

/** Explicit `stackOrder` ascending, then unordered workspaces by creation time. */
export function byStackPosition(
  left: PluginWorkspaceSnapshot,
  right: PluginWorkspaceSnapshot,
): number {
  const leftOrder = stackOrder(left);
  const rightOrder = stackOrder(right);
  if (leftOrder !== null && rightOrder === null) {
    return -1;
  }
  if (leftOrder === null && rightOrder !== null) {
    return 1;
  }
  if (leftOrder !== null && rightOrder !== null && leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }
  return timestamp(left.createdAt) - timestamp(right.createdAt);
}

const urgencyRank: Record<WorkspaceIndicator, number> = {
  failed: 0,
  needs_input: 1,
  attention: 2,
  running: 3,
  waiting: 4,
  done: 5,
};

// A newer Paseo can report a status this build doesn't know; rank it with "done".
function urgencyOf(indicator: WorkspaceIndicator): number {
  return urgencyRank[indicator] ?? urgencyRank.done;
}

export function byUrgency(left: PluginWorkspaceSnapshot, right: PluginWorkspaceSnapshot): number {
  return urgencyOf(left.indicator) - urgencyOf(right.indicator);
}
