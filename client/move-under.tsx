import type { PluginTheme } from "@getpaseo/plugin";
import {
  usePaseo,
  useProject,
  useWorkspace,
  useWorkspaces,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { GROUP_UNDER_KEY, groupUnderOf } from "../shared/group-under";
import { byMostRecentActivity, isShownInSidebar } from "./activity";
import { fontSizes, rowFills } from "./glyphs";

const NOT_PULLED_IN = "none";

/** One opening of the picker for a workspace. */
export interface MoveSession {
  reference: WorkspaceRef;
  id: number;
}

interface MoveUnderModalProps {
  /** The picker's current opening, or null when it is closed. */
  moving: MoveSession | null;
  onOpenChange(open: boolean): void;
  /** Called after a move lands; closes the picker only if it is still that opening. */
  onMoved(sessionId: number): void;
  theme: PluginTheme;
}

interface OpenChoicesProps {
  moving: MoveSession | null;
  onMoved(sessionId: number): void;
  theme: PluginTheme;
}

interface ChoicesProps {
  reference: WorkspaceRef;
  onMoved(): void;
  theme: PluginTheme;
}

interface ChoiceProps {
  label: string;
  detail: string | null;
  selected: boolean;
  disabled: boolean;
  onPress(): void;
  theme: PluginTheme;
}

interface CandidateProps {
  candidate: WorkspaceRef;
  selected: boolean;
  disabled: boolean;
  choose(groupId: string): void;
  theme: PluginTheme;
}

interface LoopCheckInput {
  startId: string;
  movingId: string;
  pulledUnderById: ReadonlyMap<string, string>;
  visited: ReadonlySet<string>;
}

function useChoiceStyles(theme: PluginTheme) {
  return useMemo(() => {
    const size = fontSizes(theme);
    return {
      list: { gap: 2 },
      choice: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8 },
      selected: { backgroundColor: rowFills(theme).selected },
      label: { color: theme.colors.foreground, fontSize: size.base },
      detail: { color: theme.colors.foregroundMuted, fontSize: size.sm },
    };
  }, [theme]);
}

/**
 * Whether following pull-ins from `startId` leads back to the workspace being moved. Filing the
 * workspace under such a candidate would make a loop of pull-ins, so it isn't offered. A loop with a
 * recorded creator is fine: the pull-in wins.
 */
function pullsBackInto({ startId, movingId, pulledUnderById, visited }: LoopCheckInput): boolean {
  if (startId === movingId) {
    return true;
  }
  const next = pulledUnderById.get(startId);
  if (next === undefined || visited.has(next)) {
    return false;
  }
  return pullsBackInto({
    startId: next,
    movingId,
    pulledUnderById,
    visited: new Set([...visited, startId]),
  });
}

function pullInGroupKey(metadata: Readonly<Record<string, unknown>>): string {
  return groupUnderOf(metadata) ?? NOT_PULLED_IN;
}

/** Files a workspace under another session on its host, or restores its default placement. */
export function MoveUnderModal({ moving, onOpenChange, onMoved, theme }: MoveUnderModalProps) {
  return (
    <Modal title="Move under…" open={moving !== null} onOpenChange={onOpenChange}>
      <Modal.Content>
        <OpenChoices moving={moving} onMoved={onMoved} theme={theme} />
      </Modal.Content>
    </Modal>
  );
}

function OpenChoices({ moving, onMoved, theme }: OpenChoicesProps) {
  if (moving === null) {
    return null;
  }
  return (
    <Choices
      key={moving.id}
      reference={moving.reference}
      onMoved={() => onMoved(moving.id)}
      theme={theme}
    />
  );
}

function Choices({ reference, onMoved, theme }: ChoicesProps) {
  const styles = useChoiceStyles(theme);
  const paseo = usePaseo();
  const toast = useToast();
  const pulledUnder = useWorkspace(reference, (workspace) => groupUnderOf(workspace.metadata));
  const onHost = (workspace: { hostId: string }) => workspace.hostId === reference.hostId;
  const pullInGroups = useWorkspaces({
    where: onHost,
    groupBy: (workspace) => pullInGroupKey(workspace.metadata),
  });
  const pulledUnderById = useMemo(
    () =>
      new Map(
        pullInGroups
          .filter((group) => group.key !== NOT_PULLED_IN)
          .flatMap((group) => group.items.map((item): [string, string] => [item.id, group.key])),
      ),
    [pullInGroups],
  );
  const candidates = useWorkspaces({
    where: (workspace) => onHost(workspace) && isShownInSidebar(workspace),
    orderBy: byMostRecentActivity,
  }).filter(
    (candidate) =>
      !pullsBackInto({
        startId: candidate.id,
        movingId: reference.id,
        pulledUnderById,
        visited: new Set(),
      }),
  );
  const move = useMutation({
    mutationFn: (groupId: string | null) =>
      paseo.workspaces.ref(reference).setMetadata({ [GROUP_UNDER_KEY]: groupId }),
    onSuccess: onMoved,
    onError: (error: unknown) => {
      console.error("[workspace-stacks] moving a workspace failed", error);
      const reason = error instanceof Error ? error.message : String(error);
      toast.error(`Couldn't move the workspace: ${reason}`);
    },
  });
  const restoreDefault = useCallback(() => move.mutate(null), [move]);
  return (
    <View style={styles.list}>
      <Choice
        label="Default placement"
        detail="Under the session that created it, or on its own"
        selected={pulledUnder === null}
        disabled={move.isPending}
        onPress={restoreDefault}
        theme={theme}
      />
      {candidates.map((candidate) => (
        <Candidate
          key={candidate.key}
          candidate={candidate}
          selected={pulledUnder === candidate.id}
          disabled={move.isPending}
          choose={move.mutate}
          theme={theme}
        />
      ))}
    </View>
  );
}

function Candidate({ candidate, selected, disabled, choose, theme }: CandidateProps) {
  const title = useWorkspace(candidate, (workspace) => workspace.title ?? workspace.name);
  const project = useWorkspace(candidate, (workspace) => workspace.project);
  const press = useCallback(() => choose(candidate.id), [choose, candidate.id]);
  if (title === null || project === null) {
    return null;
  }
  return (
    <CandidateChoice
      title={title}
      project={project}
      selected={selected}
      disabled={disabled}
      onPress={press}
      theme={theme}
    />
  );
}

/** Shows the project so two sessions with the same title can be told apart. */
function CandidateChoice({
  title,
  project,
  selected,
  disabled,
  onPress,
  theme,
}: CandidateChoiceProps) {
  const projectName = useProject(project, (snapshot) => snapshot.displayName);
  return (
    <Choice
      label={title}
      detail={projectName}
      selected={selected}
      disabled={disabled}
      onPress={onPress}
      theme={theme}
    />
  );
}

function Choice({ label, detail, selected, disabled, onPress, theme }: ChoiceProps) {
  const styles = useChoiceStyles(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={[label, detail].filter((part) => part !== null).join(", ")}
      disabled={disabled}
      onPress={onPress}
      style={[styles.choice, selected ? styles.selected : null]}
    >
      <Text numberOfLines={1} style={styles.label}>
        {label}
      </Text>
      <Detail text={detail} theme={theme} />
    </Pressable>
  );
}

function Detail({ text, theme }: DetailProps) {
  const styles = useChoiceStyles(theme);
  if (text === null) {
    return null;
  }
  return (
    <Text numberOfLines={1} style={styles.detail}>
      {text}
    </Text>
  );
}

interface CandidateChoiceProps {
  title: string;
  project: ProjectRef;
  selected: boolean;
  disabled: boolean;
  onPress(): void;
  theme: PluginTheme;
}

interface DetailProps {
  text: string | null;
  theme: PluginTheme;
}
