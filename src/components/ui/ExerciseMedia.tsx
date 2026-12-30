/**
 * P3-T02 — Exercise media component.
 *
 * Displays exercise media (image + optional animation) with a clear labeled
 * placeholder when no real media exists. Shows license attribution per spec 8.3.
 */
import styles from "./ExerciseMedia.module.css";

interface ExerciseMediaProps {
  /** Media items from the database (image / animation / video). */
  media: Array<{
    mediaType: string;
    url: string;
    thumbnailUrl: string | null;
    durationSeconds: number | null;
    licenseNote: string;
    licenseSource: string | null;
    sortOrder: number;
  }>;
  /** Exercise name for alt text and placeholder label. */
  nameFa: string;
  /** When true, also render a small license chip below the media. */
  showLicense?: boolean;
}

/** Clear labeled placeholder used when an exercise has no media asset. */
function ExerciseMediaPlaceholder({ nameFa }: { nameFa: string }) {
  return (
    <div className={styles.placeholderWrap}>
      <div className={styles.placeholderIcon}>📷</div>
      <p className={styles.placeholderLabel}>
        رسامی برای «{nameFa}» ثبت نشده است
      </p>
    </div>
  );
}

export function ExerciseMedia({
  media,
  nameFa,
  showLicense = false,
}: ExerciseMediaProps) {
  const images = media.filter((m) => m.mediaType === "image");
  const animations = media.filter((m) => m.mediaType === "animation");
  const primaryImage = images[0];

  if (!primaryImage && animations.length === 0) {
    return <ExerciseMediaPlaceholder nameFa={nameFa} />;
  }

  return (
    <div className={styles.mediaWrap}>
      {primaryImage && (
        <div className={styles.imageWrap}>
          <img
            src={primaryImage.url}
            alt={nameFa}
            className={styles.image}
            loading="lazy"
            decoding="async"
          />
        </div>
      )}

      {animations.length > 0 && (
        <div className={styles.animationWrap}>
          {animations.map((anim) => (
            <img
              key={anim.url}
              src={anim.url}
              alt={`${nameFa} — انیمیشن`}
              className={styles.animation}
              loading="lazy"
              decoding="async"
            />
          ))}
        </div>
      )}

      {showLicense && media.length > 0 && (
        <div className={styles.licenseBar}>
          <span className={styles.licenseLabel}>مجوز:</span>
          {media.map((m) => (
            <span key={m.url} className={styles.licenseText}>
              {m.licenseNote}
              {m.licenseSource ? (
                <a
                  href={m.licenseSource}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.licenseLink}
                >
                  (منبع)
                </a>
              ) : null}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
