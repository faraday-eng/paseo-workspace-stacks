import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { WorkspaceRef } from "@getpaseo/plugin/client";
import type { LineageById } from "./host-feed";

/** The group key of workspaces nobody created. */
export const NO_CREATOR = "no-creator";

/**
 * A workspace in the tree. "workspace" is shown in the sidebar. "absent" is a creator the sidebar
 * doesn't show: archived, or live but hidden (background or being archived), known from the host
 * feed. It exists only because live workspaces hang under it.
 */
export type TreeNode =
  | { kind: "workspace"; key: string; reference: WorkspaceRef; children: readonly TreeNode[] }
  | {
      kind: "absent";
      key: string;
      title: string | null;
      archived: boolean;
      /** Address key of its project, when the feed knows it. */
      projectKey: string | null;
      children: readonly TreeNode[];
    };

interface Address {
  hostId: string;
  id: string;
}

interface BuildForestInput {
  /** Every visible workspace, on every host and project, grouped by `creatorKey`. */
  childrenByCreatorKey: ReadonlyMap<string, readonly WorkspaceRef[]>;
  lineageByHost: ReadonlyMap<string, LineageById>;
  /** Position of each visible workspace's ref key, most recently active first. */
  activityRankByRefKey: ReadonlyMap<string, number>;
}

interface ArchivedChainInput {
  missingKeys: readonly string[];
  isVisible: (key: string) => boolean;
  rememberedCreatorKey: (key: string) => string | null;
}

interface RankInput {
  node: TreeNode;
  activityRankByRefKey: ReadonlyMap<string, number>;
}

// Host, workspace and project ids never contain "/".
export function addressKey({ hostId, id }: Address): string {
  return `${hostId}/${id}`;
}

function parseAddressKey(key: string): Address | null {
  const separator = key.indexOf("/");
  if (separator === -1) {
    return null;
  }
  return { hostId: key.slice(0, separator), id: key.slice(separator + 1) };
}

/** groupBy for the forest query: the workspace that created this one, or NO_CREATOR. */
export function creatorKey(workspace: PluginWorkspaceSnapshot): string {
  if (workspace.parentWorkspace === null) {
    return NO_CREATOR;
  }
  return addressKey(workspace.parentWorkspace);
}

/**
 * Nests each visible workspace under the workspace that created it, at any depth and across
 * projects. Creators are on the same host as what they created. A creator the sidebar doesn't
 * show still heads its group, along with its own creator when the host feed remembers it.
 * Children are in creation order; groups are ordered by their most recently active member.
 */
export function buildForest({
  childrenByCreatorKey,
  lineageByHost,
  activityRankByRefKey,
}: BuildForestInput): TreeNode[] {
  const visibleKeys = new Set(
    [...childrenByCreatorKey.values()].flat().map((reference) => addressKey(reference)),
  );
  const isVisible = (key: string) => visibleKeys.has(key);
  const lineageOf = (key: string) => {
    const address = parseAddressKey(key);
    if (address === null) {
      return null;
    }
    return lineageByHost.get(address.hostId)?.get(address.id) ?? null;
  };
  const rememberedCreatorKey = (key: string): string | null => {
    const address = parseAddressKey(key);
    const parentId = lineageOf(key)?.parentId ?? null;
    if (address === null || parentId === null) {
      return null;
    }
    return addressKey({ hostId: address.hostId, id: parentId });
  };
  const projectKeyOf = (key: string): string | null => {
    const address = parseAddressKey(key);
    const projectId = lineageOf(key)?.projectId ?? null;
    if (address === null || projectId === null) {
      return null;
    }
    return addressKey({ hostId: address.hostId, id: projectId });
  };
  // Creation time orders siblings; ties and unknowns keep the query's creation order.
  const createdAtOf = (key: string) => lineageOf(key)?.createdAt ?? Number.POSITIVE_INFINITY;

  const absentKeys = collectAbsentCreators({
    missingKeys: [...childrenByCreatorKey.keys()].filter(
      (key) => key !== NO_CREATOR && !isVisible(key),
    ),
    isVisible,
    rememberedCreatorKey,
  });

  const childrenOf = (key: string): TreeNode[] =>
    [
      ...(childrenByCreatorKey.get(key) ?? []).map(workspaceNode),
      ...absentKeys.filter((absent) => rememberedCreatorKey(absent) === key).map(absentNode),
    ].sort((left, right) => createdAtOf(left.key) - createdAtOf(right.key));
  function workspaceNode(reference: WorkspaceRef): TreeNode {
    const key = addressKey(reference);
    return { kind: "workspace", key, reference, children: childrenOf(key) };
  }
  function absentNode(key: string): TreeNode {
    const lineage = lineageOf(key);
    return {
      kind: "absent",
      key,
      title: lineage?.title ?? null,
      archived: lineage?.live !== true,
      projectKey: projectKeyOf(key),
      children: childrenOf(key),
    };
  }

  const roots = [
    ...(childrenByCreatorKey.get(NO_CREATOR) ?? []).map(workspaceNode),
    ...absentKeys.filter((key) => rememberedCreatorKey(key) === null).map(absentNode),
  ];
  const rankOf = (node: TreeNode) => mostRecentRank({ node, activityRankByRefKey });
  return roots.sort((left, right) => rankOf(left) - rankOf(right));
}

/** The missing creators, plus their own remembered creators that are also not visible. */
function collectAbsentCreators({
  missingKeys,
  isVisible,
  rememberedCreatorKey,
}: ArchivedChainInput): string[] {
  const absentChain = (key: string): string[] => {
    const creator = rememberedCreatorKey(key);
    if (creator === null || isVisible(creator)) {
      return [key];
    }
    return [key, ...absentChain(creator)];
  };
  return [...new Set(missingKeys.flatMap(absentChain))];
}

function mostRecentRank({ node, activityRankByRefKey }: RankInput): number {
  const childRanks = node.children.map((child) =>
    mostRecentRank({ node: child, activityRankByRefKey }),
  );
  if (node.kind === "absent") {
    return Math.min(Number.POSITIVE_INFINITY, ...childRanks);
  }
  const ownRank = activityRankByRefKey.get(node.reference.key) ?? Number.POSITIVE_INFINITY;
  return Math.min(ownRank, ...childRanks);
}

/** The first shown workspace at or under a node, in display order. */
export function firstShownWorkspace(node: TreeNode): WorkspaceRef | null {
  if (node.kind === "workspace") {
    return node.reference;
  }
  return node.children.map(firstShownWorkspace).find((reference) => reference !== null) ?? null;
}

/** The shown workspaces under a node, at any depth. */
export function countDescendants(node: TreeNode): number {
  return node.children.reduce(
    (total, child) => total + (child.kind === "workspace" ? 1 : 0) + countDescendants(child),
    0,
  );
}
