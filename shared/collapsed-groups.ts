import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const collapsedGroups = defineSettings({
  id: "collapsed-groups",
  scope: "device",
  version: 1,
  schema: z.object({ collapsed: z.array(z.string()).default([]) }),
});
