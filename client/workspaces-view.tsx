import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  usePaseo,
  useHosts,
  useProject,
  useProjects,
  useSettings,
  useWorkspaces,
  type Group,
  type PluginSidebarViewProps,
  type ProjectRef,
  type SettingsState,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, Modal, ProjectIcon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { collapsedGroups } from "../shared/collapsed-groups";
import { groupUnderOf } from "../shared/group-under";
import { MoveUnderModal, type MoveSession } from "./move-under";
import { RenameModal, type RenameSession } from "./rename";
import { byMostRecentActivity, isShownInSidebar } from "./activity";
import { chevronGutterWidth, fontSizes, hostIconName, rowFills } from "./glyphs";
import { HostFeed, useLineages } from "./host-feed";
import {
  addressKey,
  buildForest,
  countDescendants,
  groupedCounts,
  type ShownWorkspace,
  firstShownWorkspace,
  type TreeNode,
} from "./tree";
import {
  AbsentRow,
  WorkspaceRow,
  type Expander,
  type DetailsRequest,
  type HostLabelFor,
  type RowActions,
} from "./workspace-row";
import {
  ActionsModal,
  ArchiveConfirmModal,
  DetailsPanel,
  type ArchiveConfirmation,
  type ArchiveRequest,
  type DetailsTarget,
  type DialogSession,
} from "./row-overlays";

const AGE_REFRESH_MS = 30_000;
// Deeper levels stop indenting so a long chain still fits a narrow sidebar.
const MAX_INDENTED_DEPTH = 2;

interface CollapsedGroups {
  isCollapsed(key: string): boolean;
  toggle(key: string): void;
}

interface ViewContext {
  view: PluginSidebarViewProps;
  now: number;
  collapsed: CollapsedGroups;
  hostLabelFor: HostLabelFor;
  /** Section title of each project, by project address key. */
  sectionByProjectKey: ReadonlyMap<string, string>;
  actions: RowActions;
}

interface SectionContext extends ViewContext {
  /** Whether any group in the section has children, so rows keep a chevron column. */
  hasGroups: boolean;
  /** Address keys of the section's projects, one per host it is on. */
  sectionProjectKeys: ReadonlySet<string>;
}

interface ProjectSectionProps {
  title: string;
  projects: readonly ProjectRef[];
  roots: readonly TreeNode[];
  context: ViewContext;
}

interface ProjectHeadingProps {
  title: string;
  projects: readonly ProjectRef[];
  collapsed: boolean;
  toggle(): void;
  view: PluginSidebarViewProps;
}

interface NewWorkspaceButtonProps {
  projects: readonly ProjectRef[];
  projectTitle: string;
  view: PluginSidebarViewProps;
}

interface HostChoiceProps {
  project: ProjectRef;
  choose(project: ProjectRef): void;
  view: PluginSidebarViewProps;
}

interface HeadingButtonProps {
  label: string;
  onPress(): void;
  theme: PluginTheme;
  children: ReactNode;
}

interface ProjectIconSlotProps {
  project: ProjectRef | null;
  title: string;
  size: number;
}

interface HostIconProps {
  project: ProjectRef;
  view: PluginSidebarViewProps;
}

interface TreeNodeViewProps {
  node: TreeNode;
  depth: number;
  context: SectionContext;
}

interface ChildrenProps {
  node: TreeNode;
  depth: number;
  collapsed: boolean;
  context: SectionContext;
}

interface ProjectTitleInput {
  projectKey: string | null;
  context: SectionContext;
}

interface NodeRowProps {
  node: TreeNode;
  expander: Expander | null;
  context: SectionContext;
}

interface ExpanderInput {
  node: TreeNode;
  collapsed: boolean;
  toggle(): void;
}

interface SectionPlacementInput {
  forest: readonly TreeNode[];
  projectKeyByWorkspaceRefKey: ReadonlyMap<string, string>;
  sectionByProjectKey: ReadonlyMap<string, string>;
}

function useStyles(theme: PluginTheme) {
  return useMemo(() => {
    const size = fontSizes(theme);
    return {
      projectHeading: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
        marginHorizontal: 8,
        paddingHorizontal: 8,
        paddingTop: 16,
        paddingBottom: 6,
      },
      // With one "+" and the chevron, the heading's buttons are few and fixed; the name keeps a
      // couple of characters.
      projectTitle: {
        flex: 1,
        minWidth: size.base * 2,
        color: theme.colors.foreground,
        fontSize: size.base,
      },
      headingButton: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 2,
        padding: 2,
        borderRadius: 6,
      },
      hostChoiceIcon: { flexShrink: 0 },
      hostChoiceBody: { flexShrink: 1, marginLeft: 8, paddingVertical: 2 },
      hostChoiceText: { color: theme.colors.foreground, fontSize: size.base },
      hostChoicePath: { color: theme.colors.foregroundMuted, fontSize: size.sm },
      headingButtonHovered: { backgroundColor: rowFills(theme).selected },
      // The guide line runs under the parent's chevron, the way a file tree draws one: past the
      // row's margin and padding (16) to the middle of the chevron column.
      indentedChildren: {
        marginLeft: 15 + chevronGutterWidth(theme) / 2,
        paddingLeft: 0,
        borderLeftWidth: 1,
        borderLeftColor: theme.colors.border,
      },
      // Past the indented levels, children line up with their parent and draw no further guide, so a
      // long chain can't push rows off the sidebar.
      flatChildren: {},
      iconSize: size.sm,
      projectIconSize: size.base + 4,
    };
  }, [theme]);
}

/** Re-renders on an interval so each row's "5m" stays current. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), AGE_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function savedCollapsedKeys(settings: SettingsState<typeof collapsedGroups.schema>): string[] {
  if (settings.status !== "ready") {
    return [];
  }
  return settings.values.collapsed;
}

function useCollapsedGroups(): CollapsedGroups {
  const settings = useSettings(collapsedGroups);
  const collapsedKeys = useMemo(() => savedCollapsedKeys(settings), [settings]);
  const isCollapsed = useCallback((key: string) => collapsedKeys.includes(key), [collapsedKeys]);
  const toggle = useCallback(
    (key: string) => {
      if (settings.status !== "ready") {
        return;
      }
      if (collapsedKeys.includes(key)) {
        void settings.save(
          { collapsed: collapsedKeys.filter((collapsedKey) => collapsedKey !== key) },
          settings.revision,
        );
        return;
      }
      void settings.save({ collapsed: [...collapsedKeys, key] }, settings.revision);
    },
    [settings, collapsedKeys],
  );
  return useMemo(() => ({ isCollapsed, toggle }), [isCollapsed, toggle]);
}

/** Like Paseo's own sidebar, rows mark their host only once workspaces span two or more hosts. */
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

function sectionTitleOf(group: Group<ProjectRef>): string {
  return group.title ?? group.key;
}

/** Each group sits in its root's project section; an absent root uses its first live member's. */
// Sections are matched by project id, not name: a renamed project's section title is its custom
// name, while its workspaces still carry the original one.
function rootsBySection({
  forest,
  projectKeyByWorkspaceRefKey,
  sectionByProjectKey,
}: SectionPlacementInput): ReadonlyMap<string, TreeNode[]> {
  const sectionOfProject = (projectKey: string | null) => {
    if (projectKey === null) {
      return null;
    }
    return sectionByProjectKey.get(projectKey) ?? null;
  };
  const sectionOf = (node: TreeNode): string | null => {
    if (node.kind === "absent") {
      const known = sectionOfProject(node.projectKey);
      if (known !== null) {
        return known;
      }
    }
    const shown = firstShownWorkspace(node);
    if (shown === null) {
      return null;
    }
    return sectionOfProject(projectKeyByWorkspaceRefKey.get(shown.key) ?? null);
  };
  const placed = forest.flatMap((node): [string, TreeNode][] => {
    const section = sectionOf(node);
    if (section === null) {
      return [];
    }
    return [[section, node]];
  });
  return new Map(
    [...new Set(placed.map(([section]) => section))].map((section) => [
      section,
      placed.filter(([placedSection]) => placedSection === section).map(([, node]) => node),
    ]),
  );
}

const NONE = "none";

function pullInGroupKey(workspace: PluginWorkspaceSnapshot): string {
  const id = groupUnderOf(workspace.metadata);
  if (id === null) {
    return NONE;
  }
  return addressKey({ hostId: workspace.hostId, id });
}

function creatorGroupKey(workspace: PluginWorkspaceSnapshot): string {
  if (workspace.parentWorkspace === null) {
    return NONE;
  }
  return addressKey(workspace.parentWorkspace);
}

function knownGroupKey(key: string): string | null {
  if (key === NONE) {
    return null;
  }
  return key;
}

/**
 * Each shown workspace with its pull-in, recorded creator and creation time. The SDK hands out
 * refs, not snapshots, so each field comes from a query grouped by that field.
 */
function useShownWorkspaces(): ShownWorkspace[] {
  const all = useWorkspaces({ where: isShownInSidebar, orderBy: "createdAt" });
  const byPullIn = useWorkspaces({ where: isShownInSidebar, groupBy: pullInGroupKey });
  const byCreator = useWorkspaces({ where: isShownInSidebar, groupBy: creatorGroupKey });
  const byCreatedAt = useWorkspaces({
    where: isShownInSidebar,
    groupBy: (workspace) => workspace.createdAt ?? NONE,
  });
  return useMemo(() => {
    const groupKeyByRefKey = (groups: readonly Group<WorkspaceRef>[]) =>
      new Map(
        groups.flatMap((group) =>
          group.items.map((reference): [string, string] => [reference.key, group.key]),
        ),
      );
    const pullIns = groupKeyByRefKey(byPullIn);
    const creators = groupKeyByRefKey(byCreator);
    const createdAts = groupKeyByRefKey(byCreatedAt);
    const known = (value: string | undefined) => knownGroupKey(value ?? NONE);
    return all.map((reference) => {
      const createdAt = known(createdAts.get(reference.key));
      const parsed = createdAt === null ? Number.NaN : Date.parse(createdAt);
      return {
        reference,
        pulledUnderKey: known(pullIns.get(reference.key)),
        createdByKey: known(creators.get(reference.key)),
        createdAt: Number.isFinite(parsed) ? parsed : null,
      };
    });
  }, [all, byPullIn, byCreator, byCreatedAt]);
}

export function WorkspacesView(view: PluginSidebarViewProps) {
  const now = useNow();
  const collapsed = useCollapsedGroups();
  const hostLabelFor = useHostLabelFor();
  // Host objects change identity on every status update; only the list of online ids matters.
  const onlineHostKey = useHosts()
    .filter((host) => host.status === "online")
    .map((host) => host.serverId)
    .join("\n");
  const onlineHostIds = useMemo(() => onlineHostKey.split("\n").filter(Boolean), [onlineHostKey]);
  // The same project on several hosts shows as one section, as in Paseo's own sidebar.
  const projectsByName = useProjects({
    orderBy: "displayName",
    groupBy: (project) => project.displayName,
  });
  // Creators can be in another project, so the forest spans every project; each group is then
  // placed in its creator's section.
  const shown = useShownWorkspaces();
  const byActivity = useWorkspaces({ where: isShownInSidebar, orderBy: byMostRecentActivity });
  const workspacesByProject = useWorkspaces({
    where: isShownInSidebar,
    groupBy: (workspace) => addressKey(workspace.project),
  });
  // Every configured host, so an offline host's archived creators keep their cached titles.
  const allHostKey = useHosts()
    .map((host) => host.serverId)
    .join("\n");
  const allHostIds = useMemo(() => allHostKey.split("\n").filter(Boolean), [allHostKey]);
  const lineageByHost = useLineages(allHostIds);
  const sectionByProjectKey = useMemo(
    () =>
      new Map(
        projectsByName.flatMap((group) =>
          group.items.map((project): [string, string] => [
            addressKey(project),
            sectionTitleOf(group),
          ]),
        ),
      ),
    [projectsByName],
  );
  const forest = useMemo(
    () =>
      buildForest({
        shown,
        lineageByHost,
        activityRankByRefKey: new Map(byActivity.map((reference, index) => [reference.key, index])),
      }),
    [shown, byActivity, lineageByHost],
  );
  const groupedCountByKey = useMemo(() => groupedCounts(forest), [forest]);
  const roots = useMemo(() => {
    return rootsBySection({
      forest,
      projectKeyByWorkspaceRefKey: new Map(
        workspacesByProject.flatMap((group) =>
          group.items.map((reference): [string, string] => [reference.key, group.key]),
        ),
      ),
      sectionByProjectKey,
    });
  }, [forest, workspacesByProject, sectionByProjectKey]);
  // Each opening of the picker gets its own id, so a move that lands after the picker was closed
  // and reopened, even for the same workspace, doesn't close the new one.
  const [moving, setMoving] = useState<MoveSession | null>(null);
  const lastMoveId = useRef(0);
  const startMove = useCallback((reference: WorkspaceRef) => {
    lastMoveId.current += 1;
    setMoving({ reference, id: lastMoveId.current });
  }, []);
  const finishMove = useCallback((sessionId: number) => {
    setMoving((current) => (current?.id === sessionId ? null : current));
  }, []);
  const stopMoving = useCallback((open: boolean) => {
    if (!open) {
      setMoving(null);
    }
  }, []);
  const [renaming, setRenaming] = useState<RenameSession | null>(null);
  const lastRenameId = useRef(0);
  const startRename = useCallback((reference: WorkspaceRef) => {
    lastRenameId.current += 1;
    setRenaming({ reference, id: lastRenameId.current });
  }, []);
  const finishRename = useCallback((sessionId: number) => {
    setRenaming((current) => (current?.id === sessionId ? null : current));
  }, []);
  const stopRenaming = useCallback((open: boolean) => {
    if (!open) {
      setRenaming(null);
    }
  }, []);
  const [actionsSession, setActionsSession] = useState<DialogSession | null>(null);
  const lastActionsId = useRef(0);
  const openActions = useCallback((reference: WorkspaceRef) => {
    lastActionsId.current += 1;
    setActionsSession({ reference, id: lastActionsId.current });
  }, []);
  const stopActions = useCallback((open: boolean) => {
    if (!open) {
      setActionsSession(null);
    }
  }, []);
  const archive = useArchive();
  const [confirmation, setConfirmation] = useState<ArchiveConfirmation | null>(null);
  const lastConfirmationId = useRef(0);
  const requestArchive = useCallback(
    ({ reference, reasons }: ArchiveRequest) => {
      if (reasons.length === 0) {
        archive(reference);
        return;
      }
      lastConfirmationId.current += 1;
      setConfirmation({ reference, id: lastConfirmationId.current });
    },
    [archive],
  );
  const confirmArchive = useCallback(
    (confirmed: DialogSession) => {
      setConfirmation((current) => (current?.id === confirmed.id ? null : current));
      archive(confirmed.reference);
    },
    [archive],
  );
  const stopConfirming = useCallback((open: boolean) => {
    if (!open) {
      setConfirmation(null);
    }
  }, []);
  const root = useRef<View>(null);
  const [details, setDetails] = useState<DetailsTarget | null>(null);
  // The row whose details are wanted. Measuring the root is asynchronous, so a measurement that
  // lands after the row's hover ended must not show them.
  const wantedDetails = useRef<string | null>(null);
  const showDetails = useCallback(({ reference, rowCenterY }: DetailsRequest) => {
    wantedDetails.current = reference.key;
    root.current?.measureInWindow((_x, y, _width, height) => {
      if (wantedDetails.current !== reference.key) {
        return;
      }
      const edge = rowCenterY > y + height / 2 ? "top" : "bottom";
      // Leave a strip of the list visible beyond the panel, so it never fills the sidebar.
      setDetails({ reference, edge, maxHeight: Math.max(0, height - 24) });
    });
  }, []);
  const hideDetails = useCallback((reference: WorkspaceRef) => {
    if (wantedDetails.current === reference.key) {
      wantedDetails.current = null;
    }
    setDetails((current) => (current?.reference.key === reference.key ? null : current));
  }, []);
  const actions = useMemo(
    () => ({ startMove, openActions, requestArchive, showDetails, hideDetails }),
    [startMove, openActions, requestArchive, showDetails, hideDetails],
  );
  const context = useMemo(
    () => ({ view, now, collapsed, hostLabelFor, sectionByProjectKey, actions }),
    [view, now, collapsed, hostLabelFor, sectionByProjectKey, actions],
  );
  return (
    <View ref={root} style={{ flex: 1 }}>
      <ScrollView>
        <RenameModal
          renaming={renaming}
          onOpenChange={stopRenaming}
          onRenamed={finishRename}
          theme={view.theme}
        />
        <MoveUnderModal
          moving={moving}
          onOpenChange={stopMoving}
          onMoved={finishMove}
          theme={view.theme}
        />
        <ActionsModal
          session={actionsSession}
          groupedCounts={groupedCountByKey}
          onOpenChange={stopActions}
          startMove={startMove}
          startRename={startRename}
          requestArchive={requestArchive}
          theme={view.theme}
        />
        <ArchiveConfirmModal
          confirmation={confirmation}
          onOpenChange={stopConfirming}
          confirm={confirmArchive}
          theme={view.theme}
        />
        {onlineHostIds.map((hostId) => (
          <HostFeed key={hostId} hostId={hostId} />
        ))}
        {projectsByName.map((projectGroup) => (
          <ProjectSection
            key={projectGroup.key}
            title={sectionTitleOf(projectGroup)}
            projects={projectGroup.items}
            roots={roots.get(sectionTitleOf(projectGroup)) ?? []}
            context={context}
          />
        ))}
      </ScrollView>
      <DetailsPanel
        target={details}
        groupedCounts={groupedCountByKey}
        hostLabelFor={hostLabelFor}
        theme={view.theme}
      />
    </View>
  );
}

/**
 * Archives through Paseo. Paseo's daemon doesn't refuse a risky archive, so the caller confirms
 * first (see archiveReasons). A failure is shown with the host's reason.
 */
function useArchive(): (reference: WorkspaceRef) => void {
  const paseo = usePaseo();
  const toast = useToast();
  // A second click while the first archive is in flight would send a second request, which then
  // fails after the first worked.
  const pending = useRef<ReadonlySet<string>>(new Set());
  return useCallback(
    (reference: WorkspaceRef) => {
      if (pending.current.has(reference.key)) {
        return;
      }
      pending.current = new Set([...pending.current, reference.key]);
      // Resolving the ref can throw when the host has disconnected; inside the chain, that is
      // reported and clears the pending mark like any other failure.
      Promise.resolve()
        .then(() => paseo.workspaces.ref(reference).archive())
        .then((result) => {
          if (result.error !== null) {
            throw new Error(result.error);
          }
        })
        .catch((error: unknown) => {
          console.error("[workspace-stacks] archiving a workspace failed", error);
          const reason = error instanceof Error ? error.message : String(error);
          toast.error(`Couldn't archive: ${reason}`);
        })
        .finally(() => {
          pending.current = new Set([...pending.current].filter((key) => key !== reference.key));
        });
    },
    [paseo, toast],
  );
}

function ProjectSection({ title, projects, roots, context }: ProjectSectionProps) {
  const collapseKey = `project:${title}`;
  const isCollapsed = context.collapsed.isCollapsed(collapseKey);
  const toggle = useCallback(() => context.collapsed.toggle(collapseKey), [context, collapseKey]);
  const sectionContext = useMemo(
    () => ({
      ...context,
      sectionProjectKeys: new Set(projects.map(addressKey)),
      hasGroups: roots.some((root) => root.children.length > 0),
    }),
    [context, projects, roots],
  );
  const shownRoots = isCollapsed ? [] : roots;
  return (
    <View>
      <ProjectHeading
        title={title}
        projects={projects}
        collapsed={isCollapsed}
        toggle={toggle}
        view={context.view}
      />
      {shownRoots.map((node) => (
        <TreeNodeView key={node.key} node={node} depth={0} context={sectionContext} />
      ))}
    </View>
  );
}

function ProjectHeading({ title, projects, collapsed, toggle, view }: ProjectHeadingProps) {
  const styles = useStyles(view.theme);
  const [firstProject] = projects;
  const chevron = collapsed ? "ChevronRight" : "ChevronDown";
  const action = collapsed ? "Expand" : "Collapse";
  return (
    <View style={styles.projectHeading}>
      <ProjectIconSlot project={firstProject ?? null} title={title} size={styles.projectIconSize} />
      <Text accessibilityRole="header" numberOfLines={1} style={styles.projectTitle}>
        {title}
      </Text>
      <NewWorkspaceButton projects={projects} projectTitle={title} view={view} />
      <HeadingButton label={`${action} ${title}`} onPress={toggle} theme={view.theme}>
        <Icon name={chevron} size={styles.iconSize + 2} color={view.theme.colors.foregroundMuted} />
      </HeadingButton>
    </View>
  );
}

/** A project heading button that reads as a button when pointed at, like the row buttons. */
function HeadingButton({ label, onPress, theme, children }: HeadingButtonProps) {
  const styles = useStyles(theme);
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.headingButton,
        (hovered || pressed) && styles.headingButtonHovered,
      ]}
    >
      {children}
    </Pressable>
  );
}

function ProjectIconSlot({ project, title, size }: ProjectIconSlotProps) {
  if (project === null) {
    return null;
  }
  return <ProjectIcon project={project} size={size} displayName={title} />;
}

/**
 * One "+" however many hosts the project is on, so the heading always fits. With one host it
 * starts the new workspace there; with several it asks which host.
 */
function NewWorkspaceButton({ projects, projectTitle, view }: NewWorkspaceButtonProps) {
  const styles = useStyles(view.theme);
  const [choosingHost, setChoosingHost] = useState(false);
  const [onlyProject] = projects;
  const press = useCallback(() => {
    if (projects.length === 1 && onlyProject !== undefined) {
      view.navigation.openProject(onlyProject);
      return;
    }
    setChoosingHost(true);
  }, [projects.length, onlyProject, view.navigation]);
  const choose = useCallback(
    (project: ProjectRef) => {
      setChoosingHost(false);
      view.navigation.openProject(project);
    },
    [view.navigation],
  );
  return (
    <>
      <HeadingButton label={`New workspace in ${projectTitle}`} onPress={press} theme={view.theme}>
        <Icon name="Plus" size={styles.iconSize + 2} color={view.theme.colors.foregroundMuted} />
      </HeadingButton>
      <Modal
        title={`New workspace in ${projectTitle}`}
        open={choosingHost}
        onOpenChange={setChoosingHost}
      >
        <Modal.Content>
          {projects.map((project) => (
            <HostChoice key={project.key} project={project} choose={choose} view={view} />
          ))}
        </Modal.Content>
      </Modal>
    </>
  );
}

/** A host and the repository's folder on it, so two same-name repositories can be told apart. */
function HostChoice({ project, choose, view }: HostChoiceProps) {
  const styles = useStyles(view.theme);
  const hostLabel = useHosts().find((host) => host.serverId === project.hostId)?.label ?? null;
  const rootPath = useProject(project, (snapshot) => snapshot.rootPath);
  const label = hostLabel ?? project.hostId;
  const accessibilityLabel = [`On ${label}`, rootPath].filter((part) => part !== null).join(", ");
  return (
    <HeadingButton label={accessibilityLabel} onPress={() => choose(project)} theme={view.theme}>
      <View style={styles.hostChoiceIcon}>
        <HostIcon project={project} view={view} />
      </View>
      {/* The whole path, wrapped: same-name repositories can differ anywhere in it. */}
      <View style={styles.hostChoiceBody}>
        <Text style={styles.hostChoiceText}>{label}</Text>
        <Text style={styles.hostChoicePath}>{rootPath}</Text>
      </View>
    </HeadingButton>
  );
}

function HostIcon({ project, view }: HostIconProps) {
  const styles = useStyles(view.theme);
  const rootPath = useProject(project, (snapshot) => snapshot.rootPath);
  if (rootPath === null) {
    return null;
  }
  return (
    <Icon
      name={hostIconName(rootPath)}
      size={styles.iconSize}
      color={view.theme.colors.foregroundMuted}
    />
  );
}

function expanderFor({ node, collapsed, toggle }: ExpanderInput): Expander | null {
  if (node.children.length === 0) {
    return null;
  }
  return { collapsed, count: countDescendants(node), toggle };
}

function TreeNodeView({ node, depth, context }: TreeNodeViewProps) {
  const groupKey = `group:${node.key}`;
  const isCollapsed = context.collapsed.isCollapsed(groupKey);
  const toggle = useCallback(() => context.collapsed.toggle(groupKey), [context, groupKey]);
  const expander = useMemo(
    () => expanderFor({ node, collapsed: isCollapsed, toggle }),
    [node, isCollapsed, toggle],
  );
  return (
    <View>
      <NodeRow node={node} expander={expander} context={context} />
      <Children node={node} depth={depth} collapsed={isCollapsed} context={context} />
    </View>
  );
}

function Children({ node, depth, collapsed, context }: ChildrenProps) {
  const styles = useStyles(context.view.theme);
  if (collapsed || node.children.length === 0) {
    return null;
  }
  const style = depth < MAX_INDENTED_DEPTH ? styles.indentedChildren : styles.flatChildren;
  return (
    <View style={style}>
      {node.children.map((child) => (
        <TreeNodeView key={child.key} node={child} depth={depth + 1} context={context} />
      ))}
    </View>
  );
}

/** The name of an absent creator's project when it isn't this section's project. */
function projectTitleOutsideSection({ projectKey, context }: ProjectTitleInput): string | null {
  if (projectKey === null || context.sectionProjectKeys.has(projectKey)) {
    return null;
  }
  return context.sectionByProjectKey.get(projectKey) ?? null;
}

function NodeRow({ node, expander, context }: NodeRowProps) {
  if (node.kind === "absent") {
    return (
      <AbsentRow
        title={node.title}
        chevronGutter={context.hasGroups}
        archived={node.archived}
        otherProject={projectTitleOutsideSection({ projectKey: node.projectKey, context })}
        view={context.view}
        expander={expander}
      />
    );
  }
  return (
    <WorkspaceRow
      reference={node.reference}
      view={context.view}
      now={context.now}
      hostLabelFor={context.hostLabelFor}
      sectionProjectKeys={context.sectionProjectKeys}
      expander={expander}
      chevronGutter={context.hasGroups}
      actions={context.actions}
    />
  );
}
