import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  useHosts,
  useProjects,
  useSettings,
  useWorkspace,
  useWorkspaces,
  type Group,
  type PluginSidebarViewProps,
  type ProjectRef,
  type SettingsState,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { useCallback, useMemo } from "react";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { collapsedStacks } from "../shared/collapsed-stacks";
import { StatusGlyph } from "./status-glyph";
import {
  buildStackLookups,
  byMostRecentActivity,
  byStackPosition,
  byUrgency,
  isShownInSidebar,
  namedStackLookupKeys,
  ownStackName,
  stackGroup,
  treeCreatorKey,
  type StackLookups,
} from "./stacks";
import { WorkspaceRow, type HostLabelFor } from "./workspace-row";
import { PullRequestFeed } from "./workspace-runtime";

const ARCHIVED_CREATOR_TITLE = "Created by an archived workspace";

interface CollapsedStacks {
  isCollapsed(groupKey: string): boolean;
  toggle(groupKey: string): void;
}

interface ViewProps {
  view: PluginSidebarViewProps;
}

interface ProjectSectionProps extends ViewProps {
  title: string;
  projects: readonly ProjectRef[];
  collapsed: CollapsedStacks;
  lookups: StackLookups;
  hostLabelFor: HostLabelFor;
}

interface ProjectHeadingProps extends ViewProps {
  title: string;
  projects: readonly ProjectRef[];
}

interface NewWorkspaceButtonProps extends ViewProps {
  project: ProjectRef;
  projectTitle: string;
  hostLabel: string | null;
}

interface StackProps extends ViewProps {
  group: Group<WorkspaceRef>;
  members: readonly WorkspaceRef[];
  collapsed: boolean;
  toggle(groupKey: string): void;
  hostLabelFor: HostLabelFor;
}

interface StackMembersProps extends ViewProps {
  collapsed: boolean;
  members: readonly WorkspaceRef[];
  hostLabelFor: HostLabelFor;
}

interface StackIndicatorProps extends ViewProps {
  members: readonly WorkspaceRef[];
}

interface StackTitleProps {
  group: Group<WorkspaceRef>;
  members: readonly WorkspaceRef[];
}

interface WorkspaceRefProps {
  reference: WorkspaceRef;
}

interface WorkspaceGlyphProps extends ViewProps {
  reference: WorkspaceRef;
}

function useStyles(theme: PluginTheme) {
  return useMemo(
    () => ({
      projectHeading: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        paddingHorizontal: 12,
        paddingTop: 14,
        paddingBottom: 4,
      },
      projectTitle: {
        color: theme.colors.foregroundMuted,
        fontSize: 11,
        fontWeight: "600" as const,
        flex: 1,
      },
      newWorkspace: { color: theme.colors.foregroundMuted, fontSize: 12, paddingLeft: 8 },
      stackHeading: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        minHeight: 28,
        paddingHorizontal: 12,
      },
      stackTitle: {
        color: theme.colors.foreground,
        fontSize: 12,
        fontWeight: "600" as const,
        flex: 1,
        marginLeft: 8,
      },
      stackCount: { color: theme.colors.foregroundMuted, fontSize: 11 },
      stackMembers: {
        marginLeft: 17,
        borderLeftWidth: 1,
        borderLeftColor: theme.colors.border,
      },
    }),
    [theme],
  );
}

function savedCollapsedKeys(settings: SettingsState<typeof collapsedStacks.schema>): string[] {
  if (settings.status !== "ready") {
    return [];
  }
  return settings.values.collapsed;
}

function useCollapsedStacks(): CollapsedStacks {
  const settings = useSettings(collapsedStacks);
  const collapsedKeys = useMemo(() => savedCollapsedKeys(settings), [settings]);
  const isCollapsed = useCallback(
    (groupKey: string) => collapsedKeys.includes(groupKey),
    [collapsedKeys],
  );
  const toggle = useCallback(
    (groupKey: string) => {
      if (settings.status !== "ready") {
        return;
      }
      if (collapsedKeys.includes(groupKey)) {
        const collapsed = collapsedKeys.filter((key) => key !== groupKey);
        void settings.save({ collapsed }, settings.revision);
        return;
      }
      void settings.save({ collapsed: [...collapsedKeys, groupKey] }, settings.revision);
    },
    [settings, collapsedKeys],
  );
  return useMemo(() => ({ isCollapsed, toggle }), [isCollapsed, toggle]);
}

function useStackLookups(): StackLookups {
  const namedStackGroups = useWorkspaces({
    where: (workspace) => isShownInSidebar(workspace) && ownStackName(workspace) !== null,
    orderBy: "createdAt",
    groupBy: namedStackLookupKeys,
  });
  return useMemo(() => buildStackLookups(namedStackGroups), [namedStackGroups]);
}

/** Like Paseo's own sidebar, rows name their host only once workspaces span two or more hosts. */
function useHostLabelFor(): HostLabelFor {
  const hosts = useHosts();
  const workspacesByHost = useWorkspaces({
    where: isShownInSidebar,
    groupBy: (workspace) => workspace.hostId,
  });
  const spansHosts = workspacesByHost.length >= 2;
  return useMemo(() => {
    const labelByHostId = new Map(hosts.map((host) => [host.serverId, host.label]));
    return (hostId: string) => {
      if (!spansHosts) {
        return null;
      }
      return labelByHostId.get(hostId) ?? hostId;
    };
  }, [hosts, spansHosts]);
}

export function StacksView(view: PluginSidebarViewProps) {
  // The same project on several hosts shows as one section, as in Paseo's own sidebar.
  const projectsByName = useProjects({
    orderBy: "displayName",
    groupBy: (project) => project.displayName,
  });
  const collapsed = useCollapsedStacks();
  const lookups = useStackLookups();
  const hostLabelFor = useHostLabelFor();
  const onlineHosts = useHosts().filter((host) => host.status === "online");
  return (
    <ScrollView>
      {onlineHosts.map((host) => (
        <PullRequestFeed key={host.serverId} hostId={host.serverId} />
      ))}
      {projectsByName.map((projectGroup) => (
        <ProjectSection
          key={projectGroup.key}
          title={projectGroup.title ?? projectGroup.key}
          projects={projectGroup.items}
          view={view}
          collapsed={collapsed}
          lookups={lookups}
          hostLabelFor={hostLabelFor}
        />
      ))}
    </ScrollView>
  );
}

function ProjectSection({
  title,
  projects,
  view,
  collapsed,
  lookups,
  hostLabelFor,
}: ProjectSectionProps) {
  const projectKeys = useMemo(() => new Set(projects.map((project) => project.key)), [projects]);
  const isVisibleInProject = (workspace: PluginWorkspaceSnapshot) =>
    projectKeys.has(workspace.project.key) && isShownInSidebar(workspace);
  const groupInStack = (workspace: PluginWorkspaceSnapshot) => stackGroup(workspace, lookups);
  // Groups appear in the order of their first item, so one query orders the groups by their most
  // recently active member and the other orders the members inside each group.
  const groupsByActivity = useWorkspaces({
    where: isVisibleInProject,
    orderBy: byMostRecentActivity,
    groupBy: groupInStack,
  });
  const groupsByPosition = useWorkspaces({
    where: isVisibleInProject,
    orderBy: byStackPosition,
    groupBy: groupInStack,
  });
  const membersByGroupKey = useMemo(
    () => new Map(groupsByPosition.map((group) => [group.key, group.items])),
    [groupsByPosition],
  );
  return (
    <View>
      <ProjectHeading title={title} projects={projects} view={view} />
      {groupsByActivity.map((group) => {
        const members = membersByGroupKey.get(group.key) ?? group.items;
        const [onlyMember] = members;
        if (members.length === 1 && onlyMember !== undefined) {
          return (
            <WorkspaceRow
              key={group.key}
              reference={onlyMember}
              view={view}
              hostLabelFor={hostLabelFor}
            />
          );
        }
        return (
          <Stack
            key={group.key}
            group={group}
            members={members}
            view={view}
            collapsed={collapsed.isCollapsed(group.key)}
            toggle={collapsed.toggle}
            hostLabelFor={hostLabelFor}
          />
        );
      })}
    </View>
  );
}

/** A section on several hosts gets one new-workspace button per host, each naming its host. */
function ProjectHeading({ title, projects, view }: ProjectHeadingProps) {
  const styles = useStyles(view.theme);
  const hosts = useHosts();
  const isOnSeveralHosts = projects.length > 1;
  const hostLabel = (hostId: string) =>
    hosts.find((host) => host.serverId === hostId)?.label ?? hostId;
  return (
    <View style={styles.projectHeading}>
      <Text accessibilityRole="header" numberOfLines={1} style={styles.projectTitle}>
        {title}
      </Text>
      {projects.map((project) => (
        <NewWorkspaceButton
          key={project.key}
          project={project}
          projectTitle={title}
          hostLabel={isOnSeveralHosts ? hostLabel(project.hostId) : null}
          view={view}
        />
      ))}
    </View>
  );
}

function NewWorkspaceButton({ project, projectTitle, hostLabel, view }: NewWorkspaceButtonProps) {
  const styles = useStyles(view.theme);
  const openNewWorkspace = useCallback(
    () => view.navigation.openProject(project),
    [view.navigation, project],
  );
  const where = hostLabel === null ? "" : ` on ${hostLabel}`;
  const label = hostLabel === null ? "+" : `+ ${hostLabel}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`New workspace in ${projectTitle}${where}`}
      onPress={openNewWorkspace}
    >
      <Text numberOfLines={1} style={styles.newWorkspace}>
        {label}
      </Text>
    </Pressable>
  );
}

function Stack({ group, members, view, collapsed, toggle, hostLabelFor }: StackProps) {
  const styles = useStyles(view.theme);
  const toggleStack = useCallback(() => toggle(group.key), [toggle, group.key]);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={collapsed ? "Expand stack" : "Collapse stack"}
        onPress={toggleStack}
        style={styles.stackHeading}
      >
        <StackIndicator members={members} view={view} />
        <Text numberOfLines={1} style={styles.stackTitle}>
          {collapsed ? "▸ " : "▾ "}
          <StackTitle group={group} members={members} />
        </Text>
        <Text style={styles.stackCount}>{members.length}</Text>
      </Pressable>
      <StackMembers
        collapsed={collapsed}
        members={members}
        view={view}
        hostLabelFor={hostLabelFor}
      />
    </View>
  );
}

function StackMembers({ collapsed, members, view, hostLabelFor }: StackMembersProps) {
  const styles = useStyles(view.theme);
  if (collapsed) {
    return null;
  }
  return (
    <View style={styles.stackMembers}>
      {members.map((member) => (
        <WorkspaceRow key={member.key} reference={member} view={view} hostLabelFor={hostLabelFor} />
      ))}
    </View>
  );
}

/** Shows the most urgent member's status, so a collapsed stack can't hide one that needs input. */
function StackIndicator({ members, view }: StackIndicatorProps) {
  const memberKeys = useMemo(() => new Set(members.map((member) => member.key)), [members]);
  const [mostUrgent] = useWorkspaces({
    where: (workspace) => memberKeys.has(workspace.ref.key),
    orderBy: byUrgency,
  });
  if (mostUrgent === undefined) {
    return <StatusGlyph indicator="done" theme={view.theme} />;
  }
  return <WorkspaceGlyph reference={mostUrgent} view={view} />;
}

function WorkspaceGlyph({ reference, view }: WorkspaceGlyphProps) {
  const indicator = useWorkspace(reference, (workspace) => workspace.indicator);
  return <StatusGlyph indicator={indicator ?? "done"} theme={view.theme} />;
}

function StackTitle({ group, members }: StackTitleProps) {
  if (group.title !== null) {
    return <>{group.title}</>;
  }
  const creatorKey = treeCreatorKey(group.key);
  const creatorMember = members.find((member) => member.key === creatorKey);
  if (creatorMember !== undefined) {
    return <WorkspaceTitle reference={creatorMember} />;
  }
  const [firstMember] = members;
  if (firstMember === undefined) {
    return <>{ARCHIVED_CREATOR_TITLE}</>;
  }
  return <CreatorTitle reference={firstMember} />;
}

function CreatorTitle({ reference }: WorkspaceRefProps) {
  const creator = useWorkspace(reference, (workspace) => workspace.parentWorkspace);
  if (creator === null) {
    return <>{ARCHIVED_CREATOR_TITLE}</>;
  }
  return <WorkspaceTitle reference={creator} />;
}

function WorkspaceTitle({ reference }: WorkspaceRefProps) {
  const title = useWorkspace(reference, (workspace) => workspace.title ?? workspace.name);
  return <>{title ?? ARCHIVED_CREATOR_TITLE}</>;
}
