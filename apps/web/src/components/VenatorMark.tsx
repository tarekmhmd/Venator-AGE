import { useId, type SVGProps } from "react";

/**
 * Official VENATOR Egyptian Nile Delta outer silhouette (100x100 viewBox).
 * Coastline: Rosetta headland (west) -> Burullus northern dome -> Baltim bay ->
 * Damietta headland (east) -> Port Said shoulder, tapering down to the Cairo apex.
 */
export const VENATOR_DELTA_SILHOUETTE_PATH =
  "M7 29 C9 23 12 18 17 18 C21 18 24 20 29 17 C35 12 42 9 49 11 C54 12 57 17 62 15 C66 13 69 10 73 12 C78 15 83 20 89 23 C92 24.5 92.5 27.5 90.5 31 C85 40 78 49 69 59 C61 68 55 78 51.8 89.2 C51.1 91.4 48.9 91.4 48.2 89.2 C45 78 39 68 31 59 C21 49 13 40 8 33 C6.5 31 6.5 30 7 29 Z";

export const VENATOR_PRIMARY_WATERWAYS = [
  { d: "M50 77 L50 65", strokeWidth: 3.6 },
  { d: "M50 66 C43 54 32 40 18 19", strokeWidth: 3.3 },
  { d: "M50 66 C56 54 64 38 71 13", strokeWidth: 3.3 },
  { d: "M50 62 C48 46 46 30 44 11", strokeWidth: 2.3 },
  { d: "M38 48 C29 41 21 35 10 29", strokeWidth: 1.9 },
  { d: "M59 48 C68 41 77 34 88 26", strokeWidth: 1.9 },
  { d: "M46 36 C40 28 35 22 30 16", strokeWidth: 1.6 },
  { d: "M55 37 C59 29 61 23 62 16", strokeWidth: 1.6 },
] as const;

export const VENATOR_COMPACT_WATERWAYS = [
  { d: "M50 75 L50 62", strokeWidth: 5.6 },
  { d: "M50 64 C42 51 31 37 18 19", strokeWidth: 5.2 },
  { d: "M50 64 C57 51 64 36 71 13", strokeWidth: 5.2 },
  { d: "M50 58 C48 43 46 27 45 11", strokeWidth: 3.8 },
] as const;

export type VenatorMarkVariant = "primary" | "compact";

export function VenatorMark({
  variant = "compact",
  ...props
}: SVGProps<SVGSVGElement> & {
  readonly variant?: VenatorMarkVariant;
}) {
  const maskId = useId();
  const waterways = variant === "primary" ? VENATOR_PRIMARY_WATERWAYS : VENATOR_COMPACT_WATERWAYS;

  return (
    <svg
      fill="none"
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
      data-slot="venator-mark"
      data-variant={variant}
      {...props}
    >
      <defs>
        <mask id={maskId}>
          {/* oxlint-disable-next-line shadcn/no-raw-colors -- SVG luminance mask requires pure white */}
          <rect width="100" height="100" fill="white" />
          {waterways.map((branch) => (
            <path
              key={branch.d}
              d={branch.d}
              // oxlint-disable-next-line shadcn/no-raw-colors -- SVG luminance mask requires pure black
              stroke="black"
              strokeWidth={branch.strokeWidth}
              strokeLinecap="round"
            />
          ))}
        </mask>
      </defs>
      <path d={VENATOR_DELTA_SILHOUETTE_PATH} fill="currentColor" mask={`url(#${maskId})`} />
    </svg>
  );
}
