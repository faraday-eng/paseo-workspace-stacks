import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Animated, Easing, Platform, View } from "react-native";

export const GLYPH_SIZE = 12;

interface GlyphPresentation {
  icon: string;
  color: keyof PluginTheme["colors"];
}

const statusPresentation: Record<WorkspaceIndicator, GlyphPresentation> = {
  running: { icon: "LoaderCircle", color: "accent" },
  waiting: { icon: "Hourglass", color: "accent" },
  needs_input: { icon: "CircleAlert", color: "statusWarning" },
  attention: { icon: "CircleDot", color: "statusWarning" },
  failed: { icon: "CircleX", color: "statusDanger" },
  done: { icon: "Circle", color: "foregroundMuted" },
};

interface StatusGlyphProps {
  indicator: WorkspaceIndicator;
  theme: PluginTheme;
}

export function StatusGlyph({ indicator, theme }: StatusGlyphProps) {
  // A newer Paseo can report a status this build doesn't know; draw it as "done" rather than crash.
  const presentation = statusPresentation[indicator] ?? statusPresentation.done;
  const color = theme.colors[presentation.color];
  if (indicator === "running") {
    return <SpinningIcon name={presentation.icon} color={color} />;
  }
  return (
    <View style={glyphBox}>
      <Icon name={presentation.icon} size={GLYPH_SIZE} color={color} />
    </View>
  );
}

interface SpinningIconProps {
  name: string;
  color: string;
}

export function SpinningIcon({ name, color }: SpinningIconProps) {
  const [rotation] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const spin = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 1000,
        easing: Easing.linear,
        // React Native Web has no native driver and warns when asked for one.
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    spin.start();
    return () => spin.stop();
  }, [rotation]);
  const rotate = rotation.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <Animated.View style={[glyphBox, { transform: [{ rotate }] }]}>
      <Icon name={name} size={GLYPH_SIZE} color={color} />
    </Animated.View>
  );
}

const glyphBox = {
  width: GLYPH_SIZE,
  height: GLYPH_SIZE,
  alignItems: "center",
  justifyContent: "center",
} as const;
