import type { PluginServerContext } from "@getpaseo/plugin/server";

// The workspace-stacks sidebar view reads these metadata keys; see client/stacks.ts.
export const STACK_INSTRUCTIONS = `## Paseo workspace stacks

When your work splits into more than one pull request, open each pull request from its own Paseo workspace, created with Paseo's create_workspace tool. Don't push extra branches from your current worktree: a pull request without its own workspace is invisible in the sidebar.

Group the workspaces with metadata, passed to create_workspace or update_workspace:
- \`stack\`: a short topic name, the same on every workspace in the group.
- \`stackOrder\`: a number (not a string) giving the merge order: 1, 2, 3.
- \`stackNote\`: optional, a few words on what the order depends on, such as "merge after #123".

If your own workspace has no \`stack\` yet, put it in this one: call update_workspace without a workspaceId and set the same \`stack\` with \`stackOrder\` 0. If it already belongs to another stack, leave it there. When the merge order changes, update \`stackOrder\` on the workspaces involved.`;

export function addStackInstructions(server: PluginServerContext) {
  return server.addHook("agent.open.before", async ({ request }) => {
    // A history-only open runs no turn, and Paseo ignores prompt appends for it.
    if (request.purpose === "history") {
      return undefined;
    }
    return {
      ...request,
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), STACK_INSTRUCTIONS],
    };
  });
}
