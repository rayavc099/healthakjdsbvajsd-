import type { SVGProps } from "react";

/** Minimal 1.5px line icons (stroke=currentColor). No emoji anywhere in UI. */
type IconProps = SVGProps<SVGSVGElement>;

function base(props: IconProps) {
  return {
    width: 24,
    height: 24,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    ...props,
  };
}

export function IconHome(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M4 11.5 12 4l8 7.5" />
      <path d="M6.5 10v9h11v-9" />
      <path d="M10 19v-5h4v5" />
    </svg>
  );
}

export function IconFood(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M7 3v7" />
      <path d="M4.5 3v4a2.5 2.5 0 0 0 5 0V3" />
      <path d="M7 10v11" />
      <path d="M17 3c-1.8 2-2.5 4.5-2.5 7h2.5v11" />
      <path d="M17 3v7" />
    </svg>
  );
}

export function IconWorkout(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M7 8.5v7" />
      <path d="M17 8.5v7" />
      <path d="M3.5 10.5v3" />
      <path d="M20.5 10.5v3" />
      <path d="M7 12h10" />
      <path d="M10 6.5v11" />
      <path d="M14 6.5v11" />
    </svg>
  );
}

export function IconChart(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M4 20V10" />
      <path d="M10 20V4" />
      <path d="M16 20v-7" />
      <path d="M21 20H3" />
    </svg>
  );
}

export function IconSparkle(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M12 3.5 13.8 10l6.7 2-6.7 2L12 20.5 10.2 14l-6.7-2 6.7-2L12 3.5Z" />
      <path d="M18.5 15.5v3" />
      <path d="M20 17h-3" />
    </svg>
  );
}

export function IconWater(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M12 3.5s6 6.4 6 10.3a6 6 0 1 1-12 0C6 9.9 12 3.5 12 3.5Z" />
      <path d="M9.5 13.8a2.6 2.6 0 0 0 1.8 2.7" />
    </svg>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

export function IconChevronLeft(props: IconProps) {
  return (
    <svg {...base(props)}>
      <path d="m14.5 5-6 7 6 7" />
    </svg>
  );
}
