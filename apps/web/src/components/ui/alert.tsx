import type { HTMLAttributes } from "react";

export type AlertVariant = "default" | "success" | "warning" | "destructive";

type AlertProps = HTMLAttributes<HTMLDivElement> & {
  variant?: AlertVariant;
};

const variantClasses: Record<AlertVariant, string> = {
  default: "border-border bg-card text-card-foreground",
  success: "border-success/30 bg-success/5 text-success",
  warning: "border-warning/30 bg-warning/5 text-warning",
  destructive: "border-destructive/30 bg-destructive/5 text-destructive",
};

export function Alert({
  className = "",
  variant = "default",
  role,
  ...props
}: AlertProps) {
  return (
    <div
      className={`relative w-full rounded-md border p-4 text-sm ${variantClasses[variant]} ${className}`}
      role={role ?? (variant === "destructive" ? "alert" : undefined)}
      {...props}
    />
  );
}
