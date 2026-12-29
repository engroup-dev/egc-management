import { ChevronLeft, ChevronRight, Search, Star, StarHalf, X } from "lucide-react";
import { ReactNode, useState, type ElementType } from "react";
import Button from "../ui/Button";
import Dialog from "../ui/Dialog";
import { monthKey, monthLabel } from "../../hooks/performance/usePerformance";

// =====================================================================
// The "الأداء والغرامات" screens' shared pieces — the same look as the
// execution-management pages: a centred column, numbers on top, one
// search/sort bar, readable cards instead of crowded tables.
// =====================================================================

export function PageShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 pt-6" dir="rtl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="mb-1 text-2xl font-bold text-gray-900">{title}</h1>
          {subtitle && <p className="text-sm text-gray-600">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-gray-200 bg-white ${className}`}>{children}</div>;
}

export function CardHeader({ title, hint, extra }: { title: string; hint?: string; extra?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-gray-500">{hint}</p>}
      </div>
      {extra}
    </div>
  );
}

export type Tone = "gray" | "green" | "red" | "amber" | "blue";
const TONE_TEXT: Record<Tone, string> = {
  gray: "text-gray-900",
  green: "text-green-700",
  red: "text-red-600",
  amber: "text-amber-600",
  blue: "text-blue-700",
};
const TONE_BOX: Record<Tone, string> = {
  gray: "border-gray-200 bg-white",
  green: "border-green-200 bg-green-50",
  red: "border-red-200 bg-red-50",
  amber: "border-amber-200 bg-amber-50",
  blue: "border-blue-200 bg-blue-50",
};

/** One number on top of a page. */
export function Kpi({ label, value, hint, tone = "gray" }: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  return (
    <div className={`rounded-xl border px-4 py-3 ${TONE_BOX[tone]}`}>
      <p className="text-xs text-gray-600">{label}</p>
      <p className={`mt-0.5 text-xl font-bold ${TONE_TEXT[tone]}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-gray-500">{hint}</p>}
    </div>
  );
}

export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>;
}

/** The search / sort bar. */
export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-white p-3 md:grid-cols-4">{children}</div>;
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative md:col-span-2">
      <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
      <input
        className="w-full rounded border px-3 py-2 pr-9 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700" onClick={() => onChange("")}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export const selectCls = "rounded border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary";
export const inputCls =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";

/** Month picker: back to earlier months, forward up to this one. */
export function MonthPicker({ back, setBack }: { back: number; setBack: (n: number) => void }) {
  return (
    <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-1 py-1">
      <button className="rounded p-1 text-gray-600 hover:bg-gray-100" onClick={() => setBack(Math.min(back + 1, 24))} title="الشهر اللي قبل">
        <ChevronRight className="h-4 w-4" />
      </button>
      <span className="min-w-28 text-center text-sm font-semibold text-gray-800">{monthLabel(monthKey(back))}</span>
      <button
        className="rounded p-1 text-gray-600 hover:bg-gray-100 disabled:opacity-30"
        onClick={() => setBack(Math.max(back - 1, 0))}
        disabled={back === 0}
        title="الشهر اللي بعده"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
    </div>
  );
}

export function Stars({ value, size = 14 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5 text-amber-500" dir="ltr">
      {[1, 2, 3, 4, 5].map((i) =>
        value >= i - 0.25 ? (
          <Star key={i} size={size} className="fill-amber-400" />
        ) : value >= i - 0.75 ? (
          <StarHalf key={i} size={size} className="fill-amber-400" />
        ) : (
          <Star key={i} size={size} className="text-gray-300" />
        ),
      )}
    </span>
  );
}

/** Rating colour: ≥4.3 good, ≥3.3 fine, below that a problem. */
export const ratingTone = (r: number): Tone => (r >= 4.3 ? "green" : r >= 3.3 ? "amber" : "red");

export function RatingBadge({ value, big }: { value: number; big?: boolean }) {
  const tone = ratingTone(value);
  return (
    <span className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 ${TONE_BOX[tone]}`}>
      <span className={`${big ? "text-3xl" : "text-lg"} font-bold ${TONE_TEXT[tone]}`}>{Number(value).toFixed(1)}</span>
      <Stars value={value} size={big ? 18 : 13} />
    </span>
  );
}

export function Pill({ children, tone = "gray" }: { children: ReactNode; tone?: Tone }) {
  const tones: Record<Tone, string> = {
    gray: "bg-gray-100 text-gray-700",
    green: "bg-green-100 text-green-800",
    red: "bg-red-100 text-red-700",
    amber: "bg-amber-100 text-amber-800",
    blue: "bg-blue-100 text-blue-700",
  };
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${tones[tone]}`}>{children}</span>;
}

export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("");
  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gray-900 text-sm font-bold text-amber-300">
      {initials || "؟"}
    </span>
  );
}

/** Simple underline tabs. */
export function SegTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: T; label: string; count?: number }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex gap-1 border-b border-gray-200">
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            onClick={() => onChange(t.id)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition ${
              on ? "border-primary text-primary" : "border-transparent text-gray-500 hover:text-gray-800"
            }`}
          >
            {t.label}
            {t.count !== undefined && (
              <span className={`mr-1.5 rounded-full px-1.5 text-[11px] ${on ? "bg-primary-superLight" : "bg-gray-100"}`}>{t.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Empty({ icon: Icon, title, hint }: { icon?: ElementType; title: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-dashed border-gray-300 bg-white p-10 text-center">
      {Icon && <Icon className="mx-auto mb-2 h-8 w-8 text-gray-300" />}
      <p className="text-sm font-medium text-gray-700">{title}</p>
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

export function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null;
  // Supabase errors are plain objects ({ message, code }), not Error —
  // String() of one printed "[object Object]".
  const msg =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message: unknown }).message)
        : String(error);
  return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</p>;
}

/** "Cancel with a reason" — one dialog for every cancel in the module. */
export function ReasonDialog({
  open,
  title,
  message,
  confirmLabel = "تأكيد",
  minLength = 3,
  loading,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  minLength?: number;
  loading?: boolean;
  error?: unknown;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const close = () => {
    setReason("");
    onClose();
  };
  return (
    <Dialog isOpen={open} onClose={close}>
      <div className="space-y-4" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">{title}</h3>
        {message && <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">{message}</p>}
        <Field label="السبب" hint={minLength > 3 ? `على الأقل ${minLength} حرف` : undefined}>
          <textarea className={inputCls} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
        <ErrorLine error={error} />
        <div className="flex gap-2">
          <Button variant="error" loading={loading} disabled={reason.trim().length < minLength} onClick={() => onConfirm(reason)}>
            {confirmLabel}
          </Button>
          <Button variant="muted" onClick={close}>
            رجوع
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Shown while a page loads. */
export function Loading() {
  return (
    <div className="space-y-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-16 animate-pulse rounded-xl bg-gray-100" />
      ))}
    </div>
  );
}
