Workspaces by creator is a sidebar view that nests each workspace under the session that created it. It is meant for an overseer session that fans work out into several sessions and pull requests: everything it started stays together, in the order it was created, instead of scattering through the list.

## How workspaces are grouped

When an agent creates a workspace with Paseo's create_workspace tool, Paseo records the creating workspace. The view nests each workspace under that creator, at any depth (indenting the first two levels) and across projects. Each group sits in its creator's project section, and a workspace from another project is tagged with its project name. Groups are ordered by their most recently active member. A workspace nobody created is a plain row. A creator that has been archived, or is hidden as a background workspace, still heads its group with the title it had while the view could see it; after an app restart an archived creator shows as an archived session. Creators are only recorded on the same host, so work an overseer starts on another host is not grouped.

Workspaces created from the Paseo CLI with the agent environment removed, or by hand, have no recorded creator and appear as plain rows.

## Row actions

Hovering a row for a moment shows its pull request, changes, host, branch, path, workspace ID and how many sessions it groups in a panel docked to the sidebar edge away from the row. While a row is hovered, its age gives way to Archive and Move under…. Right-click a row, or long-press it on touch, for its actions: copy the branch name, path or workspace ID, rename it, move it, or archive it. Archiving asks first when an agent is still working there, which archiving stops, or, for a worktree, when it has uncommitted changes (its folder stays on disk), unpushed commits, or Git hasn't reported yet. It also asks when the worktree is on a detached HEAD. Without a mouse, Archive is only in the actions.

## Pulling a session into a group

Any workspace can be filed under another workspace on the same host, overriding its recorded creator. Hover a row and choose Move under…, or use the row menu (Move under… is always shown on devices with a touchscreen, and when focused from the keyboard), or ask an agent: the plugin gives every agent an add_to_group tool that files a workspace under the agent's own workspace, or under one it names. Choosing Default placement, or calling the tool with null, undoes it: the workspace goes back under the session that created it, or stands alone. A pull-in always wins over the recorded creator. Pull-ins that would form a loop are refused. Two moves made at the same moment, or a loop through an archived workspace, can still form one; the view then breaks it the same way every time, keeping pull-ins over recorded creators and live workspaces' pull-ins over archived ones. The choice is stored in the workspace's metadata under workspaceStacks.groupUnder.

## What each row shows

Each row shows the workspace's status dot, title and age, its pull request number and state with a link to it, and failed or running checks. On the line under the title it also shows how many subagents and background jobs the workspace's agents are waiting on, and how many heartbeats they have, the counts Paseo's own row shows beside its title; the plugin can't read Paseo's settings to hide these. A session that grouped others has a chevron at the start of its row; collapsed, it shows how many sessions it hides. On a narrow sidebar the row can leave off that count and its age; the hover panel and the row's actions still show the group's size. When workspaces span more than one host, each row shows a host icon. A project with workspaces on several hosts shows as one section, matched by project name, with one new-workspace button that asks which host to use. Text follows the Appearance text sizes.

## Setup and limits

Requires Paseo 0.21 or later. Select it under Settings > Sidebar > Sidebar view. Collapsed groups and projects are remembered on each device.

The plugin reads workspace status, titles, creators and pull request state from the connected Paseo hosts and sends nothing elsewhere. Paseo doesn't give plugins a host's configured icon, so the host icon is a laptop for workspaces under /Users or on a Windows drive and a server otherwise. Two different repositories with the same name share a section. The view reads the first 200 workspaces of each host; past that, later workspaces show no pull request or agent counts, and creators among them can be mislabelled or out of order. Pinned workspaces are not shown first. Background workspaces and workspaces being archived are hidden. Labels, running services, pinning, mark as read and open in file manager from Paseo's own rows are not available.
