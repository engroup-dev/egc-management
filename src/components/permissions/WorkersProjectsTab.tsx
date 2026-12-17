import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { supabase } from "../../lib/supabaseClient";
import { API_ENABLED } from "../../lib/apiClient";
import { apiRpcResult } from "../../lib/apiRpc";

// RPCs from 20261205100000_workers_projects_choice.sql (not in the generated types yet)
const db = supabase as unknown as {
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

interface WorkersProject {
  project_id: string;
  name: string;
  status: string;
  on: boolean;
  engineers: string | null;
  last_day: string | null;
}

const QUERY_KEY = ["workers-projects"];

export default function WorkersProjectsTab() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading, error: loadError } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const { data, error } = API_ENABLED
        ? await apiRpcResult<WorkersProject[]>("workers_projects_list")
        : await db.rpc("workers_projects_list");
      if (error) throw new Error(error.message);
      return (data ?? []) as WorkersProject[];
    },
  });

  const setOn = useMutation({
    mutationFn: async (changes: { id: string; on: boolean }[]) => {
      for (const c of changes) {
        const args = { p_project_id: c.id, p_on: c.on };
        const { error } = API_ENABLED
          ? await apiRpcResult("set_workers_project", args)
          : await db.rpc("set_workers_project", args);
        if (error) throw new Error(error.message);
      }
    },
    onMutate: async (changes) => {
      setError(null);
      await qc.cancelQueries({ queryKey: QUERY_KEY });
      const prev = qc.getQueryData<WorkersProject[]>(QUERY_KEY);
      const byId = new Map(changes.map((c) => [c.id, c.on]));
      qc.setQueryData<WorkersProject[]>(QUERY_KEY, (old) =>
        (old ?? []).map((p) =>
          ({ ...p, on: byId.get(p.project_id) ?? p.on })
        )
      );
      return { prev };
    },
    onError: (e, _changes, ctx) => {
      if (ctx?.prev) qc.setQueryData(QUERY_KEY, ctx.prev);
      setError(e instanceof Error ? e.message : "ما تحفظش التعديل");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  const projects = data ?? [];
  const shown = useMemo(() => {
    const q = search.trim();
    if (!q) return projects;
    return projects.filter(
      (p) => p.name.includes(q)
    );
  }, [projects, search]);

  const onCount = projects.filter((p) => p.on).length;

  if (isLoading) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-sm text-gray-500">
        جاري التحميل…
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        dir="rtl"
        className="bg-red-50 border border-red-200 rounded-xl p-5 text-sm text-red-700"
      >
        {(loadError as Error).message}
      </div>
    );
  }

  const onList = shown.filter((p) => p.on);
  const offList = shown.filter((p) => !p.on);

  const row = (p: WorkersProject) => (
    <div
      key={p.project_id}
      className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border ${
        p.on ? "bg-white border-gray-200" : "bg-gray-50 border-gray-200"
      }`}
    >
      <div className="min-w-0 flex items-center gap-2">
        <span
          className={`text-sm font-semibold truncate ${
            p.on ? "text-gray-900" : "text-gray-400"
          }`}
        >
          {p.name}
        </span>
        {p.status === "paused" && (
          <span className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">
            متوقف
          </span>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={p.on}
        aria-label={p.name}
        onClick={() => setOn.mutate([{ id: p.project_id, on: !p.on }])}
        className={`relative shrink-0 w-11 h-6 rounded-full transition-colors ${
          p.on ? "bg-green-500" : "bg-gray-300"
        }`}
      >
        <span
          className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
            p.on ? "right-[22px]" : "right-0.5"
          }`}
        />
      </button>
    </div>
  );

  return (
    <div dir="rtl" className="space-y-4">
      <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-4">
        <div>
          <h2 className="text-base font-bold text-gray-900">
            المشاريع اللي يتسجّل فيها عدد العمال
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            المشروع المطفي ما يظهرش في عدد العمال، لا عند المهندسين ولا عندك.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex-1 rounded-xl bg-green-50 px-4 py-3">
            <div className="text-2xl font-bold text-green-700">{onCount}</div>
            <div className="text-xs text-green-700">مشروع ظاهر</div>
          </div>
          <div className="flex-1 rounded-xl bg-gray-100 px-4 py-3">
            <div className="text-2xl font-bold text-gray-600">
              {projects.length - onCount}
            </div>
            <div className="text-xs text-gray-600">مشروع مطفي</div>
          </div>
        </div>

        <div className="relative">
          <Search
            size={15}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث عن مشروع"
            className="w-full pr-9 pl-3 py-2.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>

        {error && (
          <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {error}
          </div>
        )}
      </div>

      <section className="space-y-2">
        <h3 className="text-sm font-bold text-gray-700">
          ظاهرة ({onList.length})
        </h3>
        {onList.length === 0 ? (
          <div className="text-sm text-gray-400 px-1">ما فيش</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {onList.map(row)}
          </div>
        )}
      </section>

      {offList.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-bold text-gray-500">
            مطفية ({offList.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {offList.map(row)}
          </div>
        </section>
      )}
    </div>
  );
}
