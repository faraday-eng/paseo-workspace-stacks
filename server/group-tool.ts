import {
  defineAgentTool,
  type AgentToolContext,
  type PluginServerContext,
} from "@getpaseo/plugin/server";
import { z } from "zod";
import { GROUP_UNDER_KEY, groupUnderOf } from "../shared/group-under";

type Paseo = AgentToolContext["paseo"];

interface FindInput {
  paseo: Paseo;
  workspaceId: string;
}

interface FoundWorkspace {
  title: string;
  pulledUnder: string | null;
}

interface LoopCheckInput {
  paseo: Paseo;
  startId: string;
  movingId: string;
  visited: ReadonlySet<string>;
}

async function findWorkspace({ paseo, workspaceId }: FindInput): Promise<FoundWorkspace | null> {
  const workspace = await paseo.workspaces.ref(workspaceId).refresh();
  if (workspace === null) {
    return null;
  }
  return {
    title: workspace.title ?? workspace.name,
    pulledUnder: groupUnderOf(workspace.metadata),
  };
}

/**
 * Whether following pull-ins from `startId` leads back to the workspace being moved, which would
 * make a loop of pull-ins. A loop through a recorded creator is fine: the pull-in wins.
 */
async function pullsBackInto({
  paseo,
  startId,
  movingId,
  visited,
}: LoopCheckInput): Promise<boolean> {
  if (startId === movingId) {
    return true;
  }
  if (visited.has(startId)) {
    return false;
  }
  const next = (await findWorkspace({ paseo, workspaceId: startId }))?.pulledUnder ?? null;
  if (next === null) {
    return false;
  }
  return pullsBackInto({ paseo, startId: next, movingId, visited: new Set([...visited, startId]) });
}

const addToGroup = defineAgentTool({
  name: "add_to_group",
  title: "Add a workspace to a group",
  description:
    "File a Paseo workspace under another workspace in the user's sidebar, so in-flight work shows as one group. Use when the user asks you to pull a session into your group. The group defaults to your own workspace. Set group_workspace_id to null to undo a pull-in: the workspace goes back under the workspace that created it, or stands alone if none did. Both must be on this host. Workspaces you create with create_workspace are grouped under you automatically.",
  input: z.object({
    workspace_id: z.string().min(1).describe("The workspace to move into the group"),
    group_workspace_id: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe("The workspace to file it under. Omit for your own workspace; null to undo."),
  }),
  async execute({ workspace_id, group_workspace_id }, { agent, paseo, signal }) {
    if (group_workspace_id === undefined && agent.workspaceId === null) {
      return { isError: true, text: "You have no workspace; pass group_workspace_id." };
    }
    const groupId = group_workspace_id === undefined ? agent.workspaceId : group_workspace_id;
    const moving = await findWorkspace({ paseo, workspaceId: workspace_id });
    if (moving === null) {
      return { isError: true, text: `No active workspace ${workspace_id} on this host.` };
    }
    if (groupId === null) {
      if (signal.aborted) {
        return { isError: true, text: "Canceled; nothing was moved." };
      }
      await paseo.workspaces.ref(workspace_id).setMetadata({ [GROUP_UNDER_KEY]: null });
      return { text: `"${moving.title}" is no longer pulled into a group.` };
    }
    if (groupId === workspace_id) {
      return { isError: true, text: "A workspace can't be filed under itself." };
    }
    const group = await findWorkspace({ paseo, workspaceId: groupId });
    if (group === null) {
      return { isError: true, text: `No active workspace ${groupId} on this host.` };
    }
    if (
      await pullsBackInto({ paseo, startId: groupId, movingId: workspace_id, visited: new Set() })
    ) {
      return {
        isError: true,
        text: `Filing "${moving.title}" under "${group.title}" would make a loop of pull-ins; undo one of them first.`,
      };
    }
    // A canceled call must not move anything after the user stopped it.
    if (signal.aborted) {
      return { isError: true, text: "Canceled; nothing was moved." };
    }
    await paseo.workspaces.ref(workspace_id).setMetadata({ [GROUP_UNDER_KEY]: groupId });
    return { text: `"${moving.title}" is now grouped under "${group.title}".` };
  },
});

export function addGroupTool(server: PluginServerContext) {
  return server.addHook("agent.open.before", async ({ request }) => {
    // A history-only open runs no turn, so it needs no tools.
    if (request.purpose === "history") {
      return undefined;
    }
    return { ...request, tools: [...request.tools, addToGroup] };
  });
}
