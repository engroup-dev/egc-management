import { useRef, useState } from "react";
import { FileText, ImageIcon, Paperclip, X } from "lucide-react";
import Button from "../../ui/Button";
import type { MoneyFile } from "../../../hooks/finance/useMoney";
import {
  MAX_MONEY_FILES,
  MONEY_FILE_TYPES,
  pickFiles,
} from "../../../hooks/finance/moneyHelpers";

/** The entry's receipts: what is already stored, and what was just picked. */
export function MoneyFilesField({
  value,
  onChange,
  required,
  disabled,
}: {
  value: MoneyFile[];
  onChange: (files: MoneyFile[]) => void;
  required?: boolean;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const add = (list: FileList | null) => {
    const picked = pickFiles(value, Array.from(list ?? []));
    setProblem(picked.problem);
    onChange(picked.files);
  };

  return (
    <div className="space-y-1">
      <span className="block text-sm font-medium text-gray-700">
        {required ? "إيصال التحويل (مطلوب)" : "صورة (اختياري)"}
      </span>
      {value.length > 0 && (
        <ul className="space-y-1">
          {value.map((item, i) => {
            const name =
              "file" in item
                ? item.file.name
                : `ملف محفوظ ${i + 1} (${item.path.split(".").pop()?.toUpperCase()})`;
            const pdf = /\.pdf$/i.test("file" in item ? item.file.name : item.path);
            const Icon = pdf ? FileText : ImageIcon;
            return (
              <li
                key={"file" in item ? `${i}-${item.file.name}` : item.path}
                className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-1.5 text-sm"
              >
                <Icon className="h-4 w-4 shrink-0 text-gray-400" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setProblem(null);
                    onChange(value.filter((_, j) => j !== i));
                  }}
                  className="text-gray-400 hover:text-red-600 disabled:opacity-40"
                  aria-label={`إزالة ${name}`}
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={Object.keys(MONEY_FILE_TYPES).join(",")}
        onChange={(e) => {
          add(e.target.files);
          // So the same file can be picked again after removing it.
          e.target.value = "";
        }}
      />
      <Button
        type="button"
        variant="muted"
        size="sm"
        className="gap-1"
        disabled={disabled || value.length >= MAX_MONEY_FILES}
        onClick={() => input.current?.click()}
      >
        <Paperclip className="h-4 w-4" />
        إرفاق ملف
      </Button>
      <span className="block text-xs text-gray-500">
        JPEG أو PNG أو WebP أو PDF، حتى 10 م.ب للملف، و6 ملفات على الأكثر.
      </span>
      {problem && <p className="text-xs text-red-700">{problem}</p>}
    </div>
  );
}
