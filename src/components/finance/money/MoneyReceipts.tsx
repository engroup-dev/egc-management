import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, FileText, ImageIcon, X } from "lucide-react";
import { ErrorLine } from "../../performance/PerfUi";
import { useMoneyFileUrls, type MoneyMovement } from "../../../hooks/finance/useMoney";

const isPdf = (path: string) => /\.pdf$/i.test(path);

/** Every file of an entry, the client's receipts included; each opens full screen. */
export function MoneyReceipts({ movement }: { movement: MoneyMovement }) {
  const { data, isLoading, error } = useMoneyFileUrls(movement);
  const [open, setOpen] = useState<number | null>(null);
  const total = movement.files.length + movement.client_receipts.length;
  const files = data ?? [];

  if (total === 0) return null;
  if (error) return <ErrorLine error={new Error("تعذّر تحميل الإيصالات")} />;

  return (
    <div className="flex flex-wrap gap-2">
      {isLoading &&
        Array.from({ length: total }, (_, i) => (
          <div key={i} className="flex h-20 w-20 items-center justify-center rounded-lg bg-gray-100">
            <ImageIcon className="h-5 w-5 text-gray-300" />
          </div>
        ))}
      {files.map((f, i) => (
        <button key={f.path} type="button" onClick={() => setOpen(i)} title={`إيصال ${i + 1}`}>
          {isPdf(f.path) ? (
            <div className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:opacity-80">
              <FileText className="h-7 w-7" />
              <span className="text-xs font-semibold">PDF</span>
            </div>
          ) : (
            <img
              src={f.url}
              alt={`إيصال ${i + 1}`}
              className="h-20 w-20 rounded-lg border border-gray-200 object-cover hover:opacity-80"
            />
          )}
        </button>
      ))}
      {!isLoading && files.length < total && (
        <p className="w-full text-xs text-amber-700">تعذّر تحميل {total - files.length} من الإيصالات.</p>
      )}
      {open !== null && files[open] && (
        <Viewer files={files} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

/** One receipt full screen: ✕ / Esc / click outside closes, arrows move between them. */
function Viewer({
  files,
  index,
  onIndex,
  onClose,
}: {
  files: { path: string; url: string }[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const file = files[index];
  const step = (by: number) => onIndex((index + by + files.length) % files.length);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (files.length > 1 && e.key === "ArrowLeft") step(1);
      else if (files.length > 1 && e.key === "ArrowRight") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const round = "absolute rounded-full bg-white/15 p-2 text-white hover:bg-white/30";

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-6"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      dir="rtl"
    >
      <button type="button" onClick={onClose} className={`${round} left-5 top-5`} aria-label="إغلاق">
        <X className="h-6 w-6" />
      </button>
      <a
        href={file.url}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => e.stopPropagation()}
        className={`${round} right-5 top-5 px-3 text-sm`}
      >
        فتح في نافذة جديدة
      </a>
      {files.length > 1 && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              step(-1);
            }}
            className={`${round} right-5 top-1/2 -translate-y-1/2`}
            aria-label="السابق"
          >
            <ChevronRight className="h-7 w-7" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              step(1);
            }}
            className={`${round} left-5 top-1/2 -translate-y-1/2`}
            aria-label="التالي"
          >
            <ChevronLeft className="h-7 w-7" />
          </button>
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-white/15 px-3 py-1 text-sm text-white">
            {index + 1} / {files.length}
          </div>
        </>
      )}
      {isPdf(file.path) ? (
        <iframe
          src={file.url}
          title={`إيصال ${index + 1}`}
          onClick={(e) => e.stopPropagation()}
          className="h-[85vh] w-[min(900px,85vw)] rounded-lg bg-white shadow-2xl"
        />
      ) : (
        <img
          src={file.url}
          alt={`إيصال ${index + 1}`}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
        />
      )}
    </div>,
    document.body,
  );
}
