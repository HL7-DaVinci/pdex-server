import type { CSSProperties, ReactElement } from "react";
import { Toaster as Sonner } from "sonner";
import { useTheme } from "@/hooks/use-theme";

// Sonner adds its CSS at run time, so only inline values are sure to win
const style = {
  fontFamily: "inherit",
  "--normal-bg": "var(--popover)",
  "--normal-border": "var(--border)",
  "--normal-text": "var(--popover-foreground)",
  "--success-bg": "var(--popover)",
  "--success-border": "var(--border)",
  "--success-text": "var(--popover-foreground)",
  "--error-bg": "var(--popover)",
  "--error-border": "var(--border)",
  "--error-text": "var(--destructive-text)",
} as CSSProperties;

export function Toaster(): ReactElement {
  const { effectiveTheme } = useTheme();
  return (
    <Sonner
      theme={effectiveTheme}
      richColors
      position="bottom-right"
      style={style}
    />
  );
}
