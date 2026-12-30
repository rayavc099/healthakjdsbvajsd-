import type { HTMLAttributes, ReactNode } from "react";
import styles from "./ui.module.css";

export function Card({
  soft = false,
  className = "",
  children,
  ...rest
}: {
  soft?: boolean;
  className?: string;
  children: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`${styles.card} ${soft ? styles.cardSoft : ""} ${className}`} {...rest}>
      {children}
    </div>
  );
}
