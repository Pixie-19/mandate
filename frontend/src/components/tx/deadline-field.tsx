"use client";

import { Field, inputClass } from "@/components/ui/field";
import {
  DEADLINE_PRESETS,
  describeDeadlineOffset,
  resolveDeadline,
  type DeadlineChoice,
} from "@/lib/deadline";

const CUSTOM = "custom";

/**
 * A time as "N from when I review" or a date and time, in unix seconds for the contract.
 * A preset is counted from the moment you press Review, so it is never stale when you sign.
 * The defaults are the curator deadline. Token approval passes its own presets, label, and hint.
 */
export function DeadlineField({
  value,
  onChange,
  disabled,
  reference,
  label = "Deadline",
  hint = "After this time PositionManager will not execute the call. It must be in the future.",
  presets = DEADLINE_PRESETS,
  customLabel = "Custom deadline (your local time)",
}: {
  value: DeadlineChoice;
  onChange: (next: DeadlineChoice) => void;
  disabled?: boolean;
  /** Chain-aware current time, for describing a custom value. */
  reference: bigint | null;
  label?: string;
  hint?: string;
  presets?: readonly { minutes: number; label: string }[];
  customLabel?: string;
}) {
  const selected = value.kind === "preset" ? String(value.minutes) : CUSTOM;
  const custom = value.kind === "custom" ? resolveDeadline(value, 0n) : null;

  return (
    <div className="flex flex-col gap-3">
      <Field label={label} hint={hint}>
        <select
          className={inputClass}
          disabled={disabled}
          value={selected}
          onChange={(event) => {
            const next = event.target.value;
            onChange(
              next === CUSTOM
                ? { kind: "custom", localValue: "" }
                : { kind: "preset", minutes: Number(next) },
            );
          }}
        >
          {presets.map((preset) => (
            <option key={preset.minutes} value={preset.minutes}>
              {preset.label} from when I review
            </option>
          ))}
          <option value={CUSTOM}>Custom date and time</option>
        </select>
      </Field>

      {value.kind === "custom" ? (
        <Field
          label={customLabel}
          hint={
            custom !== null && reference !== null
              ? `Unix ${custom.toString()} · ${describeDeadlineOffset(custom, reference)} relative to the chain's current time`
              : "Pick a date and time."
          }
        >
          <input
            type="datetime-local"
            className={inputClass}
            disabled={disabled}
            value={value.localValue}
            onChange={(event) => onChange({ kind: "custom", localValue: event.target.value })}
          />
        </Field>
      ) : null}
    </div>
  );
}
