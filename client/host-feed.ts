import { getPaseoClient, type WorkspaceRef } from "@getpaseo/plugin/client";
import {
  skipToken,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { groupUnderOf } from "../shared/group-under";

type PaseoClient = ReturnType<typeof getPaseoClient>;
type WorkspaceDescriptor = NonNullable<
  ReturnType<ReturnType<PaseoClient["workspaces"]["ref"]>["current"]>
>;
type PullRequestRuntime = NonNullable<
  NonNullable<WorkspaceDescriptor["githubRuntime"]>["pullRequest"]
>;

export type PullRequestState = "open" | "draft" | "merged" | "closed";
export type ChecksState = "passed" | "failed" | "running";

export interface PullRequestSummary {
  url: string;
  number: number;
  state: PullRequestState;
  checks: ChecksState | null;
}

/** What the feed remembers about a workspace, kept after it is archived. */
export interface LineageEntry {
  title: string;
  /** The workspace it was pulled into with `groupUnder` metadata. */
  groupUnder: string | null;
  /** The workspace whose agent created it, as recorded by Paseo. */
  createdById: string | null;
  projectId: string;
  createdAt: number | null;
  /** False once the host stops listing it, which means it was archived. */
  live: boolean;
}

export type LineageById = ReadonlyMap<string, LineageEntry>;

/** The counts Paseo's own row shows beside its title. */
export interface AgentCounts {
  /** Subagents and background work the workspace's agents are waiting on. */
  waitingOn: number;
  /** Recurring heartbeats the workspace's agents have. */
  heartbeats: number;
}

/** Commits on the branch that its remote may not have. */
export type UnpushedCommits =
  | { kind: "unknown" }
  | { kind: "counted"; count: number }
  /**
   * The branch has no upstream but has a PR, so it was pushed and its remote deleted, as GitHub
   * does on merge. Commits ahead of the base may be squash-merged already, or new since.
   */
  | { kind: "remoteGone"; aheadOfBase: number };

/** A workspace's Git state as far as archiving cares; null where Git hasn't reported it. */
export interface GitState {
  uncommittedChanges: boolean | null;
  unpushedCommits: UnpushedCommits;
  /** On no branch; commits made there are reachable from no ref once the worktree goes. */
  detachedHead: boolean;
}

/** One host's workspaces, by workspace id. */
interface HostFeedData {
  pullRequests: ReadonlyMap<string, PullRequestSummary>;
  /** What Git reported for each listed workspace; a missing entry means not known yet. */
  gitStates: ReadonlyMap<string, GitState>;
  /** What each listed workspace's agents are waiting on, and their heartbeats. */
  agentCounts: ReadonlyMap<string, AgentCounts>;
  /** Never shrinks during the app session, so an archived creator keeps its title and parent. */
  lineage: LineageById;
}

interface HostFeedProps {
  hostId: string;
}

interface FollowInput {
  queryClient: QueryClient;
  hostId: string;
  stopped: AbortSignal;
}

interface WithSnapshotInput {
  previous: HostFeedData;
  workspaces: readonly WorkspaceDescriptor[];
}

interface WithWorkspaceInput {
  previous: HostFeedData;
  workspace: WorkspaceDescriptor;
}

interface WithoutWorkspaceInput {
  previous: HostFeedData;
  workspaceId: string;
}

// The daemon caps a workspace page at 200; active workspaces per host are far fewer.
const WORKSPACE_PAGE_LIMIT = 200;

const emptyFeed: HostFeedData = {
  pullRequests: new Map(),
  gitStates: new Map(),
  agentCounts: new Map(),
  lineage: new Map(),
};

function hostFeedQueryKey(hostId: string) {
  return ["workspace-stacks", "host-feed", hostId] as const;
}

// Every reader passes the same options, so the cached feed outlives an unmounted view: switching
// to the Default view and back keeps the titles of archived creators.
const feedQueryOptions = { queryFn: skipToken, staleTime: Infinity, gcTime: Infinity } as const;

/**
 * Sidebar views only get the slim workspace snapshot; pull requests live on the daemon's full
 * workspace descriptor, and archived workspaces aren't listed at all. One subscribed workspace
 * list per host keeps every row's pull request current and remembers each workspace's title and
 * creator for when it is archived. The host sends a full snapshot on subscribe and on every
 * reconnect, then an update per changed workspace. Mount one per online host.
 */
export function HostFeed({ hostId }: HostFeedProps) {
  const queryClient = useQueryClient();
  useQuery({ queryKey: hostFeedQueryKey(hostId), ...feedQueryOptions });
  useEffect(() => {
    const stopped = new AbortController();
    void followHost({ queryClient, hostId, stopped: stopped.signal }).catch((error: unknown) => {
      console.error(`[workspace-stacks] feed for ${hostId} failed`, error);
    });
    return () => stopped.abort();
  }, [hostId, queryClient]);
  return null;
}

async function followHost({ queryClient, hostId, stopped }: FollowInput) {
  // Inside the promise so a host that went offline before this ran is logged, not thrown at render.
  const client = getPaseoClient(hostId);
  const queryKey = hostFeedQueryKey(hostId);
  const update = (change: (previous: HostFeedData) => HostFeedData) => {
    queryClient.setQueryData<HostFeedData>(queryKey, (previous) => change(previous ?? emptyFeed));
  };
  // Background workspaces are listed so a background creator keeps its title and isn't "archived".
  const list = await client.workspaces.list({
    subscribe: {},
    includeBackground: true,
    page: { limit: WORKSPACE_PAGE_LIMIT },
  });
  if (stopped.aborted) {
    await list.subscription.release();
    return;
  }
  if (list.pageInfo.hasMore) {
    console.warn(
      `[workspace-stacks] ${hostId} has more than ${WORKSPACE_PAGE_LIMIT} workspaces; later ones show no pull request and no archived creator title`,
    );
  }
  // The subscription delivers its snapshot, then any buffered updates, in order.
  const unsubscribe = list.subscription.subscribe({
    snapshot: (snapshot) =>
      update((previous) => withSnapshot({ previous, workspaces: snapshot.entries })),
    update: (message) => {
      if (message.type !== "workspace_update") {
        return;
      }
      const change = message.payload;
      if (change.kind === "remove") {
        update((previous) => withoutWorkspace({ previous, workspaceId: change.id }));
        return;
      }
      update((previous) => withWorkspace({ previous, workspace: change.workspace }));
    },
  });
  stopped.addEventListener(
    "abort",
    () => {
      // The host went offline or the view closed: its Git state may change before the next
      // snapshot, so archive treats it as unknown until then. Titles and creators are kept.
      update((previous) => ({ ...previous, gitStates: new Map() }));
      unsubscribe();
      list.subscription.release().catch((error: unknown) => {
        console.error(`[workspace-stacks] releasing the feed for ${hostId} failed`, error);
      });
    },
    { once: true },
  );
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function lineageEntry(workspace: WorkspaceDescriptor): LineageEntry {
  return {
    title: workspace.title ?? workspace.name,
    groupUnder: groupUnderOf(workspace.metadata),
    createdById: workspace.parentWorkspaceId ?? null,
    projectId: workspace.projectId,
    createdAt: parseTimestamp(workspace.createdAt),
    live: true,
  };
}

function markArchived(entry: LineageEntry): LineageEntry {
  return { ...entry, live: false };
}

function withSnapshot({ previous, workspaces }: WithSnapshotInput): HostFeedData {
  const pullRequests = new Map(
    workspaces.flatMap((workspace): [string, PullRequestSummary][] => {
      const pullRequest = summarizePullRequest(workspace);
      if (pullRequest === null) {
        return [];
      }
      return [[workspace.id, pullRequest]];
    }),
  );
  const lineage = new Map([
    ...[...previous.lineage].map(([id, entry]): [string, LineageEntry] => [
      id,
      markArchived(entry),
    ]),
    ...workspaces.map((workspace): [string, LineageEntry] => [
      workspace.id,
      lineageEntry(workspace),
    ]),
  ]);
  const gitStates = new Map(
    workspaces.map((workspace): [string, GitState] => [workspace.id, gitStateOf(workspace)]),
  );
  const agentCounts = new Map(
    workspaces.map((workspace): [string, AgentCounts] => [workspace.id, agentCountsOf(workspace)]),
  );
  return { pullRequests, gitStates, agentCounts, lineage };
}

function agentCountsOf(workspace: WorkspaceDescriptor): AgentCounts {
  return { waitingOn: workspace.waitingOn ?? 0, heartbeats: workspace.heartbeatCount ?? 0 };
}

// Only Git's own isDirty says whether there are uncommitted changes. The diff stat compares
// against the merge base, so it counts committed changes too and can't stand in for it.
function gitStateOf(workspace: WorkspaceDescriptor): GitState {
  const git = workspace.gitRuntime ?? null;
  return {
    uncommittedChanges: git?.isDirty ?? null,
    unpushedCommits: unpushedCommitsOf(workspace),
    detachedHead: git !== null && git.currentBranch === null,
  };
}

/**
 * Commits on the branch that its remote may not have. With an upstream, that is `aheadOfOrigin`.
 * Without one, a branch with a PR was pushed and its remote deleted, and its commits ahead of the
 * base can't be told apart from a squash merge; a branch with no PR counts as never pushed.
 * A missing base comparison (on the base branch itself, or a detached HEAD, which the archive
 * check reports separately) counts as none.
 */
function unpushedCommitsOf(workspace: WorkspaceDescriptor): UnpushedCommits {
  const git = workspace.gitRuntime ?? null;
  if (git === null || (git.aheadOfOrigin === undefined && git.aheadBehind === undefined)) {
    return { kind: "unknown" };
  }
  if (typeof git.aheadOfOrigin === "number") {
    return { kind: "counted", count: git.aheadOfOrigin };
  }
  const aheadOfBase = git.aheadBehind?.ahead ?? 0;
  if (workspace.githubRuntime?.pullRequest) {
    return { kind: "remoteGone", aheadOfBase };
  }
  return { kind: "counted", count: aheadOfBase };
}

function withWorkspace({ previous, workspace }: WithWorkspaceInput): HostFeedData {
  const pullRequests = new Map(previous.pullRequests);
  const pullRequest = summarizePullRequest(workspace);
  if (pullRequest === null) {
    pullRequests.delete(workspace.id);
  } else {
    pullRequests.set(workspace.id, pullRequest);
  }
  const lineage = new Map(previous.lineage).set(workspace.id, lineageEntry(workspace));
  const gitStates = new Map(previous.gitStates).set(workspace.id, gitStateOf(workspace));
  const agentCounts = new Map(previous.agentCounts).set(workspace.id, agentCountsOf(workspace));
  return { pullRequests, gitStates, agentCounts, lineage };
}

function withoutWorkspace({ previous, workspaceId }: WithoutWorkspaceInput): HostFeedData {
  const pullRequests = new Map(previous.pullRequests);
  pullRequests.delete(workspaceId);
  const gitStates = new Map(previous.gitStates);
  gitStates.delete(workspaceId);
  const agentCounts = new Map(previous.agentCounts);
  agentCounts.delete(workspaceId);
  const entry = previous.lineage.get(workspaceId);
  if (entry === undefined) {
    return { pullRequests, gitStates, agentCounts, lineage: previous.lineage };
  }
  const lineage = new Map(previous.lineage).set(workspaceId, markArchived(entry));
  return { pullRequests, gitStates, agentCounts, lineage };
}

const noAgentCounts: AgentCounts = { waitingOn: 0, heartbeats: 0 };

/** What the workspace's agents are waiting on, and their heartbeats, from its host's feed. */
export function useAgentCounts(reference: WorkspaceRef): AgentCounts {
  const counts = useQuery({
    queryKey: hostFeedQueryKey(reference.hostId),
    ...feedQueryOptions,
    select: (feed: HostFeedData) => feed.agentCounts.get(reference.id) ?? noAgentCounts,
  });
  return counts.data ?? noAgentCounts;
}

/** The workspace's Git state from its host's feed, or null before the feed has listed it. */
export function useGitState(reference: WorkspaceRef): GitState | null {
  const gitState = useQuery({
    queryKey: hostFeedQueryKey(reference.hostId),
    ...feedQueryOptions,
    select: (feed: HostFeedData) => feed.gitStates.get(reference.id) ?? null,
  });
  return gitState.data ?? null;
}

/** Reads the row's pull request from its host's feed; makes no request of its own. */
export function usePullRequest(reference: WorkspaceRef): PullRequestSummary | null {
  const pullRequest = useQuery({
    queryKey: hostFeedQueryKey(reference.hostId),
    ...feedQueryOptions,
    select: (feed: HostFeedData) => feed.pullRequests.get(reference.id) ?? null,
  });
  return pullRequest.data ?? null;
}

function selectLineage(feed: HostFeedData): LineageById {
  return feed.lineage;
}

/** Each host's remembered workspaces, keyed by host id. */
export function useLineages(hostIds: readonly string[]): ReadonlyMap<string, LineageById> {
  const combine = useCallback(
    (results: readonly { data?: LineageById }[]) =>
      new Map(
        hostIds.map((hostId, index): [string, LineageById] => [
          hostId,
          results[index]?.data ?? new Map(),
        ]),
      ),
    [hostIds],
  );
  return useQueries({
    queries: hostIds.map((hostId) => ({
      queryKey: hostFeedQueryKey(hostId),
      ...feedQueryOptions,
      select: selectLineage,
    })),
    combine,
  });
}

function pullRequestNumber(pullRequest: PullRequestRuntime): number | null {
  if (pullRequest.number !== undefined) {
    return pullRequest.number;
  }
  // GitHub /pull/N, Gitea /pulls/N, GitLab /-/merge_requests/N.
  const match = pullRequest.url.match(/\/(?:pull|pulls|merge_requests)\/(\d+)(?:\/|$)/);
  if (match === null || match[1] === undefined) {
    return null;
  }
  return Number.parseInt(match[1], 10);
}

function pullRequestState(pullRequest: PullRequestRuntime): PullRequestState {
  if (pullRequest.isMerged || pullRequest.state.toLowerCase() === "merged") {
    return "merged";
  }
  if (pullRequest.state.toLowerCase() !== "open") {
    return "closed";
  }
  if (pullRequest.isDraft === true) {
    return "draft";
  }
  return "open";
}

const checksFromSummary: Partial<Record<string, ChecksState>> = {
  success: "passed",
  failure: "failed",
  pending: "running",
};

/**
 * Paseo's own rule: any failed check fails the run, otherwise it runs until every check has
 * finished. Skipped and cancelled checks count as finished, not failed.
 */
function checksState(pullRequest: PullRequestRuntime): ChecksState | null {
  const checks = pullRequest.checks ?? [];
  if (checks.length > 0) {
    if (checks.some((check) => check.status === "failure")) {
      return "failed";
    }
    if (checks.some((check) => check.status === "pending")) {
      return "running";
    }
    return "passed";
  }
  return checksFromSummary[pullRequest.checksStatus ?? "none"] ?? null;
}

function summarizePullRequest(workspace: WorkspaceDescriptor): PullRequestSummary | null {
  const pullRequest = workspace.githubRuntime?.pullRequest ?? null;
  if (pullRequest === null) {
    return null;
  }
  const number = pullRequestNumber(pullRequest);
  if (number === null) {
    return null;
  }
  return {
    url: pullRequest.url,
    number,
    state: pullRequestState(pullRequest),
    checks: checksState(pullRequest),
  };
}
