import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import {
  openExternalUrl,
  useWorkspace,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useMemo, type ReactNode } from "react";
import {
  Pressable,
  Text,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
} from "react-native";
import { GLYPH_SIZE, SpinningIcon, StatusGlyph } from "./status-glyph";
import { stackNote, stackOrder } from "./stacks";
import {
  usePullRequest,
  type ChecksState,
  type PullRequestState,
  type PullRequestSummary,
} from "./workspace-runtime";

export type HostLabelFor = (hostId: string) => string | null;

interface GlyphPresentation {
  icon: string;
  color: keyof PluginTheme["colors"];
}

const pullRequestPresentation: Record<PullRequestState, GlyphPresentation> = {
  open: { icon: "GitPullRequest", color: "statusSuccess" },
  draft: { icon: "GitPullRequestDraft", color: "foregroundMuted" },
  merged: { icon: "GitMerge", color: "accent" },
  closed: { icon: "GitPullRequestClosed", color: "statusDanger" },
};

const checksPresentation: Record<ChecksState, GlyphPresentation> = {
  passed: { icon: "CircleCheck", color: "statusSuccess" },
  failed: { icon: "CircleX", color: "statusDanger" },
  running: { icon: "LoaderCircle", color: "statusWarning" },
};

interface WorkspaceRowProps {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  hostLabelFor: HostLabelFor;
}

interface MetaLineProps {
  workspace: PluginWorkspaceSnapshot;
  pullRequest: PullRequestSummary | null;
  hostLabel: string | null;
  theme: PluginTheme;
}

interface PullRequestItemProps {
  pullRequest: PullRequestSummary;
  theme: PluginTheme;
}

interface ChecksItemProps {
  checks: ChecksState;
  theme: PluginTheme;
}

interface ChecksGlyphProps {
  checks: ChecksState;
  icon: string;
  color: string;
}

interface HostItemProps {
  label: string;
  theme: PluginTheme;
}

interface NoteItemProps {
  note: string;
  theme: PluginTheme;
}

interface MetaTextProps {
  children: ReactNode;
  theme: PluginTheme;
}

function useRowStyles(theme: PluginTheme) {
  return useMemo(
    () => ({
      row: {
        minHeight: 28,
        paddingHorizontal: 12,
        paddingVertical: 4,
        flexDirection: "row" as const,
        alignItems: "center" as const,
      },
      activeRow: { backgroundColor: theme.colors.surface2 },
      rowText: { flex: 1, marginLeft: 8 },
      title: { color: theme.colors.foreground, fontSize: 12, lineHeight: 16 },
      position: { color: theme.colors.foregroundMuted },
      meta: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        flexWrap: "nowrap" as const,
        overflow: "hidden" as const,
      },
      metaItem: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        marginRight: 8,
        flexShrink: 0,
      },
      note: { flexShrink: 1 },
    }),
    [theme],
  );
}

export function WorkspaceRow({ reference, view, hostLabelFor }: WorkspaceRowProps) {
  const styles = useRowStyles(view.theme);
  const workspace = useWorkspace(reference);
  const pullRequest = usePullRequest(reference);
  const openPullRequest = useOpenPullRequest();
  const open = useCallback(
    () => view.navigation.openWorkspace(reference),
    [view.navigation, reference],
  );
  if (workspace === null) {
    return null;
  }
  const title = workspace.title ?? workspace.name;
  const position = stackOrder(workspace);
  const isActive = view.active.workspace?.key === reference.key;
  const accessibilityLabel = [title, workspace.indicatorLabel, pullRequestDescription(pullRequest)]
    .filter((part): part is string => part !== null)
    .join(", ");
  // The row groups its children for screen readers, so the nested link is also offered as an action.
  const accessibilityActions = pullRequestAccessibilityActions(pullRequest);
  const runAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === OPEN_PULL_REQUEST_ACTION && pullRequest !== null) {
      openPullRequest(pullRequest.url);
    }
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${accessibilityLabel}`}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={runAccessibilityAction}
      onPress={open}
      style={[styles.row, isActive ? styles.activeRow : null]}
    >
      <StatusGlyph indicator={workspace.indicator} theme={view.theme} />
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={styles.title}>
          {position === null ? null : <Text style={styles.position}>{position}. </Text>}
          {title}
        </Text>
        <MetaLine
          workspace={workspace}
          pullRequest={pullRequest}
          hostLabel={hostLabelFor(workspace.hostId)}
          theme={view.theme}
        />
      </View>
    </Pressable>
  );
}

function MetaLine({ workspace, pullRequest, hostLabel, theme }: MetaLineProps) {
  const styles = useRowStyles(theme);
  const note = stackNote(workspace);
  if (hostLabel === null && pullRequest === null && note === null) {
    return null;
  }
  return (
    <View style={styles.meta}>
      {hostLabel === null ? null : <HostItem label={hostLabel} theme={theme} />}
      {pullRequest === null ? null : <PullRequestItem pullRequest={pullRequest} theme={theme} />}
      {pullRequest?.checks ? <ChecksItem checks={pullRequest.checks} theme={theme} /> : null}
      {note === null ? null : <NoteItem note={note} theme={theme} />}
    </View>
  );
}

function HostItem({ label, theme }: HostItemProps) {
  const styles = useRowStyles(theme);
  return (
    <View style={styles.metaItem} accessibilityLabel={`On ${label}`}>
      <Icon name="Server" size={GLYPH_SIZE - 2} color={theme.colors.foregroundMuted} />
      <MetaText theme={theme}> {label}</MetaText>
    </View>
  );
}

const OPEN_PULL_REQUEST_ACTION = "openPullRequest";

function pullRequestAccessibilityActions(pullRequest: PullRequestSummary | null) {
  if (pullRequest === null) {
    return [];
  }
  return [{ name: OPEN_PULL_REQUEST_ACTION, label: `Open pull request ${pullRequest.number}` }];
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

function stopRowPress(event: GestureResponderEvent) {
  event.stopPropagation();
}

function PullRequestItem({ pullRequest, theme }: PullRequestItemProps) {
  const styles = useRowStyles(theme);
  const presentation = pullRequestPresentation[pullRequest.state];
  const open = useOpenPullRequest();
  const openPullRequest = useCallback(
    (event: GestureResponderEvent) => {
      event.stopPropagation();
      open(pullRequest.url);
    },
    [open, pullRequest.url],
  );
  const stateWord = pullRequest.state === "open" ? "" : ` ${pullRequest.state}`;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open pull request ${pullRequest.number}`}
      hitSlop={4}
      onPressIn={stopRowPress}
      onPress={openPullRequest}
      style={styles.metaItem}
    >
      <Icon
        name={presentation.icon}
        size={GLYPH_SIZE - 2}
        color={theme.colors[presentation.color]}
      />
      <MetaText theme={theme}>
        {" "}
        {pullRequest.number}
        {stateWord}
      </MetaText>
    </Pressable>
  );
}

function ChecksItem({ checks, theme }: ChecksItemProps) {
  const styles = useRowStyles(theme);
  const presentation = checksPresentation[checks];
  const color = theme.colors[presentation.color];
  return (
    <View style={styles.metaItem} accessibilityLabel={`Checks ${checks}`}>
      <ChecksGlyph checks={checks} icon={presentation.icon} color={color} />
    </View>
  );
}

function ChecksGlyph({ checks, icon, color }: ChecksGlyphProps) {
  if (checks === "running") {
    return <SpinningIcon name={icon} color={color} />;
  }
  return <Icon name={icon} size={GLYPH_SIZE - 2} color={color} />;
}

function NoteItem({ note, theme }: NoteItemProps) {
  const styles = useRowStyles(theme);
  return (
    <View style={styles.note}>
      <MetaText theme={theme}>{note}</MetaText>
    </View>
  );
}

function MetaText({ children, theme }: MetaTextProps) {
  const style = useMemo(() => ({ color: theme.colors.foregroundMuted, fontSize: 11 }), [theme]);
  return (
    <Text numberOfLines={1} style={style}>
      {children}
    </Text>
  );
}
