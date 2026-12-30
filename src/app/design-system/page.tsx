import { Button, Card, Chip, FaNumberInput, IconWater, ProgressRing, ScreenHeader } from "@/components/ui";
import styles from "./design-system.module.css";

const TOKENS = [
  { name: "Forest", css: "var(--forest)", hex: "#183D36", role: "رنگ اصلی برند" },
  { name: "Sage", css: "var(--sage)", hex: "#6E9C84", role: "پروتئین / موفقیت" },
  { name: "Ivory", css: "var(--ivory)", hex: "#F3F4ED", role: "پس‌زمینه اپ" },
  { name: "Warm", css: "var(--warm)", hex: "#E7B76B", role: "کالری و انرژی" },
  { name: "Mint", css: "var(--mint)", hex: "#DCEBE4", role: "پس‌زمینه نرم" },
  { name: "Dark", css: "var(--dark)", hex: "#222C29", role: "متن اصلی" },
  { name: "Stone", css: "var(--stone)", hex: "#E9E7DF", role: "خط و پس‌زمینه بیرونی" },
  { name: "Coral", css: "var(--coral)", hex: "#C96C60", role: "چربی / هشدار ملایم" },
  { name: "Water", css: "var(--water)", hex: "#5B8DB8", role: "فقط آب (افزوده معنایی)" },
];

/** Internal design-system gallery (P0-T05). Not a product page. */
export default function DesignSystemPage() {
  return (
    <>
      <ScreenHeader title="دیزاین‌سیستم" subtitle="توکن‌ها و کامپوننت پایه · Minimal Wellness · فاز صفر" />
      <main className={styles.wrap}>
        <section>
          <h2 className={styles.h2}>رنگ‌ها (توکن)</h2>
          <div className={styles.swatches}>
            {TOKENS.map((t) => (
              <div key={t.name} className={styles.swatch}>
                <span className={styles.swatchColor} style={{ background: t.css }} />
                <span className={styles.swatchName}>{t.name}</span>
                <span className={styles.swatchHex} dir="ltr">{t.hex}</span>
                <span className={styles.swatchRole}>{t.role}</span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className={styles.h2}>تایپوگرافی (وزیرمتن)</h2>
          <Card>
            <p style={{ fontSize: 26, fontWeight: 800, color: "var(--forest)" }}>عنوان بزرگ · ۸۰۰</p>
            <p style={{ fontSize: 18, fontWeight: 700 }}>عنوان بخش · ۷۰۰ — امروز چقدر کالری مصرف کردم؟</p>
            <p style={{ fontSize: 15 }}>متن بدنه · ۴۰۰ — ثبت غذا با چند لمس ساده و بدون اصطلاح تخصصی در صفحه اصلی.</p>
            <p style={{ fontSize: 13, color: "var(--text-muted)" }}>متن راهنما · ۱۳ — اعداد در نمای کاربر فارسی‌اند: ۲٬۱۰۰ کالری</p>
          </Card>
        </section>

        <section>
          <h2 className={styles.h2}>دکمه‌ها و چیپ‌ها</h2>
          <div className={styles.stack}>
            <Button variant="primary" size="lg">دکمه اصلی — ثبت غذا</Button>
            <div className={styles.row}>
              <Button variant="secondary">ثانویه</Button>
              <Button variant="warm">گرم</Button>
              <Button variant="ghost">روحی</Button>
            </div>
            <div className={styles.row}>
              <Chip>خنثی</Chip>
              <Chip tone="mint">در محدوده</Chip>
              <Chip tone="warm">۲٬۱۰۰ کالری</Chip>
              <Chip tone="water"><IconWater width={14} height={14} /> آب</Chip>
            </div>
          </div>
        </section>

        <section>
          <h2 className={styles.h2}>حلقه پیشرفت</h2>
          <Card className={styles.ringRow}>
            <ProgressRing value={0.62} color="warm" size={96}>
              <strong>۶۲٪</strong>
            </ProgressRing>
            <ProgressRing value={0.35} color="sage" size={96}>
              <strong>۳۵٪</strong>
            </ProgressRing>
            <ProgressRing value={1} color="water" size={96}>
              <strong>کامل</strong>
            </ProgressRing>
          </Card>
        </section>

        <section>
          <h2 className={styles.h2}>ورودی عدد فارسی</h2>
          <Card>
            <FaNumberInput label="وزن (کیلوگرم)" hint="عدد را فارسی یا انگلیسی وارد کن؛ نمایش همیشه فارسی است." initialValue={70.5} />
          </Card>
        </section>

        <p className={styles.note}>
          قانون: هیچ رنگی خارج از توکن‌ها استفاده نمی‌شود. صفحات تغذیه/ورزش/گزارش/دستیار در فازهای خودشان ساخته می‌شوند.
        </p>
      </main>
    </>
  );
}
