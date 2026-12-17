import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { LineageEntry } from "../client/host-feed";
import { buildForest, groupedCounts, type ShownWorkspace, type TreeNode } from "../client/tree";

const HOST = "h";

interface Workspace {
  id: string;
  createdBy?: string;
  pulledUnder?: string;
  createdAt: number | null;
}

interface ForestInput {
  shown: readonly Workspace[];
  /** Workspaces the host feed remembers but the sidebar doesn't show. */
  archived?: readonly Workspace[];
  /** Most recently active first. */
  activity?: readonly string[];
}

function reference(id: string) {
  return { kind: "workspace" as const, hostId: HOST, id, key: JSON.stringify([HOST, id]) };
}

function addressKey(id: string | undefined): string | null {
  if (id === undefined) {
    return null;
  }
  return `${HOST}/${id}`;
}

function lineageEntry({ workspace, live }: { workspace: Workspace; live: boolean }): LineageEntry {
  return {
    title: workspace.id,
    groupUnder: workspace.pulledUnder ?? null,
    createdById: workspace.createdBy ?? null,
    projectId: "p",
    createdAt: workspace.createdAt,
    live,
  };
}

function forest({ shown, archived = [], activity = [] }: ForestInput): TreeNode[] {
  const shownWorkspaces: ShownWorkspace[] = shown.map((workspace) => ({
    reference: reference(workspace.id),
    pulledUnderKey: addressKey(workspace.pulledUnder),
    createdByKey: addressKey(workspace.createdBy),
    createdAt: workspace.createdAt,
  }));
  const lineage = new Map([
    ...shown.map((workspace): [string, LineageEntry] => [
      workspace.id,
      lineageEntry({ workspace, live: true }),
    ]),
    ...archived.map((workspace): [string, LineageEntry] => [
      workspace.id,
      lineageEntry({ workspace, live: false }),
    ]),
  ]);
  return buildForest({
    shown: shownWorkspaces,
    lineageByHost: new Map([[HOST, lineage]]),
    activityRankByRefKey: new Map(activity.map((id, index) => [reference(id).key, index])),
  });
}

/** `O[A B[C]]`, with archived or hidden heads in parentheses. */
function render(nodes: readonly TreeNode[]): string {
  return nodes
    .map((node) => {
      const label = node.kind === "workspace" ? node.reference.id : `(${node.title})`;
      if (node.children.length === 0) {
        return label;
      }
      return `${label}[${render(node.children)}]`;
    })
    .join(" ");
}

describe("buildForest", () => {
  test("nests workspaces under their creator in creation order, groups by activity", () => {
    const shown = [
      { id: "O", createdAt: 1 },
      { id: "A", createdBy: "O", createdAt: 2 },
      { id: "B", createdBy: "O", createdAt: 3 },
      { id: "C", createdBy: "B", createdAt: 4 },
      { id: "X", createdAt: 5 },
    ];
    assert.equal(render(forest({ shown, activity: ["C", "X"] })), "O[A B[C]] X");
    assert.equal(render(forest({ shown, activity: ["X", "O"] })), "X O[A B[C]]");
  });

  test("keeps an archived creator as the head of its live workspaces, in sibling order", () => {
    const tree = forest({
      shown: [
        { id: "O", createdAt: 1 },
        { id: "A", createdBy: "O", createdAt: 2 },
        { id: "B", createdBy: "O", createdAt: 4 },
        { id: "Y", createdBy: "X", createdAt: 5 },
      ],
      archived: [{ id: "X", createdBy: "O", createdAt: 3 }],
    });
    assert.equal(render(tree), "O[A (X)[Y] B]");
  });

  test("a pull-in outranks the recorded creator", () => {
    const tree = forest({
      shown: [
        { id: "O", createdAt: 1 },
        { id: "P", createdAt: 2 },
        { id: "A", createdBy: "O", pulledUnder: "P", createdAt: 3 },
        { id: "H", pulledUnder: "O", createdAt: 4 },
      ],
      activity: ["O", "P"],
    });
    assert.equal(render(tree), "O[H] P[A]");
  });

  test("an overseer can pull in its own creator, whatever was active last", () => {
    const shown = [
      { id: "A", pulledUnder: "B", createdAt: 1 },
      { id: "B", createdBy: "A", createdAt: 2 },
    ];
    assert.equal(render(forest({ shown, activity: ["A", "B"] })), "B[A]");
    assert.equal(render(forest({ shown, activity: ["B", "A"] })), "B[A]");
  });

  test("a loop of pull-ins is headed by its oldest member", () => {
    const tree = forest({
      shown: [
        { id: "A", pulledUnder: "B", createdAt: 1 },
        { id: "B", pulledUnder: "A", createdAt: 2 },
      ],
    });
    assert.equal(render(tree), "A[B]");
  });

  test("a cut pull-in falls back to its creator, even an archived one", () => {
    const tree = forest({
      shown: [
        { id: "A", createdBy: "O", pulledUnder: "B", createdAt: 2 },
        { id: "B", createdBy: "O", pulledUnder: "A", createdAt: 3 },
      ],
      archived: [{ id: "O", createdAt: 1 }],
    });
    assert.equal(render(tree), "(O)[A[B]]");
  });

  test("a loop through an archived workspace keeps the live pull-in", () => {
    const tree = forest({
      shown: [
        { id: "A", pulledUnder: "B", createdAt: 1 },
        { id: "B", pulledUnder: "X", createdAt: 2 },
      ],
      archived: [{ id: "X", pulledUnder: "A", createdAt: 3 }],
    });
    assert.equal(render(tree), "(X)[B[A]]");
  });

  test("an archived workspace off the resolved links isn't drawn as an empty row", () => {
    const tree = forest({
      shown: [{ id: "B", createdBy: "X", createdAt: 2 }],
      archived: [{ id: "X", pulledUnder: "B", createdAt: 1 }],
    });
    assert.equal(render(tree), "B");
  });
});

/** A small seeded generator, so a failing forest can be reproduced from its seed. */
function seededRandom(seed: number): () => number {
  const state = { value: seed >>> 0 };
  return () => {
    state.value = (state.value + 0x6d2b79f5) >>> 0;
    const mixed = Math.imul(state.value ^ (state.value >>> 15), 1 | state.value);
    const scrambled = mixed ^ (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed));
    return ((scrambled ^ (scrambled >>> 14)) >>> 0) / 4294967296;
  };
}

interface RandomForest {
  shown: Workspace[];
  archived: Workspace[];
  activity: string[];
}

function randomForest(seed: number): RandomForest {
  const random = seededRandom(seed);
  const size = 2 + Math.floor(random() * 8);
  const ids = Array.from({ length: size }, (_, index) => `w${index}`);
  const pick = () => {
    if (random() < 0.35) {
      return undefined;
    }
    return ids[Math.floor(random() * size)];
  };
  const workspaces = ids.map((id, index): Workspace => ({
    id,
    createdBy: pick(),
    pulledUnder: random() < 0.4 ? pick() : undefined,
    createdAt: random() < 0.1 ? null : index,
  }));
  const shownIds = new Set(ids.filter(() => random() < 0.65));
  // Some archived workspaces are unknown to the feed, as after an app restart.
  const archived = workspaces.filter((workspace) => !shownIds.has(workspace.id) && random() < 0.8);
  const shown = workspaces.filter((workspace) => shownIds.has(workspace.id));
  const activity = [...shownIds].sort(() => random() - 0.5);
  return { shown, archived, activity };
}

function flatten(nodes: readonly TreeNode[]): TreeNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

function parentsByKey(nodes: readonly TreeNode[]): Map<string, string | null> {
  const walk = (node: TreeNode, parent: string | null): [string, string | null][] => [
    [node.key, parent],
    ...node.children.flatMap((child) => walk(child, node.key)),
  ];
  return new Map(nodes.flatMap((node) => walk(node, null)));
}

describe("groupedCounts", () => {
  test("counts every shown workspace under a group, through archived heads, and skips leaves", () => {
    const tree = forest({
      shown: [
        { id: "O", createdAt: 1 },
        { id: "A", createdBy: "O", createdAt: 2 },
        { id: "B", createdBy: "A", createdAt: 3 },
        { id: "Y", createdBy: "X", createdAt: 5 },
      ],
      archived: [{ id: "X", createdBy: "O", createdAt: 4 }],
    });
    const counts = groupedCounts(tree);
    assert.equal(counts.get(reference("O").key), 3);
    assert.equal(counts.get(reference("A").key), 1);
    assert.equal(counts.has(reference("B").key), false);
    assert.equal(counts.size, 2);
  });
});

describe("buildForest on random forests", () => {
  const seeds = Array.from({ length: 20_000 }, (_, index) => index + 1);

  test("shows every shown workspace exactly once and draws no empty archived row", () => {
    const failures = seeds.filter((seed) => {
      const input = randomForest(seed);
      const nodes = flatten(forest(input));
      const shownIds = nodes.flatMap((node) =>
        node.kind === "workspace" ? [node.reference.id] : [],
      );
      const emptyAbsent = nodes.some(
        (node) => node.kind === "absent" && node.children.length === 0,
      );
      return (
        shownIds.length !== input.shown.length ||
        new Set(shownIds).size !== input.shown.length ||
        emptyAbsent
      );
    });
    assert.deepEqual(failures, []);
  });

  test("places every workspace under its pull-in, its creator, or nothing", () => {
    const failures = seeds.filter((seed) => {
      const input = randomForest(seed);
      const byId = new Map(
        [...input.shown, ...input.archived].map((workspace) => [workspace.id, workspace]),
      );
      return [...parentsByKey(forest(input))].some(([key, parent]) => {
        const id = key.slice(key.indexOf("/") + 1);
        const workspace = byId.get(id);
        const parentId = parent === null ? null : parent.slice(parent.indexOf("/") + 1);
        return (
          parentId !== null &&
          parentId !== workspace?.pulledUnder &&
          parentId !== workspace?.createdBy
        );
      });
    });
    assert.deepEqual(failures, []);
  });

  test("resolves the same parents whatever was active last", () => {
    const failures = seeds.filter((seed) => {
      const input = randomForest(seed);
      const before = parentsByKey(forest(input));
      const after = parentsByKey(forest({ ...input, activity: [...input.activity].reverse() }));
      return [...before].some(([key, parent]) => after.get(key) !== parent);
    });
    assert.deepEqual(failures, []);
  });
});
