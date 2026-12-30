import type { ButtonHTMLAttributes, ReactNode } from "react";
import styles from "./ui.module.css";

type Variant = "primary" | "secondary" | "ghost" | "warm" | "danger";
type Size = "md" | "lg";

const variantClass: Record<Variant, string> = {
  primary: styles.buttonPrimary,
  secondary: styles.buttonSecondary,
  ghost: styles.buttonGhost,
  warm: styles.buttonWarm,
  danger: styles.buttonDanger,
};

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...rest
}: {
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={`${styles.button} ${variantClass[variant]} ${size === "lg" ? styles.buttonLg : styles.buttonMd} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
