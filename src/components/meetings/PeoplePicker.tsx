import { useMemo, useState } from "react";
import { HardHat, Search, User, UserPlus, X } from "lucide-react";
import { useMeetingPeople, type PersonRef } from "../../hooks/meetings/useMeetings";
import { roleLabel } from "../../utils/roles";

/** A chosen invitee, with what the list shows for it. */
export interface PickedPerson {
  key: string; // u:<id> | c:<id> | o:<name>
  ref: PersonRef;
  name: string;
  sub: string | null;
}

export const personKey = (r: PersonRef): string =>
  "user_id" in r ? `u:${r.user_id}` : "contractor_id" in r ? `c:${r.contractor_id}` : `o:${r.other_name}`;

/**
 * One search box for engineers, employees and contractors, each with how
 * many projects they are on; anyone else (a client…) is typed as «أخرى».
 */
export default function PeoplePicker({
  value,
  onChange,
}: {
  value: PickedPerson[];
  onChange: (next: PickedPerson[]) => void;
}) {
  const { data: people = [], isLoading } = useMeetingPeople();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const chosen = useMemo(() => new Set(value.map((p) => p.key)), [value]);

  const matches = useMemo(() => {
    const t = q.trim();
    return people
      .filter((p) => !chosen.has(`${p.kind === "user" ? "u" : "c"}:${p.id}`))
      .filter((p) => !t || p.name.includes(t) || (p.role ?? "").includes(t) || roleLabel(p.role).includes(t))
      .slice(0, 40);
  }, [people, q, chosen]);

  const add = (p: PickedPerson) => {
    onChange([...value, p]);
    setQ("");
  };

  const addOther = () => {
    const name = q.trim();
    if (!name) return;
    const ref = { other_name: name };
    if (chosen.has(personKey(ref))) return;
    add({ key: personKey(ref), ref, name, sub: "أخرى" });
  };

  return (
    <div>
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {value.map((p) => (
            <span
              key={p.key}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 py-1 pl-1.5 pr-3 text-xs font-semibold text-slate-700"
            >
              {p.name}
              {p.sub && <span className="font-normal text-slate-400">· {p.sub}</span>}
              <button
                type="button"
                onClick={() => onChange(value.filter((x) => x.key !== p.key))}
                className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                aria-label={`إزالة ${p.name}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="relative">
        <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/10">
          <Search className="h-4 w-4 shrink-0 text-gray-400" />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (matches[0]) {
                  const p = matches[0];
                  const ref = p.kind === "user" ? { user_id: p.id } : { contractor_id: p.id };
                  add({ key: personKey(ref), ref, name: p.name, sub: roleLabel(p.role) });
                } else addOther();
              }
            }}
            placeholder={isLoading ? "جارٍ التحميل..." : "ابحث عن مهندس أو موظف أو مقاول..."}
            className="w-full bg-transparent text-sm outline-none placeholder:text-gray-400"
          />
        </div>

        {open && (q.trim() || matches.length > 0) && (
          <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg">
            {matches.map((p) => {
              const ref = p.kind === "user" ? { user_id: p.id } : { contractor_id: p.id };
              return (
                <button
                  key={`${p.kind}:${p.id}`}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => add({ key: personKey(ref), ref, name: p.name, sub: roleLabel(p.role) })}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-right hover:bg-slate-50"
                >
                  {p.kind === "contractor" ? (
                    <HardHat className="h-4 w-4 shrink-0 text-amber-500" />
                  ) : (
                    <User className="h-4 w-4 shrink-0 text-slate-400" />
                  )}
                  <span className="flex-1 truncate text-sm font-medium text-slate-800">{p.name}</span>
                  {p.role && <span className="shrink-0 text-xs text-slate-400">{roleLabel(p.role)}</span>}
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      p.projects > 1 ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-500"
                    }`}
                    title="عدد المشاريع"
                  >
                    {p.projects} {p.projects === 1 ? "مشروع" : "مشاريع"}
                  </span>
                </button>
              );
            })}
            {q.trim() && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={addOther}
                className="flex w-full items-center gap-2 rounded-md border-t border-gray-100 px-2.5 py-2 text-right text-sm text-primary hover:bg-primary-superLight/30"
              >
                <UserPlus className="h-4 w-4 shrink-0" />
                إضافة «{q.trim()}» كشخص آخر (زبون أو ضيف)
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
