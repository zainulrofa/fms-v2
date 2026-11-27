import type { ButtonHTMLAttributes } from "react";

type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "destructive";
type ButtonSize = "sm" | "md" | "lg";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

const variantClasses: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground shadow-sm enabled:hover:bg-primary/90 enabled:active:bg-primary/80",
  secondary: "bg-secondary text-secondary-foreground enabled:hover:bg-secondary/80 enabled:active:bg-secondary/70",
  outline: "border border-border bg-card text-foreground shadow-sm enabled:hover:bg-muted enabled:active:bg-secondary",
  ghost: "text-foreground enabled:hover:bg-muted enabled:active:bg-secondary",
  destructive: "bg-destructive text-destructive-foreground shadow-sm enabled:hover:bg-destructive/90 enabled:active:bg-destructive/80",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "min-h-10 rounded-[var(--radius-control)] px-3 text-sm",
  md: "min-h-11 rounded-[var(--radius-control)] px-4 text-sm",
  lg: "min-h-12 rounded-[var(--radius-control)] px-6 text-base",
};

export function Button({
  className = "",
  variant = "primary",
  size = "md",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      className={`inline-flex cursor-pointer items-center justify-center gap-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      type={type}
      {...props}
    />
  );
}
