import { useId, useState, type ReactNode } from "react";
import { Upload } from "lucide-react";

/** Pick or drop one file. `onPick` must check type and size itself: `accept` only filters the picker, never a drop. */
export default function FileDropzone({
  label,
  hint,
  accept,
  disabled = false,
  fileName,
  name,
  onPick,
}: {
  label: string;
  hint?: ReactNode;
  accept?: string;
  disabled?: boolean;
  fileName?: string | null; // the file picked last, when the caller keeps it
  name?: string;
  onPick(file: File): void;
}) {
  const id = useId();
  const [over, setOver] = useState(false);
  return (
    <label
      // Taken even when disabled: otherwise the browser leaves the page to open the dropped file
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file && !disabled) onPick(file);
      }}
      className={`relative flex flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand ${
        disabled
          ? "cursor-not-allowed border-slate-300 bg-surface-muted text-ink-muted"
          : `cursor-pointer text-ink hover:border-brand hover:bg-brand-soft ${over ? "border-brand bg-brand-soft" : "border-slate-300 bg-card"}`
      }`}
    >
      <Upload className="h-5 w-5 text-ink-muted" aria-hidden />
      <span className="font-medium">{label}</span>
      <span className="text-ink-muted">{fileName ?? "파일을 끌어다 놓거나 눌러서 선택"}</span>
      {hint && <span id={`${id}-hint`} className="text-xs text-ink-muted">{hint}</span>}
      <input
        type="file"
        id={id}
        name={name ?? id}
        aria-label={label}
        aria-describedby={hint ? `${id}-hint` : undefined}
        accept={accept}
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // the same file can be picked again
          if (file) onPick(file);
        }}
      />
    </label>
  );
}
