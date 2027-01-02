import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, FileText, Image as ImageIcon, X } from "lucide-react";
import { ErrorLine } from "../../performance/PerfUi";

// Receipt thumbnails and their full-screen viewer, for client payments and
// «المالية» entries.

/** Bank receipts may be PDF files; everything else is a photo. */
const isPdfPath = (path: string) => /\.pdf$/i.test(path);

/** `files` are the signed links of `paths`; one whose link failed is missing from it. */
export function ReceiptGallery({
  paths,
  files,
  isLoading,
  error,
  className,
}: {
  paths: string[];
  files: { path: string; url: string }[];
  isLoading: boolean;
  error: unknown;
  className: string;
}) {
  const [open, setOpen] = useState<number | null>(null);
  // Each link travels with its own receipt.
  const urls = files.map((f) => f.url);
  const shownPaths = files.map((f) => f.path);
  if (error) return <ErrorLine error={error} />;
  return (
    <div className={className}>
      {isLoading
        ? paths.map((x) => (
            <div
              key={x}
              className="flex h-20 w-20 items-center justify-center rounded-lg bg-gray-100"
            >
              <ImageIcon className="h-5 w-5 text-gray-300" />
            </div>
          ))
        : urls.map((url, i) => (
            <button
              key={url}
              type="button"
              onClick={() => setOpen(i)}
              title={`إيصال ${i + 1}`}
            >
              {isPdfPath(shownPaths[i] ?? "") ? (
                <div className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:opacity-80">
                  <FileText className="h-7 w-7" />
                  <span className="text-xs font-semibold">PDF</span>
                </div>
              ) : (
                <img
                  src={url}
                  alt={`إيصال ${i + 1}`}
                  className="h-20 w-20 rounded-lg border border-gray-200 object-cover hover:opacity-80"
                />
              )}
            </button>
          ))}
      {!isLoading && files.length < paths.length && (
        <p className="w-full text-xs text-amber-700">
          تعذّر تحميل {paths.length - files.length} من الإيصالات.
        </p>
      )}
      {open !== null && urls[open] && (
        <Lightbox
          urls={urls}
          paths={shownPaths}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

/** A receipt full screen: ✕ / Esc / click outside closes, arrows move between photos. */
function Lightbox({
  urls,
  paths,
  index,
  onIndex,
  onClose,
}: {
  urls: string[];
  paths: string[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const many = urls.length > 1;
  const prev = () => onIndex((index - 1 + urls.length) % urls.length);
  const next = () => onIndex((index + 1) % urls.length);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (many && e.key === "ArrowLeft") next();
      else if (many && e.key === "ArrowRight") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-6"
      onClick={(e) => {
        // A portal still bubbles to whatever holds the thumbnails.
        e.stopPropagation();
        onClose();
      }}
      dir="rtl"
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute left-5 top-5 rounded-full bg-white/15 p-2 text-white hover:bg-white/30"
        aria-label="إغلاق"
      >
        <X className="h-6 w-6" />
      </button>
      <a
        href={urls[index]}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="absolute right-5 top-5 rounded-full bg-white/15 px-3 py-2 text-sm text-white hover:bg-white/30"
      >
        فتح في نافذة جديدة
      </a>
      {many && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              prev();
            }}
            className="absolute right-5 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2 text-white hover:bg-white/30"
            aria-label="السابق"
          >
            <ChevronRight className="h-7 w-7" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              next();
            }}
            className="absolute left-5 top-1/2 -translate-y-1/2 rounded-full bg-white/15 p-2 text-white hover:bg-white/30"
            aria-label="التالي"
          >
            <ChevronLeft className="h-7 w-7" />
          </button>
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-white/15 px-3 py-1 text-sm text-white">
            {index + 1} / {urls.length}
          </div>
        </>
      )}
      {isPdfPath(paths[index] ?? "") ? (
        <iframe
          src={urls[index]}
          title={`إيصال ${index + 1}`}
          onClick={(e) => e.stopPropagation()}
          className="h-[85vh] w-[min(900px,85vw)] rounded-lg bg-white shadow-2xl"
        />
      ) : (
        <img
          src={urls[index]}
          alt={`إيصال ${index + 1}`}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
        />
      )}
    </div>,
    document.body,
  );
}
