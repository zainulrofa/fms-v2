import type { HTMLAttributes } from "react";

type CardProps = HTMLAttributes<HTMLDivElement>;

export function Card({ className = "", ...props }: CardProps) {
  return (
    <div
      className={`rounded-[var(--radius)] border border-border bg-card text-card-foreground shadow-[var(--shadow-sm)] ${className}`}
      {...props}
    />
  );
}

export function CardHeader({ className = "", ...props }: CardProps) {
  return <div className={`flex flex-col gap-1.5 p-[var(--space-card)] ${className}`} {...props} />;
}

type CardTitleProps = HTMLAttributes<HTMLHeadingElement> & {
  size?: "default" | "large";
};

export function CardTitle({
  className = "",
  size = "default",
  ...props
}: CardTitleProps) {
  const sizeClass = size === "large" ? "text-2xl" : "text-lg";

  return <h2 className={`${sizeClass} font-semibold leading-none tracking-tight ${className}`} {...props} />;
}

export function CardDescription({ className = "", ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={`text-sm text-muted-foreground ${className}`} {...props} />;
}

export function CardContent({ className = "", ...props }: CardProps) {
  return <div className={`px-[var(--space-card)] pb-[var(--space-card)] ${className}`} {...props} />;
}

export function CardFooter({ className = "", ...props }: CardProps) {
  return <div className={`flex items-center px-[var(--space-card)] pb-[var(--space-card)] ${className}`} {...props} />;
}
