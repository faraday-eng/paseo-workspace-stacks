Workspace stacks is a sidebar view that groups related workspaces and keeps each group in a set order. It is meant for work split across several pull requests that have a merge order.

## How workspaces are grouped

Within each project, a workspace joins the stack named by its own `stack` metadata. Without one, it joins the stack its own children were named into, or else its creator's stack. When its children are in several stacks, it joins the stack of the earliest-created one. Hidden and archiving workspaces never name a stack. Workspaces in no stack are grouped with the workspace whose agent created them. A group with one workspace shows as a plain row.

Inside a stack, workspaces with a `stackOrder` number come first, lowest first, and show it. A string such as `"2"` is ignored. The rest follow by creation time. A `stackNote` string shows on the line under the title. Stacks are ordered by their most recently active workspace, and each stack header shows its most urgent member's status.

Agents set these keys through the metadata of Paseo's create and update workspace tools, for example `{ "stack": "billing-split", "stackOrder": 2, "stackNote": "merge after #101" }`.

## What each row shows

Each row shows the workspace's status icon, its pull request number and state with a link to it, and its checks. Pull request state stays current through one subscribed workspace list per connected host. When workspaces span more than one host, each row also names its host. A project with workspaces on several hosts shows as one section, matched by project name, with a new-workspace button per host. Two different repositories with the same name therefore share a section, and stacks with the same name in them merge.

## Setup and limits

Requires Paseo 0.18.2 or later on the host that runs the plugin; other connected hosts need Paseo 0.18 or later. Select it under Settings > Sidebar > Sidebar view. Collapsed stacks are remembered on each device.

The plugin reads workspace metadata, status and pull request state from the connected Paseo hosts and sends nothing elsewhere. Only one parent level is followed. Pinned workspaces are not shown first. Background workspaces and workspaces being archived are hidden. Labels, running services and the workspace context menu from Paseo's own rows are not shown.
