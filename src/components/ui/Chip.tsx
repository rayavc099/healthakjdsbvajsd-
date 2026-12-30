import type { ReactNode } from "react";
import styles from "./ui.module.css";

type Tone = "neutral" | "mint" | "warm" | "coral" | "water";

const toneClass: Record<Tone, string> = {
  neutral: "",
  mint: styles.chipMint,
  warm: styles.chipWarm,
  coral: styles.chipCoral,
  water: styles.chipWater,
};

export function Chip({
  tone = "neutral",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return <span className={`${styles.chip} ${toneClass[tone]}`}>{children}</span>;
}
