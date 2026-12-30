import { BottomNav, Card, Chip, ScreenHeader, type NavTabId } from "@/components/ui";

/** Placeholder for tabs whose real screens are built in later phases (see MASTER_PLAN). */
export function PhasePlaceholder({
  title,
  subtitle,
  phase,
  description,
  active,
}: {
  title: string;
  subtitle: string;
  phase: string;
  description: string;
  active: NavTabId;
}) {
  return (
    <>
      <ScreenHeader title={title} subtitle={subtitle} />
      <main style={{ padding: "0 20px 110px", display: "flex", flexDirection: "column", gap: 16 }}>
        <Card>
          <div style={{ marginBottom: 12 }}>
            <Chip tone="mint">در برنامه · {phase}</Chip>
          </div>
          <p style={{ color: "var(--text-muted)", fontSize: 15 }}>{description}</p>
        </Card>
      </main>
      <BottomNav active={active} />
    </>
  );
}
