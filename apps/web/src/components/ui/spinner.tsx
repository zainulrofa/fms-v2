import type { HTMLAttributes } from "react";

type SpinnerSize = "sm" | "md" | "lg";

type SpinnerProps = Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  size?: SpinnerSize;
  label?: string;
};

const sizeClasses: Record<SpinnerSize, string> = {
  sm: "size-4 border-2",
  md: "size-5 border-2",
  lg: "size-8 border-[3px]",
};

export function Spinner({ className = "", size = "md", label = "Loading", ...props }: SpinnerProps) {
  return (
    <span
      aria-label={label}
      className={`inline-block animate-spin rounded-full border-current border-r-transparent motion-reduce:animate-none ${sizeClasses[size]} ${className}`}
      role="status"
      {...props}
    >
      <span className="sr-only">{label}</span>
    </span>
  );
}
