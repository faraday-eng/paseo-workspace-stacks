import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { useAgents, useWorkspace, type WorkspaceRef } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { fontSizes, rowFills } from "./glyphs";
import { useGitState, usePullRequest, type GitState, type PullRequestSummary } from "./host-feed";
import type { HostLabelFor } from "./workspace-row";

/** Which edge of the sidebar the details panel docks to: away from the hovered row. */
export type DetailsEdge = "top" | "bottom";

/** The details panel's target, or null when no row is hovered. */
export interface DetailsTarget {
  reference: WorkspaceRef;
  edge: DetailsEdge;
  /** The sidebar's height less a margin, so the panel never runs past it. */
  maxHeight: number;
}

/** One opening of a dialog for a workspace; the id tells a stale result from a current one. */
export interface DialogSession {
  reference: WorkspaceRef;
  id: number;
}

/** How many sessions each workspace's group holds, by reference key; read live by the dialogs. */
export type GroupedCounts = ReadonlyMap<string, number>;

/** An archive the user asked for, with what it would cost; empty reasons archive at once. */
export interface ArchiveRequest {
  reference: WorkspaceRef;
  reasons: readonly string[];
}

/** An archive waiting for the user's confirmation; its reasons are read live while it shows. */
export type ArchiveConfirmation = DialogSession;

interface DetailsPanelProps {
  target: DetailsTarget | null;
  groupedCounts: GroupedCounts;
  hostLabelFor: HostLabelFor;
  theme: PluginTheme;
}

interface DetailsContentProps {
  reference: WorkspaceRef;
  groupedCount: number | null;
  hostLabelFor: HostLabelFor;
  theme: PluginTheme;
}

interface DetailLineProps {
  icon: string;
  text: string | null;
  /** Lines before the text is cut off at the end. */
  lines: number;
  theme: PluginTheme;
}

interface ActionsModalProps {
  session: DialogSession | null;
  groupedCounts: GroupedCounts;
  onOpenChange(open: boolean): void;
  startMove(reference: WorkspaceRef): void;
  startRename(reference: WorkspaceRef): void;
  requestArchive(request: ArchiveRequest): void;
  theme: PluginTheme;
}

interface ActionsProps {
  reference: WorkspaceRef;
  groupedCount: number | null;
  close(): void;
  startMove(reference: WorkspaceRef): void;
  startRename(reference: WorkspaceRef): void;
  requestArchive(request: ArchiveRequest): void;
  theme: PluginTheme;
}

interface OpenActionsProps extends Omit<ActionsProps, "reference" | "groupedCount"> {
  session: DialogSession | null;
  groupedCounts: GroupedCounts;
}

interface ActionItemProps {
  icon: string;
  label: string;
  destructive: boolean;
  onPress(): void;
  theme: PluginTheme;
}

interface ListButtonProps extends ActionItemProps {
  role: "menuitem" | "button";
}

interface CopyInput {
  value: string;
  what: string;
}

interface CopyBranchItemProps {
  branch: string | null;
  copy(input: CopyInput): void;
  theme: PluginTheme;
}

interface ArchiveConfirmModalProps {
  confirmation: ArchiveConfirmation | null;
  onOpenChange(open: boolean): void;
  confirm(confirmation: ArchiveConfirmation): void;
  theme: PluginTheme;
}

interface OpenArchiveConfirmProps {
  confirmation: ArchiveConfirmation | null;
  cancel(): void;
  confirm(confirmation: ArchiveConfirmation): void;
  theme: PluginTheme;
}

interface ArchiveConfirmProps {
  confirmation: ArchiveConfirmation;
  cancel(): void;
  confirm(confirmation: ArchiveConfirmation): void;
  theme: PluginTheme;
}

interface ArchiveReasonsInput {
  runningAgents: number;
  isWorktree: boolean;
  gitState: GitState | null;
}

function useOverlayStyles(theme: PluginTheme) {
  return useMemo(() => {
    const size = fontSizes(theme);
    return {
      // Flush with the sidebar edge, so the rows it covers don't show around it.
      panel: {
        position: "absolute" as const,
        left: 0,
        right: 0,
        zIndex: 10,
        paddingVertical: 10,
        paddingHorizontal: 16,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        overflow: "hidden" as const,
      },
      content: { gap: 6 },
      top: { top: 0, borderBottomWidth: 1 },
      bottom: { bottom: 0, borderTopWidth: 1 },
      title: { color: theme.colors.foreground, fontSize: size.base, fontWeight: "600" as const },
      line: { flexDirection: "row" as const, alignItems: "flex-start" as const, gap: 6 },
      lineIcon: { paddingTop: 2 },
      lineText: { flexShrink: 1, color: theme.colors.foregroundMuted, fontSize: size.sm },
      list: { gap: 2 },
      item: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 10,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 8,
      },
      itemHovered: { backgroundColor: rowFills(theme).hover },
      itemText: { color: theme.colors.foreground, fontSize: size.base },
      destructiveText: { color: theme.colors.statusDanger, fontSize: size.base },
      reason: { color: theme.colors.foreground, fontSize: size.base },
      buttons: { flexDirection: "row" as const, justifyContent: "flex-end" as const, gap: 8 },
      iconSize: size.sm,
    };
  }, [theme]);
}

function pullRequestLine(pullRequest: PullRequestSummary | null): string | null {
  if (pullRequest === null) {
    return null;
  }
  const checks = pullRequest.checks === null ? "" : ` · checks ${pullRequest.checks}`;
  return `#${pullRequest.number} ${pullRequest.state}${checks}`;
}

// React Native Web ignores ellipsizeMode and cuts long text at the end, which loses the most
// telling part of a path, branch or ID; text longer than its lines can hold is shortened in the
// middle here instead. The fit is estimated from the panel's width and the font size.
const AVERAGE_CHARACTER_WIDTH = 0.6;
const ICON_AND_GAP = 24;

interface ShortenInput {
  text: string | null;
  lines: number;
  width: number;
  fontSize: number;
}

function shortenMiddle({ text, lines, width, fontSize }: ShortenInput): string | null {
  if (text === null || width <= 0) {
    return text;
  }
  const perLine = Math.floor((width - ICON_AND_GAP) / (fontSize * AVERAGE_CHARACTER_WIDTH));
  const capacity = Math.max(8, perLine * lines - 1);
  if (text.length <= capacity) {
    return text;
  }
  const head = Math.ceil((capacity - 1) / 2);
  const tail = capacity - 1 - head;
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

function diffLine(diffStat: PluginWorkspaceSnapshot["diffStat"]): string | null {
  if (diffStat === null || (diffStat.additions === 0 && diffStat.deletions === 0)) {
    return null;
  }
  return `+${diffStat.additions} −${diffStat.deletions}`;
}

/**
 * The details Paseo's own row hover card shows, docked to the sidebar edge away from the hovered
 * row. A plugin view can't draw beside the sidebar as Paseo's card does, and a card under the row
 * would be covered by the rows after it. It never takes the pointer, so hover stays on the row.
 */
export function DetailsPanel({ target, groupedCounts, hostLabelFor, theme }: DetailsPanelProps) {
  const styles = useOverlayStyles(theme);
  if (target === null) {
    return null;
  }
  return (
    <View
      style={[
        styles.panel,
        target.edge === "top" ? styles.top : styles.bottom,
        { maxHeight: target.maxHeight },
      ]}
      pointerEvents="none"
    >
      <DetailsContent
        reference={target.reference}
        groupedCount={groupedCounts.get(target.reference.key) ?? null}
        hostLabelFor={hostLabelFor}
        theme={theme}
      />
    </View>
  );
}

function DetailsContent({ reference, groupedCount, hostLabelFor, theme }: DetailsContentProps) {
  const styles = useOverlayStyles(theme);
  const workspace = useWorkspace(reference);
  const pullRequest = usePullRequest(reference);
  const [width, setWidth] = useState(0);
  const measure = useCallback(
    (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width),
    [],
  );
  if (workspace === null) {
    return null;
  }
  const fontSize = fontSizes(theme).sm;
  const fit = ({ text, lines }: Pick<ShortenInput, "text" | "lines">) =>
    shortenMiddle({ text, lines, width, fontSize });
  return (
    <View onLayout={measure} style={styles.content}>
      {/* Up to three lines: on a narrow sidebar this is where a squeezed title can be read. */}
      <Text numberOfLines={3} style={styles.title}>
        {workspace.title ?? workspace.name}
      </Text>
      {/* Most wanted first, each fitted to its lines: a short sidebar clips from the bottom. */}
      <DetailLine
        icon="Hash"
        text={fit({ text: workspace.id, lines: 1 })}
        lines={1}
        theme={theme}
      />
      <DetailLine icon="Layers" text={groupedLine(groupedCount)} lines={1} theme={theme} />
      <DetailLine
        icon="GitBranch"
        text={fit({ text: workspace.branch, lines: 2 })}
        lines={2}
        theme={theme}
      />
      <DetailLine
        icon="GitPullRequest"
        text={pullRequestLine(pullRequest)}
        lines={1}
        theme={theme}
      />
      <DetailLine icon="Server" text={hostLabelFor(workspace.hostId)} lines={1} theme={theme} />
      <DetailLine
        icon="Folder"
        text={fit({ text: workspace.directory, lines: 2 })}
        lines={2}
        theme={theme}
      />
      <DetailLine icon="FileDiff" text={diffLine(workspace.diffStat)} lines={1} theme={theme} />
    </View>
  );
}

function groupedLine(groupedCount: number | null): string | null {
  if (groupedCount === null) {
    return null;
  }
  return groupedCount === 1 ? "1 grouped session" : `${groupedCount} grouped sessions`;
}

function DetailLine({ icon, text, lines, theme }: DetailLineProps) {
  const styles = useOverlayStyles(theme);
  if (text === null) {
    return null;
  }
  return (
    <View style={styles.line}>
      <View style={styles.lineIcon}>
        <Icon name={icon} size={styles.iconSize} color={theme.colors.foregroundMuted} />
      </View>
      <Text numberOfLines={lines} style={styles.lineText}>
        {text}
      </Text>
    </View>
  );
}

/**
 * What archiving this workspace would cost, as Paseo's own archive button checks before asking:
 * agents still working, and for a worktree, uncommitted changes or unpushed commits. When Git
 * hasn't reported yet, it asks rather than assume the worktree is clean.
 */
export function archiveReasons({
  runningAgents,
  isWorktree,
  gitState,
}: ArchiveReasonsInput): string[] {
  const checks = [
    {
      applies: runningAgents > 0,
      reason: `${agentCount(runningAgents)} still working here. Archiving stops ${runningAgents === 1 ? "it" : "them"}.`,
    },
    {
      applies:
        isWorktree &&
        (gitState === null ||
          gitState.uncommittedChanges === null ||
          gitState.unpushedCommits.kind === "unknown"),
      reason:
        "Paseo hasn't reported yet whether this worktree has uncommitted changes or unpushed commits.",
    },
    {
      applies: isWorktree && gitState?.uncommittedChanges === true,
      reason:
        "The worktree has uncommitted changes. Its folder stays on disk, but the workspace leaves the sidebar.",
    },
    {
      applies: isWorktree && gitState?.detachedHead === true,
      reason:
        "The worktree is on a detached HEAD. Commits made there belong to no branch and would be lost with its folder.",
    },
    {
      applies: isWorktree && countedUnpushed(gitState) > 0,
      reason: `${commitCount(countedUnpushed(gitState))} not pushed. The branch stays, but the workspace leaves the sidebar.`,
    },
    {
      applies: isWorktree && remoteGoneAhead(gitState) > 0,
      reason: `The branch has no upstream and ${commitCount(remoteGoneAhead(gitState))} not on the base branch. They may already be merged as a squash, or be new since; the branch stays either way.`,
    },
  ];
  return checks.filter((check) => check.applies).map((check) => check.reason);
}

function countedUnpushed(gitState: GitState | null): number {
  if (gitState?.unpushedCommits.kind !== "counted") {
    return 0;
  }
  return gitState.unpushedCommits.count;
}

function remoteGoneAhead(gitState: GitState | null): number {
  if (gitState?.unpushedCommits.kind !== "remoteGone") {
    return 0;
  }
  return gitState.unpushedCommits.aheadOfBase;
}

function agentCount(count: number): string {
  return count === 1 ? "An agent is" : `${count} agents are`;
}

function commitCount(count: number): string {
  return count === 1 ? "1 commit is" : `${count} commits are`;
}

/** The current reasons to confirm archiving this workspace, read from its agents and Git state. */
export function useArchiveReasons(reference: WorkspaceRef): string[] {
  const runningAgents = useAgents({
    // A turn in progress, or an idle agent whose background shells or monitors still run: both
    // are stopped by archiving.
    where: (agent) =>
      agent.workspace.key === reference.key &&
      (agent.status === "running" || agent.backgroundWork.count > 0),
  }).length;
  const isWorktree = useWorkspace(reference, (workspace) => workspace.kind === "worktree") ?? true;
  const gitState = useGitState(reference);
  return useMemo(
    () => archiveReasons({ runningAgents, isWorktree, gitState }),
    [runningAgents, isWorktree, gitState],
  );
}

/** The row's actions, opened by right-click or long-press: those of Paseo's own row menu that plugins can do. */
export function ActionsModal({
  session,
  groupedCounts,
  onOpenChange,
  startMove,
  startRename,
  requestArchive,
  theme,
}: ActionsModalProps) {
  return (
    <Modal title="Workspace actions" open={session !== null} onOpenChange={onOpenChange}>
      <Modal.Content>
        <OpenActions
          session={session}
          groupedCounts={groupedCounts}
          close={() => onOpenChange(false)}
          startMove={startMove}
          startRename={startRename}
          requestArchive={requestArchive}
          theme={theme}
        />
      </Modal.Content>
    </Modal>
  );
}

function OpenActions({ session, groupedCounts, ...rest }: OpenActionsProps) {
  if (session === null) {
    return null;
  }
  return (
    <Actions
      key={session.id}
      reference={session.reference}
      groupedCount={groupedCounts.get(session.reference.key) ?? null}
      {...rest}
    />
  );
}

function Actions({
  reference,
  groupedCount,
  close,
  startMove,
  startRename,
  requestArchive,
  theme,
}: ActionsProps) {
  const styles = useOverlayStyles(theme);
  const toast = useToast();
  const workspace = useWorkspace(reference);
  const reasons = useArchiveReasons(reference);
  const copy = useCallback(
    ({ value, what }: CopyInput) => {
      copyText(value)
        .then(() => toast.show(`Copied ${what}`))
        .catch(() => toast.error(`Couldn't copy the ${what}`));
      close();
    },
    [close, toast],
  );
  // The workspace was archived or removed while its actions were open.
  useEffect(() => {
    if (workspace === null) {
      close();
    }
  }, [workspace, close]);
  if (workspace === null) {
    return null;
  }
  return (
    <View style={styles.list} accessibilityRole="menu">
      <Text numberOfLines={2} style={styles.title}>
        {workspace.title ?? workspace.name}
      </Text>
      <DetailLine icon="Layers" text={groupedLine(groupedCount)} lines={1} theme={theme} />
      <CopyBranchItem branch={workspace.branch} copy={copy} theme={theme} />
      <ActionItem
        icon="Copy"
        label="Copy path"
        destructive={false}
        onPress={() => copy({ value: workspace.directory, what: "path" })}
        theme={theme}
      />
      <ActionItem
        icon="Copy"
        label="Copy workspace ID"
        destructive={false}
        onPress={() => copy({ value: workspace.id, what: "workspace ID" })}
        theme={theme}
      />
      <ActionItem
        icon="Pencil"
        label="Rename…"
        destructive={false}
        onPress={() => {
          close();
          startRename(reference);
        }}
        theme={theme}
      />
      <ActionItem
        icon="FolderInput"
        label="Move under…"
        destructive={false}
        onPress={() => {
          close();
          startMove(reference);
        }}
        theme={theme}
      />
      <ActionItem
        icon="Archive"
        label="Archive"
        destructive={true}
        onPress={() => {
          close();
          requestArchive({ reference, reasons });
        }}
        theme={theme}
      />
    </View>
  );
}

function CopyBranchItem({ branch, copy, theme }: CopyBranchItemProps) {
  if (branch === null) {
    return null;
  }
  return (
    <ActionItem
      icon="Copy"
      label="Copy branch name"
      destructive={false}
      onPress={() => copy({ value: branch, what: "branch name" })}
      theme={theme}
    />
  );
}

function ActionItem(props: ActionItemProps) {
  return <ListButton {...props} role="menuitem" />;
}

function ConfirmButton(props: ActionItemProps) {
  return <ListButton {...props} role="button" />;
}

function ListButton({ icon, label, destructive, onPress, role, theme }: ListButtonProps) {
  const styles = useOverlayStyles(theme);
  const [isHovered, setIsHovered] = useState(false);
  const color = destructive ? theme.colors.statusDanger : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={() => setIsHovered(true)}
      onHoverOut={() => setIsHovered(false)}
      style={[styles.item, isHovered ? styles.itemHovered : null]}
    >
      <Icon name={icon} size={styles.iconSize + 2} color={color} />
      <Text style={destructive ? styles.destructiveText : styles.itemText}>{label}</Text>
    </Pressable>
  );
}

/**
 * Asks before an archive that would stop an agent or leave work behind. The reasons are read live,
 * so what the user confirms is what is true when they confirm.
 */
export function ArchiveConfirmModal({
  confirmation,
  onOpenChange,
  confirm,
  theme,
}: ArchiveConfirmModalProps) {
  return (
    <Modal title="Archive workspace?" open={confirmation !== null} onOpenChange={onOpenChange}>
      <Modal.Content>
        <OpenArchiveConfirm
          confirmation={confirmation}
          cancel={() => onOpenChange(false)}
          confirm={confirm}
          theme={theme}
        />
      </Modal.Content>
    </Modal>
  );
}

function OpenArchiveConfirm({ confirmation, cancel, confirm, theme }: OpenArchiveConfirmProps) {
  if (confirmation === null) {
    return null;
  }
  return (
    <ArchiveConfirm
      key={confirmation.id}
      confirmation={confirmation}
      cancel={cancel}
      confirm={confirm}
      theme={theme}
    />
  );
}

function ArchiveConfirm({ confirmation, cancel, confirm, theme }: ArchiveConfirmProps) {
  const styles = useOverlayStyles(theme);
  const reasons = useArchiveReasons(confirmation.reference);
  const exists = useWorkspace(confirmation.reference, () => true) ?? false;
  // Archived elsewhere (Paseo's own sidebar, an agent) while this was open.
  useEffect(() => {
    if (!exists) {
      cancel();
    }
  }, [exists, cancel]);
  // Reasons are live; the agent may finish while the dialog is open.
  const shownReasons =
    reasons.length > 0 ? reasons : ["No running agents or unsaved Git work found now."];
  return (
    <>
      {shownReasons.map((reason) => (
        <Text key={reason} style={styles.reason}>
          {reason}
        </Text>
      ))}
      <View style={styles.buttons}>
        <ConfirmButton icon="X" label="Cancel" destructive={false} onPress={cancel} theme={theme} />
        <ConfirmButton
          icon="Archive"
          label="Archive anyway"
          destructive={true}
          onPress={() => confirm(confirmation)}
          theme={theme}
        />
      </View>
    </>
  );
}
