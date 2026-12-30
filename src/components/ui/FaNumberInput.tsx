"use client";

import { useId, useState } from "react";
import { parseFaNumber, toFaDigits } from "@/lib/fa";
import styles from "./ui.module.css";

/**
 * Number input that DISPLAYS Persian digits but parses both Persian and
 * Latin input. onValueChange receives the numeric value (or null).
 */
export function FaNumberInput({
  label,
  hint,
  initialValue,
  value: controlledValue,
  onValueChange,
  placeholder = "۰",
}: {
  label: string;
  hint?: string;
  initialValue?: number;
  /** Controlled mode: pass the numeric value to display formatted. */
  value?: number | null;
  onValueChange?: (value: number | null) => void;
  placeholder?: string;
}) {
  const autoId = useId();
  const [raw, setRaw] = useState(initialValue != null ? toFaDigits(String(initialValue)) : "");
  const display = controlledValue !== undefined ? (controlledValue != null ? toFaDigits(String(controlledValue)) : "") : raw;

  return (
    <div>
      <label className={styles.fieldLabel} htmlFor={autoId}>
        {label}
      </label>
      <input
        id={autoId}
        className={styles.numberInput}
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        value={display}
        onChange={(e) => {
          setRaw(e.target.value);
          onValueChange?.(parseFaNumber(e.target.value));
        }}
      />
      {hint ? <p className={styles.fieldHint}>{hint}</p> : null}
    </div>
  );
}
