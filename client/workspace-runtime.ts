import { getPaseoClient, type WorkspaceRef } from "@getpaseo/plugin/client";
import { skipToken, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

type PaseoClient = ReturnType<typeof getPaseoClient>;
type WorkspaceDescriptor = NonNullable<
  ReturnType<ReturnType<PaseoClient["workspaces"]["ref"]>["current"]>
>;
type PullRequestRuntime = NonNullable<
  NonNullable<WorkspaceDescriptor["githubRuntime"]>["pullRequest"]
>;
type CheckStatus = NonNullable<PullRequestRuntime["checks"]>[number]["status"];

export type PullRequestState = "open" | "draft" | "merged" | "closed";
export type ChecksState = "passed" | "failed" | "running";

export interface PullRequestSummary {
  url: string;
  number: number;
  state: PullRequestState;
  checks: ChecksState | null;
}

/** Pull requests of one host's workspaces, by workspace id. */
type PullRequestsByWorkspaceId = ReadonlyMap<string, PullRequestSummary>;

interface PullRequestFeedProps {
  hostId: string;
}

interface FollowInput {
  queryClient: QueryClient;
  hostId: string;
  stopped: AbortSignal;
}

interface WithPullRequestInput {
  previous: PullRequestsByWorkspaceId;
  workspaceId: string;
  pullRequest: PullRequestSummary | null;
}

// The daemon caps a workspace page at 200; active workspaces per host are far fewer.
const WORKSPACE_PAGE_LIMIT = 200;

function pullRequestsQueryKey(hostId: string) {
  return ["workspace-stacks", "pull-requests", hostId] as const;
}

/**
 * Sidebar views only get the slim workspace snapshot; pull requests live on the daemon's full
 * workspace descriptor. One subscribed workspace list per host keeps every row's pull request
 * current: the host sends a full snapshot on subscribe and on every reconnect, then an update per
 * changed workspace. Mount one per online host.
 */
export function PullRequestFeed({ hostId }: PullRequestFeedProps) {
  const queryClient = useQueryClient();
  // Keeps the cached map alive while no row is mounted, such as when every stack is collapsed.
  useQuery({
    queryKey: pullRequestsQueryKey(hostId),
    queryFn: skipToken,
    staleTime: Infinity,
  });
  useEffect(() => {
    const stopped = new AbortController();
    void followPullRequests({
      queryClient,
      hostId,
      stopped: stopped.signal,
    }).catch((error: unknown) => {
      console.error(`[workspace-stacks] pull request feed for ${hostId} failed`, error);
    });
    return () => stopped.abort();
  }, [hostId, queryClient]);
  return null;
}

async function followPullRequests({ queryClient, hostId, stopped }: FollowInput) {
  // Inside the promise so a host that went offline before this ran is logged, not thrown at render.
  const client = getPaseoClient(hostId);
  const queryKey = pullRequestsQueryKey(hostId);
  const replaceAll = (workspaces: readonly WorkspaceDescriptor[]) => {
    queryClient.setQueryData<PullRequestsByWorkspaceId>(queryKey, pullRequestsOf(workspaces));
  };
  const setOne = (workspaceId: string, pullRequest: PullRequestSummary | null) => {
    queryClient.setQueryData<PullRequestsByWorkspaceId>(queryKey, (previous) =>
      withPullRequest({ previous: previous ?? new Map(), workspaceId, pullRequest }),
    );
  };

  const list = await client.workspaces.list({
    subscribe: {},
    page: { limit: WORKSPACE_PAGE_LIMIT },
  });
  if (stopped.aborted) {
    await list.subscription.release();
    return;
  }
  if (list.pageInfo.hasMore) {
    console.warn(
      `[workspace-stacks] ${hostId} has more than ${WORKSPACE_PAGE_LIMIT} workspaces; later ones show no pull request`,
    );
  }
  replaceAll(list.entries);
  const unsubscribe = list.subscription.subscribe({
    snapshot: (snapshot) => replaceAll(snapshot.entries),
    update: (message) => {
      if (message.type !== "workspace_update") {
        return;
      }
      const update = message.payload;
      if (update.kind === "remove") {
        setOne(update.id, null);
        return;
      }
      setOne(update.workspace.id, summarizePullRequest(update.workspace));
    },
  });
  stopped.addEventListener(
    "abort",
    () => {
      unsubscribe();
      list.subscription.release().catch((error: unknown) => {
        console.error(`[workspace-stacks] releasing the feed for ${hostId} failed`, error);
      });
    },
    { once: true },
  );
}

function pullRequestsOf(workspaces: readonly WorkspaceDescriptor[]): PullRequestsByWorkspaceId {
  const entries = workspaces.flatMap((workspace): [string, PullRequestSummary][] => {
    const pullRequest = summarizePullRequest(workspace);
    if (pullRequest === null) {
      return [];
    }
    return [[workspace.id, pullRequest]];
  });
  return new Map(entries);
}

function withPullRequest({
  previous,
  workspaceId,
  pullRequest,
}: WithPullRequestInput): PullRequestsByWorkspaceId {
  const next = new Map(previous);
  if (pullRequest === null) {
    next.delete(workspaceId);
    return next;
  }
  next.set(workspaceId, pullRequest);
  return next;
}

/** Reads the row's pull request from its host's feed; makes no request of its own. */
export function usePullRequest(reference: WorkspaceRef): PullRequestSummary | null {
  const pullRequest = useQuery({
    queryKey: pullRequestsQueryKey(reference.hostId),
    queryFn: skipToken,
    staleTime: Infinity,
    select: (pullRequests: PullRequestsByWorkspaceId) => pullRequests.get(reference.id) ?? null,
  });
  return pullRequest.data ?? null;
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

const failedCheckStatuses: readonly CheckStatus[] = ["failure", "cancelled"];

/** Any failed or cancelled check wins; otherwise running until every check has finished. */
function checksState(pullRequest: PullRequestRuntime): ChecksState | null {
  const checks = pullRequest.checks ?? [];
  if (checks.length > 0) {
    if (checks.some((check) => failedCheckStatuses.includes(check.status))) {
      return "failed";
    }
    if (checks.some((check) => check.status === "pending")) {
      return "running";
    }
    return "passed";
  }
  if (pullRequest.checksStatus === "success") {
    return "passed";
  }
  if (pullRequest.checksStatus === "failure") {
    return "failed";
  }
  if (pullRequest.checksStatus === "pending") {
    return "running";
  }
  return null;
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
