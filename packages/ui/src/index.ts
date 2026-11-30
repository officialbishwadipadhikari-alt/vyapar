export const DESIGN_TOKENS = {
  brandPrimary: "#0F4C81", // Deep Himalayan Slate Blue
  brandAccent: "#B91C1C",  // Nepali Crimson Accent
  emeraldSuccess: "#047857",
  amberWarning: "#B45309",
  surfaceBg: "#F8FAFC",
  borderSubtle: "#E2E8F0",
} as const;

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}
