import Link from "next/link";
import { Card, ScreenHeader } from "@/components/ui";

/** Admin shell placeholder — real Super Admin is built in P6 (MASTER_PLAN). */
export default function AdminPage() {
  return (
    <>
      <ScreenHeader title="پنل مدیریت" subtitle="Super Admin" />
      <main style={{ padding: "0 20px 40px" }}>
        <Card>
          <p style={{ fontWeight: 700, color: "var(--forest)", marginBottom: 8 }}>
            اسکلت پنل در فاز صفر ساخته شده است.
          </p>
          <p style={{ color: "var(--text-muted)", fontSize: 14, marginBottom: 16 }}>
            مدیریت کاربران، غذاها، رسپی‌ها، ورزش، هوش مصنوعی و کلیدها، اشتراک‌ها و کنترل کیفیت در فاز P6 طبق Master Plan پیاده‌سازی می‌شود.
          </p>
          <Link href="/" style={{ color: "var(--forest)", fontWeight: 700 }}>
            بازگشت به اپ
          </Link>
        </Card>
      </main>
    </>
  );
}
