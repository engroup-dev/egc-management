import { ReactNode, useEffect, useRef, useState } from "react";
import { cellCopyText } from "./cellCopyText";

// One table cell's content plus a small "نسخ" button that appears on hover
// (or keyboard focus) and copies what the cell displays: the formatted
// amount, the name, the status label. Used by GenericTable's
// `copyableCells`.
export default function CopyableCell({ children }: { children: ReactNode }) {
  const contentRef = useRef<HTMLDivElement>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // The text only exists once the cell has rendered, so read it from the
  // DOM after each render. Same value → no state change → no re-render.
  useEffect(() => {
    const next = cellCopyText(contentRef.current?.innerText);
    setText((prev) => (prev === next ? prev : next));
  });

  useEffect(
    () => () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    [],
  );

  const copy = async (e: React.MouseEvent) => {
    // Rows open the project on click; copying must not.
    e.stopPropagation();
    const value = cellCopyText(contentRef.current?.innerText);
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Older Electron builds can refuse the async clipboard.
      const area = document.createElement("textarea");
      area.value = value;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      document.body.removeChild(area);
    }
    setCopied(true);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="group relative">
      <div ref={contentRef}>{children}</div>
      {text && (
        <button
          type="button"
          onClick={copy}
          aria-label={`نسخ: ${text}`}
          title="نسخ"
          className={`absolute left-0 top-1/2 -translate-y-1/2 rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[11px] font-medium shadow-sm transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 group-hover:opacity-100 focus-visible:opacity-100 ${
            copied ? "opacity-100 text-green-700" : "opacity-0 text-gray-600 hover:text-blue-700"
          }`}
        >
          {copied ? "تم" : "نسخ"}
        </button>
      )}
    </div>
  );
}
