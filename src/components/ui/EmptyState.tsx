import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  tone?: "neutral" | "danger";
  className?: string;
}

/** Centered icon, title and hint for panes that have nothing to show yet. */
export default function EmptyState({
  icon: Icon,
  title,
  children,
  tone = "neutral",
  className,
}: Props) {
  return (
    <div
      className={cn(
        "m-auto flex max-w-sm flex-col items-center gap-2 p-6 text-center",
        className,
      )}
    >
      <span
        className={cn(
          "mb-1 grid h-10 w-10 place-items-center rounded-full",
          tone === "danger"
            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
            : "bg-hover text-muted",
        )}
      >
        <Icon className="h-5 w-5" />
      </span>
      <p className="text-sm font-medium text-fg">{title}</p>
      {children && (
        <div className="text-[13px] leading-relaxed text-pretty text-muted">
          {children}
        </div>
      )}
    </div>
  );
}
