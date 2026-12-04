import type { PluginServerContext } from "@getpaseo/plugin/server";
import { addStackInstructions } from "./server/stack-instructions";

export default function contribute(server: PluginServerContext) {
  return addStackInstructions(server);
}
