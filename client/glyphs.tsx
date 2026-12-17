import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Animated, Easing, Platform, View } from "react-native";

type ThemeColor = keyof PluginTheme["colors"];

export interface FontSizes {
  base: number;
  sm: number;
}

/** The user's Appearance text sizes, with Paseo's defaults for hosts that don't send them. */
export function fontSizes(theme: PluginTheme): FontSizes {
  return { base: theme.fontSize?.base ?? 14, sm: theme.fontSize?.sm ?? 12 };
}

// Paseo's sidebar dots: a finished workspace shows none.
const dotColor: Record<WorkspaceIndicator, ThemeColor | null> = {
  needs_input: "statusWarning",
  failed: "statusDanger",
  running: "accent",
  waiting: "accent",
  attention: "statusSuccess",
  done: null,
};

const DOT_SIZE = 8;

interface StatusDotProps {
  indicator: WorkspaceIndicator;
  theme: PluginTheme;
}

export function StatusDot({ indicator, theme }: StatusDotProps) {
  // A newer Paseo can report a status this build doesn't know; it shows no dot.
  const color = dotColor[indicator] ?? null;
  if (color === null) {
    return <View style={dotBox} />;
  }
  return <View style={[dotBox, { backgroundColor: theme.colors[color] }]} />;
}

const dotBox = { width: DOT_SIZE, height: DOT_SIZE, borderRadius: DOT_SIZE / 2 } as const;

/**
 * Paseo can't tell plugins how a host is configured to look. A path under /Users (macOS) or on a
 * Windows drive, written with either slash, is a desktop; anything else is a server.
 */
export function hostIconName(directory: string): string {
  if (/^(\/Users\/|[A-Za-z]:[\\/])/.test(directory)) {
    return "Laptop";
  }
  return "Server";
}

interface SpinningIconProps {
  name: string;
  size: number;
  color: string;
}

export function SpinningIcon({ name, size, color }: SpinningIconProps) {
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
    <Animated.View style={{ transform: [{ rotate }] }}>
      <Icon name={name} size={size} color={color} />
    </Animated.View>
  );
}
