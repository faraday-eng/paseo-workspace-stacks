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
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  Platform,
  Pressable,
  Text,
  View,
  type LayoutChangeEvent,
  type PressableProps,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
} from "react-native";
import { formatAge, lastActivityAt } from "./activity";
import {
  chevronGutterWidth,
  fontSizes,
  hostIconName,
  rowFills,
  runningColor,
  SpinningIcon,
  StatusDot,
} from "./glyphs";
import { useArchiveReasons, type ArchiveRequest } from "./row-overlays";
import { addressKey } from "./tree";
import { controlsCanWaitForHover, isKeyboardFocus } from "./web";
import {
  useAgentCounts,
  usePullRequest,
  type AgentCounts,
  type PullRequestState,
  type PullRequestSummary,
} from "./host-feed";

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
  /** Whether the section has groups, so this row keeps a column for the chevron. */
  chevronGutter: boolean;
  actions: RowActions;
}

/** A hovered row and its vertical centre on screen, so the panel can dock away from it. */
export interface DetailsRequest {
  reference: WorkspaceRef;
  rowCenterY: number;
}

interface HoverDelayInput {
  hovered: boolean;
}

/** What a row asks of the view: dialogs, archiving and the docked details panel. */
export interface RowActions {
  startMove(reference: WorkspaceRef): void;
  openActions(reference: WorkspaceRef): void;
  requestArchive(request: ArchiveRequest): void;
  showDetails(request: DetailsRequest): void;
  hideDetails(reference: WorkspaceRef): void;
}

interface ContextMenuEvent {
  preventDefault(): void;
}

// React Native Web forwards onContextMenu (a right-click) on Pressable, though React Native's
// types don't list it; native ignores it and uses long-press instead.
const ContextPressable: ComponentType<
  PressableProps & { onContextMenu?(event: ContextMenuEvent): void }
> = Pressable;

interface TrailingControlsProps {
  /** False when the title line is too narrow for the age beside Move and Archive. */
  showAge: boolean;
  hovered: boolean;
  canWaitForHover: boolean;
  workspace: PluginWorkspaceSnapshot;
  now: number;
  startMoving(): void;
  archive(): void;
  theme: PluginTheme;
}

interface ChevronGutterProps {
  shown: boolean;
  expander: Expander | null;
  theme: PluginTheme;
}

interface LeadingProps {
  expander: Expander | null;
  /** Whether the section has groups, so its rows keep a column for the chevron. */
  gutter: boolean;
  theme: PluginTheme;
  children: ReactNode;
}

interface CountBadgesProps {
  counts: AgentCounts;
  theme: PluginTheme;
}

interface CountBadgeProps {
  icon: string;
  count: number;
  color: string;
  label: string;
  theme: PluginTheme;
}

interface ArchiveSlotProps {
  shown: boolean;
  archive(): void;
  theme: PluginTheme;
}

interface ButtonIconColorInput {
  /** Hovered directly or pressed. */
  lit: boolean;
  theme: PluginTheme;
}

interface ArchiveButtonProps {
  archive(): void;
  theme: PluginTheme;
}

interface AbsentRowProps {
  title: string | null;
  chevronGutter: boolean;
  archived: boolean;
  /** Its project's name, when that differs from the section's. */
  otherProject: string | null;
  view: PluginSidebarViewProps;
  expander: Expander | null;
}

interface TitleLineFitInput {
  /** The title line's measured width, or null before its first layout. */
  width: number | null;
  countText: string | null;
  canWaitForHover: boolean;
  theme: PluginTheme;
}

interface TitleLineFit {
  showCount: boolean;
  showAge: boolean;
}

interface CollapsedCountProps {
  shown: boolean;
  expander: Expander | null;
  theme: PluginTheme;
}

interface AgeProps {
  shown: boolean;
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
  agentCounts: AgentCounts;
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

/** Move, plus Archive where a mouse can show it: each an icon with padding and a margin. */
function touchButtonsWidth(iconSize: number): number {
  const buttonWidth = iconSize + 2 + 6 + 2;
  return Platform.OS === "web" ? buttonWidth * 2 : buttonWidth;
}

// At least as wide as Archive and Move, which lie over the age on hover.
const TRAILING_WIDTH = 52;

// Text widths are estimated, since a part that isn't rendered can't be measured.
const AVERAGE_CHARACTER_WIDTH = 0.6;
// "999d" is the longest age; reserving it keeps the age from appearing and vanishing as it ticks.
const WIDEST_AGE_CHARACTERS = 4;

/**
 * Which optional parts fit on the title line beside a title of at least a character or so. The
 * "+N" count is kept over the age: it is the only sign of a collapsed group's size. With a mouse,
 * the age sits in the trailing box under the buttons and always fits.
 */
function titleLineFit({
  width,
  countText,
  canWaitForHover,
  theme,
}: TitleLineFitInput): TitleLineFit {
  if (width === null) {
    return { showCount: true, showAge: true };
  }
  const size = fontSizes(theme);
  const textWidth = (characters: number) => characters * size.sm * AVERAGE_CHARACTER_WIDTH;
  const titleAndSpacer = size.base * 1.5 + 4;
  const countWidth = countText === null ? 0 : 6 + textWidth(countText.length);
  if (canWaitForHover) {
    return { showCount: width >= titleAndSpacer + TRAILING_WIDTH + countWidth, showAge: true };
  }
  const buttonsWidth = touchButtonsWidth(size.sm);
  const showCount = width >= titleAndSpacer + buttonsWidth + countWidth;
  const keptCountWidth = showCount ? countWidth : 0;
  const ageWidth = 8 + textWidth(WIDEST_AGE_CHARACTERS);
  return { showCount, showAge: width >= titleAndSpacer + buttonsWidth + keptCountWidth + ageWidth };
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
      // A tree's leading gutter: the expand chevron (or its space), then the status dot.
      leading: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        height: size.base * 1.4,
      },
      chevronSlot: {
        width: chevronGutterWidth(theme),
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      // The press area is the visible box; React Native Web ignores hitSlop.
      chevronButton: { padding: 4, borderRadius: 6 },
      dotSlot: { width: 16, justifyContent: "center" as const },
      collapsedCount: {
        color: theme.colors.foregroundMuted,
        fontSize: size.sm,
        marginLeft: 6,
        flexShrink: 0,
      },
      body: { flex: 1, gap: 2 },
      titleLine: { flexDirection: "row" as const, alignItems: "center" as const },
      // The title gives way first, entirely if it must, so the age and buttons always fit; the
      // spacer after it pushes the age to the right edge. The details panel shows the full title.
      title: {
        flexShrink: 1,
        minWidth: 0,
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
      age: { color: theme.colors.foregroundMuted, fontSize: size.sm, marginLeft: 8, flexShrink: 0 },
      meta: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        alignItems: "center" as const,
        columnGap: 10,
        rowGap: 2,
      },
      metaItem: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 4,
        flexShrink: 0,
      },
      shrinkable: { flexShrink: 1, minWidth: 0 },
      // An icon beside shrinking text keeps its size; only the text gives way.
      fixedIcon: { flexShrink: 0 },
      metaText: { fontSize: size.sm },
      // Row buttons read as buttons when pointed at: a rounded fill and a brighter icon.
      button: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        padding: 3,
        marginLeft: 2,
        borderRadius: 6,
      },
      buttonHovered: { backgroundColor: fills.selected },
      titleSpacer: { flexGrow: 1, minWidth: 4 },
      trailing: {
        flexShrink: 0,
        minWidth: TRAILING_WIDTH,
        height: size.base * 1.4,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "flex-end" as const,
      },
      trailingInfo: { flexDirection: "row" as const, alignItems: "center" as const },
      trailingLayer: {
        position: "absolute" as const,
        top: 0,
        right: 0,
        bottom: 0,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "flex-end" as const,
      },
      trailingInline: {
        flexShrink: 0,
        flexDirection: "row" as const,
        alignItems: "center" as const,
      },
      iconSize: size.sm,
    };
  }, [theme]);
}

const OPEN_PULL_REQUEST_ACTION = "openPullRequest";
const TOGGLE_GROUP_ACTION = "toggleGroup";
const MOVE_UNDER_ACTION = "moveUnder";
const MENU_ACTION = "showMenu";

interface HoverPart {
  onHoverIn(): void;
  onHoverOut(): void;
}

interface RowHover {
  /** Hovered by the pointer, or a button in the row has keyboard focus. */
  hovered: boolean;
  /** Hovered by the pointer only. */
  pointerHovered: boolean;
  part(name: string): HoverPart;
}

/**
 * React Native Web ends a row's hover when the pointer moves onto a button inside it. Each
 * pressable in the row reports its own hover, and the row counts as hovered while any of them is,
 * whatever order the enter and leave events arrive in.
 */
// Hover parts named with this suffix stand for keyboard focus, not the pointer.
const FOCUS_SUFFIX = "Focus";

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
  return useMemo(
    () => ({
      hovered: hoveredParts.size > 0,
      pointerHovered: [...hoveredParts].some((name) => !name.endsWith(FOCUS_SUFFIX)),
      part,
    }),
    [hoveredParts, part],
  );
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

interface ButtonHover extends HoverPart {
  /** The pointer is on this button itself, not just somewhere in the row. */
  hovered: boolean;
}

/** A row button's hover: it keeps the row hovered, and knows when it is hovered directly. */
function useButtonHover(name: string): ButtonHover {
  const part = useHoverPart(name);
  const [hovered, setHovered] = useState(false);
  return useMemo(
    () => ({
      hovered,
      onHoverIn: () => {
        setHovered(true);
        part.onHoverIn();
      },
      onHoverOut: () => {
        setHovered(false);
        part.onHoverOut();
      },
    }),
    [hovered, part],
  );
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
    canMove ? { name: MENU_ACTION, label: "More actions" } : null,
  ];
  return actions.filter((action) => action !== null);
}

function expanderLabel(expander: Expander): string {
  const action = expander.collapsed ? "Show" : "Hide";
  return `${action} ${expander.count} grouped sessions`;
}

function groupedDescription(expander: Expander | null): string | null {
  if (expander === null) {
    return null;
  }
  const state = expander.collapsed ? "collapsed" : "expanded";
  return `${expander.count} grouped session${expander.count === 1 ? "" : "s"}, ${state}`;
}

function heartbeatsPhrase(heartbeats: number): string {
  return heartbeats === 1 ? "1 heartbeat" : `${heartbeats} heartbeats`;
}

function countsDescription({ waitingOn, heartbeats }: AgentCounts): string | null {
  const parts = [
    { applies: waitingOn > 0, text: `waiting on ${waitingOn}` },
    { applies: heartbeats > 0, text: heartbeatsPhrase(heartbeats) },
  ]
    .filter((part) => part.applies)
    .map((part) => part.text);
  return parts.length > 0 ? parts.join(", ") : null;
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
  chevronGutter,
  actions,
}: WorkspaceRowProps) {
  const styles = useRowStyles(view.theme);
  const workspace = useWorkspace(reference);
  const pullRequest = usePullRequest(reference);
  const agentCounts = useAgentCounts(reference);
  const archiveReasonsNow = useArchiveReasons(reference);
  const openPullRequest = useOpenPullRequest();
  const hover = useRowHover();
  const rowHover = hover.part("row");
  const canWaitForHover = controlsCanWaitForHover();
  // On a title line too narrow for the age and "+N" beside the buttons, they're dropped whole
  // rather than squeezed. The count stays in the accessibility label and the details panel.
  const [titleLineWidth, setTitleLineWidth] = useState<number | null>(null);
  const measureTitleLine = useCallback(
    (event: LayoutChangeEvent) => setTitleLineWidth(event.nativeEvent.layout.width),
    [],
  );
  const rowView = useRef<View>(null);
  // Only a pointer hover shows details; keyboard focus on a button doesn't.
  const settled = useHoverDelay({ hovered: hover.pointerHovered });
  const { showDetails, hideDetails } = actions;
  // Measuring the row on screen reads an outside system, so it happens in an effect. The cleanup
  // hides the details when hover ends or the row goes away (archived, collapsed), and stops a
  // measurement that lands afterwards from showing them again.
  useEffect(() => {
    if (!settled) {
      return undefined;
    }
    const measurement = { cancelled: false };
    rowView.current?.measureInWindow((_x, y, _width, height) => {
      if (!measurement.cancelled) {
        showDetails({ reference, rowCenterY: y + height / 2 });
      }
    });
    return () => {
      measurement.cancelled = true;
      hideDetails(reference);
    };
  }, [settled, reference, showDetails, hideDetails]);
  const startMoving = useCallback(() => actions.startMove(reference), [actions, reference]);
  const showActions = useCallback(() => actions.openActions(reference), [actions, reference]);
  const showContextMenu = useCallback(
    (event: ContextMenuEvent) => {
      event.preventDefault();
      showActions();
    },
    [showActions],
  );
  const open = useCallback(
    () => view.navigation.openWorkspace(reference),
    [view.navigation, reference],
  );
  if (workspace === null) {
    return null;
  }
  const archive = () => actions.requestArchive({ reference, reasons: archiveReasonsNow });
  const title = workspace.title ?? workspace.name;
  const isActive = view.active.workspace?.key === reference.key;
  const hostLabel = hostLabelFor(workspace.hostId);
  const accessibilityLabel = [
    title,
    workspace.indicatorLabel,
    groupedDescription(expander),
    countsDescription(agentCounts),
    pullRequestDescription(pullRequest),
  ]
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
      return;
    }
    if (event.nativeEvent.actionName === MENU_ACTION) {
      showActions();
    }
  };
  const fit = titleLineFit({
    width: titleLineWidth,
    countText: collapsedCountText(expander),
    canWaitForHover,
    theme: view.theme,
  });
  const otherProject = projectOutsideSection({ project: workspace.project, sectionProjectKeys });
  return (
    <RowHoverContext.Provider value={hover.part}>
      <View ref={rowView}>
        <ContextPressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${accessibilityLabel}`}
          accessibilityActions={rowAccessibilityActions({ pullRequest, expander, canMove: true })}
          onAccessibilityAction={runAccessibilityAction}
          onPress={open}
          onLongPress={showActions}
          onContextMenu={showContextMenu}
          onHoverIn={rowHover.onHoverIn}
          onHoverOut={rowHover.onHoverOut}
          style={({ pressed }) => [
            styles.row,
            hover.hovered && styles.hoveredRow,
            (isActive || pressed) && styles.activeRow,
          ]}
        >
          <Leading expander={expander} gutter={chevronGutter} theme={view.theme}>
            <StatusDot indicator={workspace.indicator} theme={view.theme} />
          </Leading>
          <View style={styles.body}>
            <View style={styles.titleLine} onLayout={measureTitleLine}>
              <Text numberOfLines={1} style={styles.title}>
                {title}
              </Text>
              <CollapsedCount shown={fit.showCount} expander={expander} theme={view.theme} />
              <View style={styles.titleSpacer} />
              <TrailingControls
                showAge={fit.showAge}
                hovered={hover.hovered}
                canWaitForHover={canWaitForHover}
                workspace={workspace}
                now={now}
                startMoving={startMoving}
                archive={archive}
                theme={view.theme}
              />
            </View>
            <MetaLine
              workspace={workspace}
              pullRequest={pullRequest}
              hostLabel={hostLabel}
              otherProject={otherProject}
              agentCounts={agentCounts}
              theme={view.theme}
            />
          </View>
        </ContextPressable>
      </View>
    </RowHoverContext.Provider>
  );
}

const HOVER_DELAY_MS = 600;

/** True once the row has been hovered for a moment, as Paseo's own hover card waits. */
function useHoverDelay({ hovered }: HoverDelayInput): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!hovered) {
      setSettled(false);
      return;
    }
    const timer = setTimeout(() => setSettled(true), HOVER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hovered]);
  return settled;
}

/**
 * The right end of the title line, ordered as Paseo's own row: Archive first, then Move under…
 * where Paseo has its menu button. On a hover device the age gives way to both while the row is
 * hovered or a button is keyboard-focused; the buttons stay mounted so the pointer can't lose them
 * on the way, and take no clicks while hidden. Without hover, Move sits beside the age, and Archive
 * appears only if a mouse hovers the row (a touch laptop); otherwise it is in the actions dialog,
 * so a stray tap can't archive.
 */
function TrailingControls({
  showAge,
  hovered,
  canWaitForHover,
  workspace,
  now,
  startMoving,
  archive,
  theme,
}: TrailingControlsProps) {
  const styles = useRowStyles(theme);
  if (!canWaitForHover) {
    return (
      <View style={styles.trailingInline}>
        <ArchiveSlot shown={hovered} archive={archive} theme={theme} />
        <MoveButton open={startMoving} theme={theme} />
        <Age shown={showAge} workspace={workspace} now={now} theme={theme} />
      </View>
    );
  }
  return (
    <View style={styles.trailing}>
      <View style={[styles.trailingInfo, { opacity: hovered ? 0 : 1 }]} pointerEvents="none">
        <Age shown={showAge} workspace={workspace} now={now} theme={theme} />
      </View>
      <View
        style={[styles.trailingLayer, { opacity: hovered ? 1 : 0 }]}
        pointerEvents={hovered ? "auto" : "none"}
      >
        <ArchiveButton archive={archive} theme={theme} />
        <MoveButton open={startMoving} theme={theme} />
      </View>
    </View>
  );
}

/**
 * Archive beside Move on a device without hover, shown while a mouse hovers the row or a button in
 * it has keyboard focus, so a focused Archive is never invisible. Its space is always kept, so
 * showing it never shifts Move or the age under a pointer about to click.
 */
function ArchiveSlot({ shown, archive, theme }: ArchiveSlotProps) {
  // Native touch can never hover or tab here, so it keeps no space for a button it can't show.
  if (Platform.OS !== "web") {
    return null;
  }
  return (
    <View style={{ opacity: shown ? 1 : 0 }} pointerEvents={shown ? "auto" : "none"}>
      <ArchiveButton archive={archive} theme={theme} />
    </View>
  );
}

function ArchiveButton({ archive, theme }: ArchiveButtonProps) {
  const styles = useRowStyles(theme);
  const hover = useButtonHover("archive");
  const focus = useHoverPart("archiveFocus");
  const press = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      archive();
    },
    [archive],
  );
  const showOnKeyboardFocus = useCallback(
    (event: unknown) => {
      if (isKeyboardFocus(event)) {
        focus.onHoverIn();
      }
    },
    [focus],
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Archive workspace"
      hitSlop={6}
      onPressIn={stopRowPress}
      onPress={press}
      onHoverIn={hover.onHoverIn}
      onHoverOut={hover.onHoverOut}
      onFocus={showOnKeyboardFocus}
      onBlur={focus.onHoverOut}
      style={({ pressed }) => [styles.button, (hover.hovered || pressed) && styles.buttonHovered]}
    >
      {({ pressed }) => (
        <Icon
          name="Archive"
          size={styles.iconSize + 2}
          color={buttonIconColor({ lit: hover.hovered || pressed, theme })}
        />
      )}
    </Pressable>
  );
}

function Age({ shown, workspace, now, theme }: AgeProps) {
  const styles = useRowStyles(theme);
  const activityAt = lastActivityAt(workspace);
  if (!shown || activityAt === null) {
    return null;
  }
  return (
    <Text numberOfLines={1} style={styles.age}>
      {formatAge(now - activityAt)}
    </Text>
  );
}

/** The row's leading gutter: the expand chevron for a row with grouped sessions, then the dot. */
function Leading({ expander, gutter, theme, children }: LeadingProps) {
  const styles = useRowStyles(theme);
  return (
    <View style={styles.leading}>
      <ChevronGutter shown={gutter} expander={expander} theme={theme} />
      <View style={styles.dotSlot}>{children}</View>
    </View>
  );
}

/** The chevron's column, kept only in sections that have groups so other rows line up as Paseo's do. */
function ChevronGutter({ shown, expander, theme }: ChevronGutterProps) {
  const styles = useRowStyles(theme);
  if (!shown) {
    return null;
  }
  return (
    <View style={styles.chevronSlot}>
      <ChevronSlot expander={expander} theme={theme} />
    </View>
  );
}

function ChevronSlot({ expander, theme }: ExpanderSlotProps) {
  if (expander === null) {
    return null;
  }
  return <ExpanderButton expander={expander} theme={theme} />;
}

/** How many sessions a collapsed group hides; an expanded group shows them instead. */
function CollapsedCount({ shown, expander, theme }: CollapsedCountProps) {
  const styles = useRowStyles(theme);
  const text = collapsedCountText(expander);
  if (!shown || text === null) {
    return null;
  }
  return (
    <Text numberOfLines={1} style={styles.collapsedCount}>
      {text}
    </Text>
  );
}

function collapsedCountText(expander: Expander | null): string | null {
  if (expander === null || !expander.collapsed) {
    return null;
  }
  return `+${expander.count}`;
}

/**
 * The counts Paseo's own row shows beside its title: what the workspace's agents are waiting on
 * (subagents and background work), in the running colour, and their heartbeats, muted.
 */
function CountBadges({ counts, theme }: CountBadgesProps) {
  return (
    <>
      <CountBadge
        icon="CircleDashed"
        count={counts.waitingOn}
        color={runningColor(theme)}
        label={`Waiting on ${counts.waitingOn}`}
        theme={theme}
      />
      <CountBadge
        icon="HeartPulse"
        count={counts.heartbeats}
        color={theme.colors.foregroundMuted}
        label={heartbeatsPhrase(counts.heartbeats)}
        theme={theme}
      />
    </>
  );
}

function CountBadge({ icon, count, color, label, theme }: CountBadgeProps) {
  const styles = useRowStyles(theme);
  if (count <= 0) {
    return null;
  }
  return (
    <View style={styles.metaItem} accessibilityLabel={label}>
      <Icon name={icon} size={styles.iconSize} color={color} />
      <Text style={[styles.metaText, { color }]}>{count}</Text>
    </View>
  );
}

/**
 * A creator the sidebar doesn't show, heading the live workspaces it created: archived, or live
 * but hidden as a background workspace or one being archived.
 */
export function AbsentRow({
  title,
  chevronGutter,
  archived,
  otherProject,
  view,
  expander,
}: AbsentRowProps) {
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
      accessibilityLabel={[label, state, groupedDescription(expander)]
        .filter((part): part is string => part !== null)
        .join(", ")}
      accessibilityActions={rowAccessibilityActions({
        pullRequest: null,
        expander,
        canMove: false,
      })}
      onAccessibilityAction={runAccessibilityAction}
    >
      <Leading expander={expander} gutter={chevronGutter} theme={view.theme}>
        {null}
      </Leading>
      <View style={styles.body}>
        <View style={styles.titleLine}>
          <Text numberOfLines={1} style={styles.archivedTitle}>
            {label}
          </Text>
          <CollapsedCount shown expander={expander} theme={view.theme} />
        </View>
        <ProjectTag name={otherProject} theme={view.theme} />
      </View>
    </View>
  );
}

function MoveButton({ open, theme }: MoveButtonProps) {
  const styles = useRowStyles(theme);
  const hover = useButtonHover("move");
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
      style={({ pressed }) => [styles.button, (hover.hovered || pressed) && styles.buttonHovered]}
    >
      {({ pressed }) => (
        <Icon
          name="FolderInput"
          size={styles.iconSize + 2}
          color={buttonIconColor({ lit: hover.hovered || pressed, theme })}
        />
      )}
    </Pressable>
  );
}

function buttonIconColor({ lit, theme }: ButtonIconColorInput): string {
  return lit ? theme.colors.foreground : theme.colors.foregroundMuted;
}

function ExpanderButton({ expander, theme }: ExpanderButtonProps) {
  const styles = useRowStyles(theme);
  const hover = useButtonHover("expander");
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
      hitSlop={10}
      onPressIn={stopRowPress}
      onPress={toggle}
      onHoverIn={hover.onHoverIn}
      onHoverOut={hover.onHoverOut}
      style={({ pressed }) => [
        styles.chevronButton,
        (hover.hovered || pressed) && styles.buttonHovered,
      ]}
    >
      {({ pressed }) => (
        <Icon
          name={chevron}
          size={styles.iconSize}
          color={buttonIconColor({ lit: hover.hovered || pressed, theme })}
        />
      )}
    </Pressable>
  );
}

/**
 * The line under the title. It wraps rather than clips, so a count is never cut to a wrong
 * number. The waiting and heartbeat counts live here, not on the title line as in Paseo's own
 * row, because the tree's chevron and indent leave the title line too little room for them.
 */
function MetaLine({
  workspace,
  pullRequest,
  hostLabel,
  otherProject,
  agentCounts,
  theme,
}: MetaLineProps) {
  const styles = useRowStyles(theme);
  const hasCounts = agentCounts.waitingOn > 0 || agentCounts.heartbeats > 0;
  if (hostLabel === null && pullRequest === null && otherProject === null && !hasCounts) {
    return null;
  }
  return (
    <View style={styles.meta}>
      <HostItem label={hostLabel} directory={workspace.directory} theme={theme} />
      <PullRequestSlot pullRequest={pullRequest} theme={theme} />
      <CountBadges counts={agentCounts} theme={theme} />
      <ProjectItem project={otherProject} theme={theme} />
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
      <View style={styles.fixedIcon}>
        <Icon name="Folder" size={styles.iconSize} color={theme.colors.foregroundMuted} />
      </View>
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
    return <SpinningIcon name="LoaderCircle" size={size} color={runningColor(theme)} />;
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
      style={[styles.metaItem, styles.shrinkable]}
    >
      <View style={styles.fixedIcon}>
        <PullRequestGlyph pullRequest={pullRequest} theme={theme} />
      </View>
      <Text
        numberOfLines={1}
        style={[
          styles.metaText,
          styles.shrinkable,
          { color: theme.colors[pullRequestColor(pullRequest)] },
        ]}
      >
        {pullRequestText(pullRequest)}
      </Text>
    </Pressable>
  );
}
