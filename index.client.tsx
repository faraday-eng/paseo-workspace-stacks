import type { PluginClientContext } from "@getpaseo/plugin/client";
import { WorkspacesView } from "./client/workspaces-view";

export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({
    id: "stacks",
    title: "Workspaces by creator",
    description: "Nests each workspace under the session that created it or pulled it in.",
    Component: WorkspacesView,
  });
}
