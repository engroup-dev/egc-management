import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";
import { projectsListQueryOptions } from "../../hooks/useProjects";

/**
 * Pick the projects a meeting discusses (active and paused ones first).
 * `members` is how many people are registered on each project.
 */
export default function ProjectsPicker({
  value,
  onChange,
  members,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  members?: Map<string, number>;
}) {
  const { data: projects = [], isPending } = useQuery(projectsListQueryOptions());
  const [q, setQ] = useState("");
  const chosen = useMemo(() => new Set(value), [value]);

  const list = useMemo(() => {
    const t = q.trim();
    const rank = (s: string | null | undefined) => (s === "active" ? 0 : s === "paused" ? 1 : 2);
    return [...projects]
      .filter((p) => !t || p.name.includes(t) || (p.code ?? "").includes(t))
      .sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)) || rank(a.status) - rank(b.status));
  }, [projects, q, chosen]);

  const toggle = (id: string) =>
    onChange(chosen.has(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <div className="rounded-lg border border-gray-200">
      <div className="flex items-center gap-2 border-b border-gray-100 px-3 py-2">
        <Search className="h-4 w-4 shrink-0 text-gray-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="ابحث بالاسم أو الكود..."
          className="w-full bg-transparent text-sm outline-none placeholder:text-gray-400"
        />
        {value.length > 0 && (
          <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-white">
            {value.length}
          </span>
        )}
      </div>
      <div className="max-h-64 overflow-y-auto p-1">
        {isPending && <div className="p-3 text-center text-xs text-gray-400">جارٍ التحميل...</div>}
        {list.map((p) => {
          const on = chosen.has(p.id);
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => toggle(p.id)}
              className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-right text-sm ${
                on ? "bg-primary-superLight/50 font-semibold text-primary" : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                  on ? "border-primary bg-primary text-white" : "border-gray-300"
                }`}
              >
                {on && <Check className="h-3 w-3" />}
              </span>
              <span className="flex-1 truncate">{p.name}</span>
              {!!members?.get(p.id) && (
                <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-500">
                  {members.get(p.id)} شخص
                </span>
              )}
              {p.code && <span className="shrink-0 text-[11px] text-slate-400">#{p.code}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
