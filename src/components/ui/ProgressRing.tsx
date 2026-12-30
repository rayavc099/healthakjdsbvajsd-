import type { ReactNode } from "react";
import styles from "./ui.module.css";

type RingColor = "warm" | "sage" | "forest" | "coral" | "water";

const colorClass: Record<RingColor, string> = {
  warm: styles.ringWarm,
  sage: styles.ringSage,
  forest: styles.ringForest,
  coral: styles.ringCoral,
  water: styles.ringWater,
};

/**
 * Minimal progress ring (pattern from Dribbble research: Lean AI donut).
 * `value` is clamped to 0..1. Color comes from design tokens only.
 */
export function ProgressRing({
  value,
  size = 132,
  strokeWidth = 10,
  color = "warm",
  children,
}: {
  value: number;
  size?: number;
  strokeWidth?: number;
  color?: RingColor;
  children?: ReactNode;
}) {
  const clamped = Math.min(1, Math.max(0, value));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped);
  return (
    <div className={`${styles.ringWrap} ${colorClass[color]}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          className={styles.ringTrack}
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
        />
        <circle
          className={styles.ringBar}
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      {children ? <div className={styles.ringCenter}>{children}</div> : null}
    </div>
  );
}
