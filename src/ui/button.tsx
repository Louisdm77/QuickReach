import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "accent" | "secondary" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-primary text-primary-fg hover:opacity-90",
  accent: "bg-accent text-accent-fg hover:opacity-90",
  secondary: "border-2 border-border bg-bg text-fg hover:border-fg/40",
  ghost: "text-fg hover:bg-surface",
  danger: "bg-danger text-white hover:opacity-90",
};

export function buttonClasses(variant: Variant = "primary", fullWidth = false): string {
  return [
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-[var(--radius-md)] px-5 py-2.5 text-base font-bold",
    "transition disabled:cursor-not-allowed disabled:opacity-60",
    VARIANTS[variant],
    fullWidth ? "w-full" : "",
  ].join(" ");
}

export function Button({
  variant = "primary",
  fullWidth = false,
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; fullWidth?: boolean }) {
  return <button type={type} className={`${buttonClasses(variant, fullWidth)} ${className}`} {...props} />;
}
