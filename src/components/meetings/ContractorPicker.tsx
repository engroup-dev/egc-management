import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, HardHat, Loader2, Plus, Search, X } from "lucide-react";
import { useCreateQuickContractor, useMeetingPeople } from "../../hooks/meetings/useMeetings";

// The contractor of a planned task: every active contractor in the system,
// with search; the project's own (with an agreement on it) come first. None
// means the engineer picks one in the app. One that is not in the system can
// be added here (name + phone) and stays a permanent contractor.
// The list opens in a fixed layer so a scrolling table does not clip it.

export default function ContractorPicker({
  value,
  onChange,
  projectContractorIds,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  projectContractorIds: string[];
}) {
  const { data: people = [] } = useMeetingPeople();
  const create = useCreateQuickContractor();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [phone, setPhone] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLDivElement>(null);

  const ours = useMemo(() => new Set(projectContractorIds), [projectContractorIds]);
  const contractors = useMemo(
    () =>
      people
        .filter((p) => p.kind === "contractor")
        .sort((a, b) => Number(ours.has(b.id)) - Number(ours.has(a.id)) || a.name.localeCompare(b.name, "ar")),
    [people, ours],
  );
  const matches = useMemo(() => {
    const t = q.trim();
    return t ? contractors.filter((c) => c.name.includes(t)) : contractors;
  }, [contractors, q]);
  const selected = contractors.find((c) => c.id === value);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const width = Math.max(r.width, 280);
    setPos({ top: r.bottom + 4, left: Math.max(8, r.right - width), width });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e.type === "mousedown" && (layer.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node)))
        return;
      setOpen(false);
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  const reset = () => {
    setQ("");
    setAdding(false);
    setPhone("");
    setErr(null);
  };
  const pick = (id: string | null) => {
    onChange(id);
    setOpen(false);
    reset();
  };
  const save = async () => {
    if (q.trim().length < 2) return setErr("اكتب اسم المقاول");
    if (phone.replace(/[^0-9+]/g, "").length < 9) return setErr("اكتب رقم هاتف صحيح");
    setErr(null);
    try {
      const id = await create.mutateAsync({ name: q, phone });
      pick(id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "تعذّر إضافة المقاول");
    }
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-right text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/10"
      >
        <span className={`flex-1 truncate ${selected ? "text-slate-900" : "text-slate-400"}`}>
          {selected?.name ?? "يحدده المهندس"}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {open && pos && (
        <div
          ref={layer}
          dir="rtl"
          style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width }}
          className="z-[60] rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 px-2 py-1.5">
            <Search className="h-4 w-4 shrink-0 text-slate-400" />
            <input
              autoFocus
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setAdding(false);
              }}
              placeholder="ابحث عن مقاول..."
              className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
            />
          </div>

          <div className="max-h-64 overflow-y-auto py-1">
            {value && (
              <button
                type="button"
                onClick={() => pick(null)}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-right text-sm text-slate-500 hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
                يحدده المهندس
              </button>
            )}
            {matches.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => pick(c.id)}
                className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-right text-sm hover:bg-slate-50 ${
                  c.id === value ? "font-semibold text-primary" : "text-slate-800"
                }`}
              >
                <HardHat className="h-4 w-4 shrink-0 text-amber-500" />
                <span className="flex-1 truncate">{c.name}</span>
                {ours.has(c.id) && (
                  <span className="shrink-0 rounded-full bg-primary-superLight/60 px-2 py-0.5 text-[10px] font-bold text-primary">
                    في المشروع
                  </span>
                )}
              </button>
            ))}
            {matches.length === 0 && !q.trim() && (
              <p className="px-2.5 py-2 text-xs text-slate-400">لا يوجد مقاولون.</p>
            )}
          </div>

          {q.trim() && (
            <div className="border-t border-slate-100 p-1.5">
              {!adding ? (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-right text-sm font-semibold text-primary hover:bg-primary-superLight/30"
                >
                  <Plus className="h-4 w-4" />
                  إضافة «{q.trim()}» كمقاول جديد
                </button>
              ) : (
                <div className="space-y-1.5 p-1">
                  <p className="text-xs text-slate-500">
                    مقاول جديد: <span className="font-bold text-slate-800">{q.trim()}</span>
                  </p>
                  <div className="flex gap-1.5">
                    <input
                      autoFocus
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && save()}
                      inputMode="tel"
                      placeholder="رقم الهاتف"
                      className="min-w-0 flex-1 rounded-md border border-slate-200 px-2 py-1 text-sm outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={save}
                      disabled={create.isPending}
                      className="flex items-center gap-1 rounded-md bg-primary px-3 py-1 text-sm font-bold text-white disabled:opacity-60"
                    >
                      {create.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      حفظ
                    </button>
                  </div>
                  {err && <p className="text-xs text-rose-600">{err}</p>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
