import type { PluginServerContext } from "@getpaseo/plugin/server";
import { addGroupTool } from "./server/group-tool";

export default function contribute(server: PluginServerContext) {
  return addGroupTool(server);
}
