import type { PluginClientContext } from "@getpaseo/plugin/client";
import { StacksView } from "./client/stacks-view";

export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({
    id: "stacks",
    title: "Workspace stacks",
    description: "Groups related workspaces and keeps each group in its set order.",
    Component: StacksView,
  });
}
