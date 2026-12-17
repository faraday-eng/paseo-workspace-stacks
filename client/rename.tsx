import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo, useWorkspace, type WorkspaceRef } from "@getpaseo/plugin/client";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { fontSizes, rowFills } from "./glyphs";

/** One opening of the rename dialog; the id tells a stale save from a current one. */
export interface RenameSession {
  reference: WorkspaceRef;
  id: number;
}

interface RenameModalProps {
  renaming: RenameSession | null;
  onOpenChange(open: boolean): void;
  /** Called after a rename lands; closes the dialog only if it is still that opening. */
  onRenamed(sessionId: number): void;
  theme: PluginTheme;
}

interface RenameFormProps {
  reference: WorkspaceRef;
  close(): void;
  theme: PluginTheme;
}

interface OpenRenameFormProps {
  renaming: RenameSession | null;
  onRenamed(sessionId: number): void;
  theme: PluginTheme;
}

interface ButtonProps {
  label: string;
  disabled: boolean;
  onPress(): void;
  theme: PluginTheme;
}

function useFormStyles(theme: PluginTheme) {
  return useMemo(() => {
    const size = fontSizes(theme);
    return {
      form: { gap: 12 },
      input: {
        color: theme.colors.foreground,
        fontSize: size.base,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      buttons: { flexDirection: "row" as const, justifyContent: "flex-end" as const, gap: 8 },
      button: {
        paddingVertical: 6,
        paddingHorizontal: 12,
        borderRadius: 8,
        backgroundColor: rowFills(theme).selected,
      },
      buttonText: { color: theme.colors.foreground, fontSize: size.sm },
    };
  }, [theme]);
}

/** Sets a workspace's title; an empty title returns it to the name Paseo derives. */
export function RenameModal({ renaming, onOpenChange, onRenamed, theme }: RenameModalProps) {
  return (
    <Modal title="Rename workspace" open={renaming !== null} onOpenChange={onOpenChange}>
      <Modal.Content>
        <OpenRenameForm renaming={renaming} onRenamed={onRenamed} theme={theme} />
      </Modal.Content>
    </Modal>
  );
}

function OpenRenameForm({ renaming, onRenamed, theme }: OpenRenameFormProps) {
  if (renaming === null) {
    return null;
  }
  return (
    <RenameForm
      key={renaming.id}
      reference={renaming.reference}
      close={() => onRenamed(renaming.id)}
      theme={theme}
    />
  );
}

function RenameForm({ reference, close, theme }: RenameFormProps) {
  const styles = useFormStyles(theme);
  const paseo = usePaseo();
  const toast = useToast();
  // Prefill only a title the user set, so saving untouched doesn't store the derived name.
  const currentTitle = useWorkspace(reference, (workspace) => workspace.title);
  const derivedName = useWorkspace(reference, (workspace) => workspace.name);
  const [title, setTitle] = useState(currentTitle ?? "");
  const rename = useMutation({
    mutationFn: (next: string | null) => paseo.workspaces.ref(reference).setTitle(next),
    onSuccess: close,
    onError: (error: unknown) => {
      console.error("[workspace-stacks] renaming a workspace failed", error);
      const reason = error instanceof Error ? error.message : String(error);
      toast.error(`Couldn't rename: ${reason}`);
    },
  });
  const save = () => {
    // Enter submits too, and must not send a second rename while one is in flight.
    if (rename.isPending) {
      return;
    }
    const trimmed = title.trim();
    rename.mutate(trimmed === "" ? null : trimmed);
  };
  return (
    <View style={styles.form}>
      <TextInput
        accessibilityLabel="Workspace title"
        autoFocus
        value={title}
        placeholder={derivedName ?? undefined}
        onChangeText={setTitle}
        onSubmitEditing={save}
        style={styles.input}
      />
      <View style={styles.buttons}>
        <Button
          label="Use the default name"
          disabled={rename.isPending}
          onPress={() => rename.mutate(null)}
          theme={theme}
        />
        <Button label="Save" disabled={rename.isPending} onPress={save} theme={theme} />
      </View>
    </View>
  );
}

function Button({ label, disabled, onPress, theme }: ButtonProps) {
  const styles = useFormStyles(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={styles.button}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}
