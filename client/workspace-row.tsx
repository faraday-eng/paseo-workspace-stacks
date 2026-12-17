import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  openExternalUrl,
  useProject,
  useWorkspace,
  type ProjectRef,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  Pressable,
  Text,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
} from "react-native";
import { formatAge, lastActivityAt } from "./activity";
import { fontSizes, hostIconName, rowFills, SpinningIcon, StatusDot } from "./glyphs";
import { addressKey } from "./tree";
import { controlsCanWaitForHover, isKeyboardFocus } from "./web";
import { usePullRequest, type PullRequestState, type PullRequestSummary } from "./host-feed";

type ThemeColor = keyof PluginTheme["colors"];

/** The host's name, or null when every visible workspace is on one host. */
export type HostLabelFor = (hostId: string) => string | null;

/** A row that heads a group of the workspaces it created. */
export interface Expander {
  collapsed: boolean;
  count: number;
  toggle(): void;
}

interface Presentation {
  icon: string;
  color: ThemeColor;
}

const pullRequestPresentation: Record<PullRequestState, Presentation> = {
  open: { icon: "GitPullRequest", color: "statusSuccess" },
  draft: { icon: "GitPullRequestDraft", color: "foregroundMuted" },
  merged: { icon: "GitMerge", color: "statusSuccess" },
  closed: { icon: "GitPullRequestClosed", color: "statusDanger" },
};

const pullRequestTextColor: Record<PullRequestState, ThemeColor> = {
  open: "foregroundMuted",
  draft: "foregroundMuted",
  merged: "statusSuccess",
  closed: "statusDanger",
};

interface WorkspaceRowProps {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  now: number;
  hostLabelFor: HostLabelFor;
  /** Address keys of the section's projects; a workspace from another project is tagged. */
  sectionProjectKeys: ReadonlySet<string>;
  expander: Expander | null;
  startMove(reference: WorkspaceRef): void;
}

interface AbsentRowProps {
  title: string | null;
  archived: boolean;
  /** Its project's name, when that differs from the section's. */
  otherProject: string | null;
  view: PluginSidebarViewProps;
  expander: Expander | null;
}

interface AgeProps {
  workspace: PluginWorkspaceSnapshot;
  now: number;
  theme: PluginTheme;
}

interface ExpanderSlotProps {
  expander: Expander | null;
  theme: PluginTheme;
}

interface ProjectItemProps {
  project: ProjectRef | null;
  theme: PluginTheme;
}

interface ProjectOutsideSectionInput {
  project: ProjectRef;
  sectionProjectKeys: ReadonlySet<string>;
}

interface ProjectTagProps {
  name: string | null;
  theme: PluginTheme;
}

interface ProjectNameProps {
  project: ProjectRef;
  theme: PluginTheme;
}

interface PullRequestSlotProps {
  pullRequest: PullRequestSummary | null;
  theme: PluginTheme;
}

interface RowActionsInput {
  pullRequest: PullRequestSummary | null;
  expander: Expander | null;
  canMove: boolean;
}

interface MoveButtonProps {
  visible: boolean;
  open(): void;
  theme: PluginTheme;
}

interface ExpanderButtonProps {
  expander: Expander;
  theme: PluginTheme;
}

interface MetaLineProps {
  workspace: PluginWorkspaceSnapshot;
  pullRequest: PullRequestSummary | null;
  hostLabel: string | null;
  otherProject: ProjectRef | null;
  theme: PluginTheme;
}

interface HostItemProps {
  label: string | null;
  directory: string;
  theme: PluginTheme;
}

interface PullRequestItemProps {
  pullRequest: PullRequestSummary;
  theme: PluginTheme;
}

export function useRowStyles(theme: PluginTheme) {
  return useMemo(() => {
    const size = fontSizes(theme);
    const fills = rowFills(theme);
    return {
      row: {
        flexDirection: "row" as const,
        alignItems: "flex-start" as const,
        marginHorizontal: 8,
        paddingHorizontal: 8,
        paddingVertical: 8,
        borderRadius: 8,
      },
      hoveredRow: { backgroundColor: fills.hover },
      activeRow: { backgroundColor: fills.selected },
      dotColumn: {
        width: 16,
        height: size.base * 1.4,
        justifyContent: "center" as const,
      },
      body: { flex: 1, gap: 2 },
      titleLine: { flexDirection: "row" as const, alignItems: "center" as const },
      title: {
        flex: 1,
        color: theme.colors.foreground,
        fontSize: size.base,
        lineHeight: size.base * 1.4,
      },
      archivedTitle: {
        flex: 1,
        color: theme.colors.foregroundMuted,
        fontSize: size.base,
        lineHeight: size.base * 1.4,
        fontStyle: "italic" as const,
      },
      age: { color: theme.colors.foregroundMuted, fontSize: size.sm, marginLeft: 8 },
      meta: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 10,
        overflow: "hidden" as const,
      },
      metaItem: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 4,
        flexShrink: 0,
      },
      shrinkable: { flexShrink: 1, minWidth: 0 },
      metaText: { fontSize: size.sm },
      expander: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 2,
        marginLeft: 8,
      },
      expanderText: { color: theme.colors.foregroundMuted, fontSize: size.sm },
      iconSize: size.sm,
    };
  }, [theme]);
}

const OPEN_PULL_REQUEST_ACTION = "openPullRequest";
const TOGGLE_GROUP_ACTION = "toggleGroup";
const MOVE_UNDER_ACTION = "moveUnder";

interface HoverPart {
  onHoverIn(): void;
  onHoverOut(): void;
}

interface RowHover {
  hovered: boolean;
  part(name: string): HoverPart;
}

/**
 * React Native Web ends a row's hover when the pointer moves onto a button inside it. Each
 * pressable in the row reports its own hover, and the row counts as hovered while any of them is,
 * whatever order the enter and leave events arrive in.
 */
function useRowHover(): RowHover {
  const [hoveredParts, setHoveredParts] = useState<ReadonlySet<string>>(new Set());
  const part = useCallback(
    (name: string): HoverPart => ({
      onHoverIn: () => setHoveredParts((previous) => new Set([...previous, name])),
      onHoverOut: () =>
        setHoveredParts((previous) => new Set([...previous].filter((other) => other !== name))),
    }),
    [],
  );
  return useMemo(() => ({ hovered: hoveredParts.size > 0, part }), [hoveredParts, part]);
}

// Holds only the stable `part` factory, so an inner button's effect doesn't rerun on every hover.
const RowHoverContext = createContext<RowHover["part"] | null>(null);

const noHover: HoverPart = { onHoverIn: () => {}, onHoverOut: () => {} };

/**
 * Hover handlers for a pressable inside a row; outside a row they do nothing. A part that unmounts
 * while hovered, such as a chevron whose last child was archived, gets no leave event, so it is
 * removed when it unmounts.
 */
function useHoverPart(name: string): HoverPart {
  const part = useContext(RowHoverContext);
  const handlers = useMemo(() => part?.(name) ?? noHover, [part, name]);
  useEffect(() => handlers.onHoverOut, [handlers]);
  return handlers;
}

// The row groups its children for screen readers, so the nested link and chevron are also
// offered as actions on the row.
function rowAccessibilityActions({ pullRequest, expander, canMove }: RowActionsInput) {
  const actions = [
    pullRequest && {
      name: OPEN_PULL_REQUEST_ACTION,
      label: `Open pull request ${pullRequest.number}`,
    },
    expander && { name: TOGGLE_GROUP_ACTION, label: expanderLabel(expander) },
    canMove ? { name: MOVE_UNDER_ACTION, label: "Move under…" } : null,
  ];
  return actions.filter((action) => action !== null);
}

function expanderLabel(expander: Expander): string {
  const action = expander.collapsed ? "Show" : "Hide";
  return `${action} ${expander.count} grouped sessions`;
}

function pullRequestDescription(pullRequest: PullRequestSummary | null): string | null {
  if (pullRequest === null) {
    return null;
  }
  const checks = pullRequest.checks === null ? "" : `, checks ${pullRequest.checks}`;
  return `pull request ${pullRequest.number} ${pullRequest.state}${checks}`;
}

function useOpenPullRequest(): (url: string) => void {
  const toast = useToast();
  return useCallback(
    (url: string) => {
      openExternalUrl(url).catch(() => toast.error("Couldn't open the pull request"));
    },
    [toast],
  );
}

function projectOutsideSection({
  project,
  sectionProjectKeys,
}: ProjectOutsideSectionInput): ProjectRef | null {
  if (sectionProjectKeys.has(addressKey(project))) {
    return null;
  }
  return project;
}

function stopRowPress(event: GestureResponderEvent) {
  event.stopPropagation();
}

export function WorkspaceRow({
  reference,
  view,
  now,
  hostLabelFor,
  sectionProjectKeys,
  expander,
  startMove,
}: WorkspaceRowProps) {
  const styles = useRowStyles(view.theme);
  const workspace = useWorkspace(reference);
  const pullRequest = usePullRequest(reference);
  const openPullRequest = useOpenPullRequest();
  const hover = useRowHover();
  const rowHover = hover.part("row");
  const startMoving = useCallback(() => startMove(reference), [startMove, reference]);
  const open = useCallback(
    () => view.navigation.openWorkspace(reference),
    [view.navigation, reference],
  );
  if (workspace === null) {
    return null;
  }
  const title = workspace.title ?? workspace.name;
  const isActive = view.active.workspace?.key === reference.key;
  const accessibilityLabel = [title, workspace.indicatorLabel, pullRequestDescription(pullRequest)]
    .filter((part): part is string => part !== null)
    .join(", ");
  const runAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === OPEN_PULL_REQUEST_ACTION && pullRequest !== null) {
      openPullRequest(pullRequest.url);
      return;
    }
    if (event.nativeEvent.actionName === TOGGLE_GROUP_ACTION && expander !== null) {
      expander.toggle();
      return;
    }
    if (event.nativeEvent.actionName === MOVE_UNDER_ACTION) {
      startMoving();
    }
  };
  const otherProject = projectOutsideSection({ project: workspace.project, sectionProjectKeys });
  return (
    <RowHoverContext.Provider value={hover.part}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${accessibilityLabel}`}
        accessibilityActions={rowAccessibilityActions({ pullRequest, expander, canMove: true })}
        onAccessibilityAction={runAccessibilityAction}
        onPress={open}
        onHoverIn={rowHover.onHoverIn}
        onHoverOut={rowHover.onHoverOut}
        style={({ pressed }) => [
          styles.row,
          hover.hovered && styles.hoveredRow,
          (isActive || pressed) && styles.activeRow,
        ]}
      >
        <View style={styles.dotColumn}>
          <StatusDot indicator={workspace.indicator} theme={view.theme} />
        </View>
        <View style={styles.body}>
          <View style={styles.titleLine}>
            <Text numberOfLines={1} style={styles.title}>
              {title}
            </Text>
            <MoveButton
              visible={hover.hovered || !controlsCanWaitForHover()}
              open={startMoving}
              theme={view.theme}
            />
            <ExpanderSlot expander={expander} theme={view.theme} />
            <Age workspace={workspace} now={now} theme={view.theme} />
          </View>
          <MetaLine
            workspace={workspace}
            pullRequest={pullRequest}
            hostLabel={hostLabelFor(workspace.hostId)}
            otherProject={otherProject}
            theme={view.theme}
          />
        </View>
      </Pressable>
    </RowHoverContext.Provider>
  );
}

function Age({ workspace, now, theme }: AgeProps) {
  const styles = useRowStyles(theme);
  const activityAt = lastActivityAt(workspace);
  if (activityAt === null) {
    return null;
  }
  return <Text style={styles.age}>{formatAge(now - activityAt)}</Text>;
}

function ExpanderSlot({ expander, theme }: ExpanderSlotProps) {
  if (expander === null) {
    return null;
  }
  return <ExpanderButton expander={expander} theme={theme} />;
}

/**
 * A creator the sidebar doesn't show, heading the live workspaces it created: archived, or live
 * but hidden as a background workspace or one being archived.
 */
export function AbsentRow({ title, archived, otherProject, view, expander }: AbsentRowProps) {
  const styles = useRowStyles(view.theme);
  const label = title ?? "Archived session";
  const state = archived ? "archived" : "hidden";
  const runAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === TOGGLE_GROUP_ACTION && expander !== null) {
      expander.toggle();
    }
  };
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`${label}, ${state}`}
      accessibilityActions={rowAccessibilityActions({
        pullRequest: null,
        expander,
        canMove: false,
      })}
      onAccessibilityAction={runAccessibilityAction}
    >
      <View style={styles.dotColumn} />
      <View style={styles.body}>
        <View style={styles.titleLine}>
          <Text numberOfLines={1} style={styles.archivedTitle}>
            {label}
          </Text>
          <ExpanderSlot expander={expander} theme={view.theme} />
        </View>
        <ProjectTag name={otherProject} theme={view.theme} />
      </View>
    </View>
  );
}

function MoveButton({ visible, open, theme }: MoveButtonProps) {
  const styles = useRowStyles(theme);
  const hover = useHoverPart("move");
  // Keyboard focus counts as hover, so a focused button is visible.
  const focus = useHoverPart("moveFocus");
  // A mouse click also focuses the button; only keyboard focus should keep it shown.
  const showOnKeyboardFocus = useCallback(
    (event: unknown) => {
      if (isKeyboardFocus(event)) {
        focus.onHoverIn();
      }
    },
    [focus],
  );
  const press = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      open();
    },
    [open],
  );
  // Always mounted, only transparent while hidden: unmounting it when the row's hover ends would
  // remove it in the moment the pointer moves onto it. Mounted, it is also reachable by keyboard.
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Move under…"
      hitSlop={6}
      onPressIn={stopRowPress}
      onPress={press}
      onHoverIn={hover.onHoverIn}
      onHoverOut={hover.onHoverOut}
      onFocus={showOnKeyboardFocus}
      onBlur={focus.onHoverOut}
      style={[styles.expander, { opacity: visible ? 1 : 0 }]}
    >
      <Icon name="FolderInput" size={styles.iconSize + 2} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

function ExpanderButton({ expander, theme }: ExpanderButtonProps) {
  const styles = useRowStyles(theme);
  const hover = useHoverPart("expander");
  const toggle = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      expander.toggle();
    },
    [expander],
  );
  const chevron = expander.collapsed ? "ChevronRight" : "ChevronDown";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={expanderLabel(expander)}
      hitSlop={6}
      onPressIn={stopRowPress}
      onPress={toggle}
      onHoverIn={hover.onHoverIn}
      onHoverOut={hover.onHoverOut}
      style={styles.expander}
    >
      <Text style={styles.expanderText}>{expander.count}</Text>
      <Icon name={chevron} size={styles.iconSize} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

function MetaLine({ workspace, pullRequest, hostLabel, otherProject, theme }: MetaLineProps) {
  const styles = useRowStyles(theme);
  if (hostLabel === null && pullRequest === null && otherProject === null) {
    return null;
  }
  return (
    <View style={styles.meta}>
      <HostItem label={hostLabel} directory={workspace.directory} theme={theme} />
      <ProjectItem project={otherProject} theme={theme} />
      <PullRequestSlot pullRequest={pullRequest} theme={theme} />
    </View>
  );
}

function PullRequestSlot({ pullRequest, theme }: PullRequestSlotProps) {
  if (pullRequest === null) {
    return null;
  }
  return <PullRequestItem pullRequest={pullRequest} theme={theme} />;
}

function ProjectItem({ project, theme }: ProjectItemProps) {
  if (project === null) {
    return null;
  }
  return <ProjectName project={project} theme={theme} />;
}

function ProjectTag({ name, theme }: ProjectTagProps) {
  const styles = useRowStyles(theme);
  if (name === null) {
    return null;
  }
  return (
    <View style={[styles.metaItem, styles.shrinkable]} accessibilityLabel={`In ${name}`}>
      <Icon name="Folder" size={styles.iconSize} color={theme.colors.foregroundMuted} />
      <Text
        numberOfLines={1}
        style={[styles.metaText, styles.shrinkable, { color: theme.colors.foregroundMuted }]}
      >
        {name}
      </Text>
    </View>
  );
}

/** The tag's name shrinks before the pull request link does, so the link stays visible. */
function ProjectName({ project, theme }: ProjectNameProps) {
  const name = useProject(project, (snapshot) => snapshot.displayName);
  return <ProjectTag name={name} theme={theme} />;
}

function HostItem({ label, directory, theme }: HostItemProps) {
  const styles = useRowStyles(theme);
  if (label === null) {
    return null;
  }
  return (
    <View style={styles.metaItem} accessibilityLabel={`On ${label}`}>
      <Icon
        name={hostIconName(directory)}
        size={styles.iconSize}
        color={theme.colors.foregroundMuted}
      />
    </View>
  );
}

function PullRequestGlyph({ pullRequest, theme }: PullRequestItemProps) {
  const size = fontSizes(theme).sm;
  if (pullRequest.checks === "failed") {
    return <Icon name="CircleX" size={size} color={theme.colors.statusDanger} />;
  }
  if (pullRequest.checks === "running") {
    return <SpinningIcon name="LoaderCircle" size={size} color={theme.colors.accent} />;
  }
  const presentation = pullRequestPresentation[pullRequest.state];
  return <Icon name={presentation.icon} size={size} color={theme.colors[presentation.color]} />;
}

function pullRequestText(pullRequest: PullRequestSummary): string {
  if (pullRequest.checks === "failed") {
    return `${pullRequest.number} checks failed`;
  }
  if (pullRequest.state === "open") {
    return `${pullRequest.number}`;
  }
  return `${pullRequest.number} ${pullRequest.state}`;
}

function pullRequestColor(pullRequest: PullRequestSummary): ThemeColor {
  if (pullRequest.checks === "failed") {
    return "statusDanger";
  }
  return pullRequestTextColor[pullRequest.state];
}

function PullRequestItem({ pullRequest, theme }: PullRequestItemProps) {
  const styles = useRowStyles(theme);
  const open = useOpenPullRequest();
  const hover = useHoverPart("pullRequest");
  const openPullRequest = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      open(pullRequest.url);
    },
    [open, pullRequest.url],
  );
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open pull request ${pullRequest.number}`}
      hitSlop={4}
      onPressIn={stopRowPress}
      onPress={openPullRequest}
      onHoverIn={hover.onHoverIn}
      onHoverOut={hover.onHoverOut}
      style={styles.metaItem}
    >
      <PullRequestGlyph pullRequest={pullRequest} theme={theme} />
      <Text
        numberOfLines={1}
        style={[styles.metaText, { color: theme.colors[pullRequestColor(pullRequest)] }]}
      >
        {pullRequestText(pullRequest)}
      </Text>
    </Pressable>
  );
}
