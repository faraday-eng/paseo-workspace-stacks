import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Animated, Easing, Platform, View } from "react-native";

type ThemeColor = keyof PluginTheme["colors"];

export interface FontSizes {
  base: number;
  sm: number;
}

/** The chevron column's width: the chevron's box (icon plus padding) at the current text size. */
export function chevronGutterWidth(theme: PluginTheme): number {
  return fontSizes(theme).sm + 10;
}

/** The user's Appearance text sizes, with Paseo's defaults for hosts that don't send them. */
export function fontSizes(theme: PluginTheme): FontSizes {
  return { base: theme.fontSize?.base ?? 14, sm: theme.fontSize?.sm ?? 12 };
}

// Paseo's sidebar dots: a finished workspace shows none. Running and waiting are Paseo's running
// blue, which the plugin theme doesn't carry (its accent is green or orange in some themes).
const dotColor: Record<WorkspaceIndicator, ThemeColor | "running" | null> = {
  needs_input: "statusWarning",
  failed: "statusDanger",
  running: "running",
  waiting: "running",
  attention: "statusSuccess",
  done: null,
};

/** Paseo's running blue for the theme's light or dark scheme. */
export function runningColor(theme: PluginTheme): string {
  return isDarkTheme(theme) ? "#5caaf6" : "#268ae0";
}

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
  const fill = color === "running" ? runningColor(theme) : theme.colors[color];
  return <View style={[dotBox, { backgroundColor: fill }]} />;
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

interface RowFills {
  hover: string;
  selected: string;
}

function parseHex(color: string): [number, number, number] | null {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color);
  const parts = short?.slice(1).map((digit) => digit + digit) ?? long?.slice(1) ?? null;
  if (parts === null) {
    return null;
  }
  const [red, green, blue] = parts.map((part) => Number.parseInt(part, 16));
  if (red === undefined || green === undefined || blue === undefined) {
    return null;
  }
  return [red, green, blue];
}

// Opacities of the text colour that reproduce Paseo's sidebar hover and selected fills, which it
// derives by stepping the sidebar surface's contrast against the text (1.11 / 1.245 dark,
// 1.15 / 1.35 light). Plugins aren't given the sidebar surface, so a wash stands in for it.
const fillOpacity = {
  dark: { hover: 0.045, selected: 0.09 },
  light: { hover: 0.07, selected: 0.145 },
} as const;

/** Light text means a dark theme; a theme whose text colour can't be read counts as light. */
export function isDarkTheme(theme: PluginTheme): boolean {
  const rgb = parseHex(theme.colors.foreground);
  if (rgb === null) {
    return false;
  }
  const [red, green, blue] = rgb;
  return (red + green + blue) / 3 > 128;
}

/** Paseo's sidebar row hover and selected fills, approximated from the plugin theme. */
export function rowFills(theme: PluginTheme): RowFills {
  const rgb = parseHex(theme.colors.foreground);
  if (rgb === null) {
    return { hover: theme.colors.surface1, selected: theme.colors.surface2 };
  }
  const [red, green, blue] = rgb;
  const scheme = isDarkTheme(theme) ? "dark" : "light";
  const opacity = fillOpacity[scheme];
  return {
    hover: `rgba(${red}, ${green}, ${blue}, ${opacity.hover})`,
    selected: `rgba(${red}, ${green}, ${blue}, ${opacity.selected})`,
  };
}
