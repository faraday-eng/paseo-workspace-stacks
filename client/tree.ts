import type { WorkspaceRef } from "@getpaseo/plugin/client";
import type { LineageById } from "./host-feed";

/**
 * A workspace in the tree. "workspace" is shown in the sidebar. "absent" is a group head the
 * sidebar doesn't show: archived, or live but hidden (background or being archived), known from the
 * host feed. It exists only because shown workspaces hang under it.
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

/** What the sidebar knows about a shown workspace. Parent keys are address keys on its host. */
export interface ShownWorkspace {
  reference: WorkspaceRef;
  /** The workspace it was pulled into with `groupUnder` metadata. */
  pulledUnderKey: string | null;
  /** The workspace whose agent created it, as recorded by Paseo. */
  createdByKey: string | null;
  createdAt: number | null;
}

interface Address {
  hostId: string;
  id: string;
}

interface SameHostInput {
  key: string;
  id: string | null;
}

interface BuildForestInput {
  /** Every shown workspace, on every host and project. */
  shown: readonly ShownWorkspace[];
  lineageByHost: ReadonlyMap<string, LineageById>;
  /** Position of each shown workspace's ref key, most recently active first. */
  activityRankByRefKey: ReadonlyMap<string, number>;
}

/** A workspace's link to the workspace it sits under. A pull-in outranks a recorded creator. */
interface ParentLink {
  parentKey: string | null;
  kind: "pulledIn" | "created" | "none";
  /** The recorded creator, which a cut pull-in falls back to. */
  createdByKey: string | null;
  /** Whether the sidebar shows this workspace; an absent one's pull-in is cut first. */
  shown: boolean;
}

interface LinkSource {
  pulledUnderKey: string | null;
  createdByKey: string | null;
  shown: boolean;
}

interface ClosureInput {
  frontier: readonly string[];
  known: ReadonlySet<string>;
  parentsOf: (key: string) => readonly (string | null)[];
}

interface CycleSearchInput {
  start: string;
  links: ReadonlyMap<string, ParentLink>;
  path: readonly string[];
}

interface BreakLoopsInput {
  links: ReadonlyMap<string, ParentLink>;
  createdAtOf: (key: string) => number;
}

interface CutChoiceInput {
  first: string;
  rest: readonly string[];
  links: ReadonlyMap<string, ParentLink>;
  createdAtOf: (key: string) => number;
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

function linkFrom({ pulledUnderKey, createdByKey, shown }: LinkSource): ParentLink {
  if (pulledUnderKey !== null) {
    return { parentKey: pulledUnderKey, kind: "pulledIn", createdByKey, shown };
  }
  return createdLink({ createdByKey, shown });
}

function createdLink({ createdByKey, shown }: Omit<LinkSource, "pulledUnderKey">): ParentLink {
  if (createdByKey === null) {
    return { parentKey: null, kind: "none", createdByKey, shown };
  }
  return { parentKey: createdByKey, kind: "created", createdByKey, shown };
}

/** A cut pull-in falls back to the recorded creator; a cut creator link leaves a group head. */
function afterCut(link: ParentLink): ParentLink {
  if (link.kind === "pulledIn") {
    return createdLink(link);
  }
  return { ...link, parentKey: null, kind: "none" };
}

// Lower is cut first: a recorded creator, then a hidden or archived workspace's pull-in (which the
// tool and picker can't see), then a shown workspace's pull-in.
function cutRank(link: ParentLink | undefined): number {
  if (link === undefined || link.kind !== "pulledIn") {
    return 0;
  }
  return link.shown ? 2 : 1;
}

/** Every workspace reachable from `frontier` through `parentsOf`. */
function collectAncestry({ frontier, known, parentsOf }: ClosureInput): ReadonlySet<string> {
  const next = frontier
    .flatMap(parentsOf)
    .filter((parentKey): parentKey is string => parentKey !== null && !known.has(parentKey));
  const unique = [...new Set(next)];
  if (unique.length === 0) {
    return known;
  }
  return collectAncestry({ frontier: unique, known: new Set([...known, ...unique]), parentsOf });
}

/** The first loop reached by walking up from `start`, or null. */
function cycleFrom({ start, links, path }: CycleSearchInput): string[] | null {
  const seenAt = path.indexOf(start);
  if (seenAt !== -1) {
    return path.slice(seenAt);
  }
  const parentKey = links.get(start)?.parentKey ?? null;
  if (parentKey === null) {
    return null;
  }
  return cycleFrom({ start: parentKey, links, path: [...path, start] });
}

/**
 * Which link of a loop to cut, in a fixed order that doesn't depend on activity: a recorded
 * creator before a pull-in, so the pull-in a user or agent asked for wins; among equals, the
 * oldest workspace's link, so the oldest becomes the group head.
 */
function linkToCut({ first, rest, links, createdAtOf }: CutChoiceInput): string {
  const order = (key: string) => [cutRank(links.get(key)), createdAtOf(key)] as const;
  return rest.reduce((chosen, key) => {
    const [chosenRank, chosenCreatedAt] = order(chosen);
    const [rank, createdAt] = order(key);
    if (rank !== chosenRank) {
      return rank < chosenRank ? key : chosen;
    }
    if (createdAt !== chosenCreatedAt) {
      return createdAt < chosenCreatedAt ? key : chosen;
    }
    return key.localeCompare(chosen) < 0 ? key : chosen;
  }, first);
}

/** Cuts one link per loop until none are left. */
function breakLoops({ links, createdAtOf }: BreakLoopsInput): ReadonlyMap<string, ParentLink> {
  const cycle = [...links.keys()]
    .map((start) => cycleFrom({ start, links, path: [] }))
    .find((found) => found !== null);
  const [first, ...rest] = cycle ?? [];
  if (first === undefined) {
    return links;
  }
  const cut = linkToCut({ first, rest, links, createdAtOf });
  const cutLink = links.get(cut);
  if (cutLink === undefined) {
    return links;
  }
  // Each cut moves a link from pull-in to creator or from creator to none, so this ends.
  return breakLoops({ links: new Map(links).set(cut, afterCut(cutLink)), createdAtOf });
}

/**
 * Nests each shown workspace under the workspace it was pulled into, else the one that created
 * it, at any depth and across projects; links stay on one host. Parents are resolved for every
 * workspace before the tree is built, so loops are cut once, deterministically. A parent the
 * sidebar doesn't show still heads its group. Children are in creation order; groups are ordered
 * by their most recently active member.
 */
export function buildForest({
  shown,
  lineageByHost,
  activityRankByRefKey,
}: BuildForestInput): TreeNode[] {
  const shownByKey = new Map(
    shown.map((workspace): [string, ShownWorkspace] => [
      addressKey(workspace.reference),
      workspace,
    ]),
  );
  const lineageOf = (key: string) => {
    const address = parseAddressKey(key);
    if (address === null) {
      return null;
    }
    return lineageByHost.get(address.hostId)?.get(address.id) ?? null;
  };
  // Links never cross hosts, so a remembered id resolves on the same host as `key`.
  const onSameHost = ({ key, id }: SameHostInput) => {
    const address = parseAddressKey(key);
    if (address === null || id === null) {
      return null;
    }
    return addressKey({ hostId: address.hostId, id });
  };
  const linkOf = (key: string): ParentLink => {
    const visible = shownByKey.get(key);
    if (visible !== undefined) {
      return linkFrom({ ...visible, shown: true });
    }
    const lineage = lineageOf(key);
    return linkFrom({
      pulledUnderKey: onSameHost({ key, id: lineage?.groupUnder ?? null }),
      createdByKey: onSameHost({ key, id: lineage?.createdById ?? null }),
      shown: false,
    });
  };
  const createdAtOf = (key: string) =>
    shownByKey.get(key)?.createdAt ?? lineageOf(key)?.createdAt ?? Number.POSITIVE_INFINITY;

  // Candidates follow both links, because a cut pull-in falls back to the creator.
  const candidateKeys = collectAncestry({
    frontier: [...shownByKey.keys()],
    known: new Set(shownByKey.keys()),
    parentsOf: (key) => {
      const link = linkOf(key);
      return [link.parentKey, link.createdByKey];
    },
  });
  const links = breakLoops({
    links: new Map([...candidateKeys].map((key): [string, ParentLink] => [key, linkOf(key)])),
    createdAtOf,
  });
  // Only ancestors along the resolved links appear, so an unused archived creator isn't an empty row.
  const keys = collectAncestry({
    frontier: [...shownByKey.keys()],
    known: new Set(shownByKey.keys()),
    parentsOf: (key) => [links.get(key)?.parentKey ?? null],
  });
  const childKeysOf = (key: string | null) =>
    [...keys]
      .filter((child) => (links.get(child)?.parentKey ?? null) === key)
      .sort((left, right) => createdAtOf(left) - createdAtOf(right));

  const nodeOf = (key: string): TreeNode => {
    const children = childKeysOf(key).map(nodeOf);
    const visible = shownByKey.get(key);
    if (visible !== undefined) {
      return { kind: "workspace", key, reference: visible.reference, children };
    }
    const lineage = lineageOf(key);
    return {
      kind: "absent",
      key,
      title: lineage?.title ?? null,
      archived: lineage?.live !== true,
      projectKey: onSameHost({ key, id: lineage?.projectId ?? null }),
      children,
    };
  };
  const rankOf = (node: TreeNode) => mostRecentRank({ node, activityRankByRefKey });
  return childKeysOf(null)
    .map(nodeOf)
    .sort((left, right) => rankOf(left) - rankOf(right));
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

/** How many shown workspaces each workspace with a group has under it, by reference key. */
export function groupedCounts(forest: readonly TreeNode[]): ReadonlyMap<string, number> {
  return new Map(forest.flatMap(groupedCountEntries));
}

function groupedCountEntries(node: TreeNode): [string, number][] {
  const below = node.children.flatMap(groupedCountEntries);
  if (node.kind !== "workspace" || node.children.length === 0) {
    return below;
  }
  return [[node.reference.key, countDescendants(node)], ...below];
}

/** The shown workspaces under a node, at any depth. */
export function countDescendants(node: TreeNode): number {
  return node.children.reduce(
    (total, child) => total + (child.kind === "workspace" ? 1 : 0) + countDescendants(child),
    0,
  );
}
