import Link from "next/link";
import styles from "./ui.module.css";
import { IconChart, IconFood, IconHome, IconSparkle, IconWorkout } from "./icons";

export type NavTabId = "home" | "nutrition" | "workout" | "reports" | "ai";

const items: Array<{ id: NavTabId; label: string; href: string; Icon: typeof IconHome }> = [
  { id: "home", label: "خانه", href: "/", Icon: IconHome },
  { id: "nutrition", label: "تغذیه", href: "/nutrition", Icon: IconFood },
  { id: "workout", label: "ورزش", href: "/workout", Icon: IconWorkout },
  { id: "reports", label: "گزارش‌ها", href: "/reports", Icon: IconChart },
  { id: "ai", label: "دستیار هوشمند", href: "/ai", Icon: IconSparkle },
];

/** Spec 10.3: five bottom tabs. Pages for later phases are added in their tasks. */
export function BottomNav({ active = "home" }: { active?: NavTabId }) {
  return (
    <nav className={styles.bottomNav} aria-label="ناوبری اصلی">
      {items.map(({ id, label, href, Icon }) => (
        <Link
          key={id}
          href={href}
          className={`${styles.navItem} ${id === active ? styles.navItemActive : ""}`}
          aria-current={id === active ? "page" : undefined}
        >
          <Icon />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
