import type { ReactNode } from "react";
import styles from "./ui.module.css";

export function ScreenHeader({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <header className={styles.header}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div>
          <h1 className={styles.headerTitle}>{title}</h1>
          {subtitle ? <p className={styles.headerSub}>{subtitle}</p> : null}
        </div>
        {children}
      </div>
    </header>
  );
}
