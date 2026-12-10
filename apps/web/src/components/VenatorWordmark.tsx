import { cn } from "../lib/utils";
import { VenatorMark, type VenatorMarkVariant } from "./VenatorMark";

export function VenatorWordmark({
  size = "sm",
  variant,
  showMark = true,
  onBackdrop = false,
  className,
}: {
  readonly size?: "sm" | "md";
  readonly variant?: VenatorMarkVariant;
  readonly showMark?: boolean;
  readonly onBackdrop?: boolean;
  readonly className?: string;
}) {
  const resolvedVariant: VenatorMarkVariant = variant ?? (size === "md" ? "primary" : "compact");
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center",
        size === "md" ? "gap-2" : "gap-1.5",
        onBackdrop ? "text-white" : "text-foreground",
        className,
      )}
      role="img"
      aria-label="VENATOR"
      data-slot="venator-wordmark"
    >
      {showMark ? (
        <VenatorMark
          variant={resolvedVariant}
          aria-hidden
          className={cn("shrink-0", size === "md" ? "size-5" : "size-4")}
        />
      ) : null}
      <span
        aria-hidden
        className={cn(
          "truncate font-semibold uppercase tracking-widest leading-none",
          size === "md" ? "text-sm" : "text-xs",
        )}
      >
        {"VENATOR"}
      </span>
    </span>
  );
}
