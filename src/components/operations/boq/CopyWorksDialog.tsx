import { useMemo, useState } from "react";
import { Copy } from "lucide-react";
import Dialog from "../../ui/Dialog";
import Button from "../../ui/Button";
import { useAuth } from "../../../hooks/useAuth";
import { useProjects } from "../../../hooks/useProjects";
import { useTypes } from "../../../hooks/operations/boq/useTypes";
import { useZones, Zone } from "../../../hooks/operations/boq/useZones";
import { useCopyWorks, useTypeWorks } from "../../../hooks/operations/boq/useWorks";
import { WorkFull } from "../../../hooks/operations/boq/types";

// "نسخ من أعمال سابقة": pick a project (this one by default) and one of its
// BOQ types, tick works, and they are copied — with all their items,
// quantities and (optionally) prices — into this zone of this type.

type Props = {
  projectId: string;
  typeId: string;
  zone: Zone | null;
  siblings: { sort_order: number }[];
  onClose: () => void;
  onDone: () => void;
};

const selectClass =
  "w-full px-3 py-2 border border-gray-200 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500";

export default function CopyWorksDialog(props: Props) {
  if (!props.zone) return null;
  return <Body {...props} zone={props.zone} />;
}

function Body({ projectId, typeId, zone, siblings, onClose, onDone }: Props & { zone: Zone }) {
  const { user } = useAuth();
  const { projects } = useProjects();
  const [sourceProjectId, setSourceProjectId] = useState(projectId);
  const { types } = useTypes(sourceProjectId);
  const sourceTypes = types.filter((t) => t.id !== typeId);
  const [sourceTypeId, setSourceTypeId] = useState("");
  const { works, loading } = useTypeWorks(sourceTypeId);
  const { zones } = useZones(sourceProjectId);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [withPrices, setWithPrices] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { copyWorks, loading: copying } = useCopyWorks();

  // the source works grouped by their zone, in order
  const groups = useMemo(() => {
    const byZone = new Map<string, WorkFull[]>();
    [...works]
      .sort((a, b) => a.sort_order - b.sort_order)
      .forEach((w) => byZone.set(w.zone_id, [...(byZone.get(w.zone_id) ?? []), w]));
    return [...byZone.entries()]
      .map(([zoneId, ws]) => {
        const z = zones.find((x) => x.id === zoneId);
        return { zoneId, name: z?.name ?? "", order: z?.sort_order ?? 0, works: ws };
      })
      .sort((a, b) => a.order - b.order);
  }, [works, zones]);

  const pickedWorks = groups.flatMap((g) => g.works).filter((w) => picked.has(w.id));
  const pickedItems = pickedWorks.reduce((n, w) => n + w.items.length, 0);
  const allPicked = works.length > 0 && picked.size === works.length;

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async () => {
    setError(null);
    const { error } = await copyWorks({
      typeId,
      zoneId: zone.id,
      works: pickedWorks,
      siblings,
      withPrices,
      createdBy: user?.id ?? "",
    });
    if (error) {
      setError(error.message);
      return;
    }
    onDone();
  };

  return (
    <Dialog isOpen onClose={onClose}>
      <div dir="rtl" className="space-y-4 max-h-[80vh] overflow-y-auto px-1 min-w-[min(620px,90vw)]">
        <div>
          <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
            <Copy size={20} />
            نسخ من أعمال سابقة
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            الأعمال اللي تختارها تنسخ ببنودها في منطقة <strong>{zone.name}</strong>.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-700">المشروع</label>
            <select
              className={selectClass}
              value={sourceProjectId}
              onChange={(e) => {
                setSourceProjectId(e.target.value);
                setSourceTypeId("");
                setPicked(new Set());
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.id === projectId ? " (هذا المشروع)" : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-700">النوع</label>
            <select
              className={selectClass}
              value={sourceTypeId}
              onChange={(e) => {
                setSourceTypeId(e.target.value);
                setPicked(new Set());
              }}
            >
              <option value="">اختار النوع</option>
              {sourceTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — v{t.version}
                </option>
              ))}
            </select>
          </div>
        </div>

        {sourceTypeId &&
          (loading ? (
            <div className="py-8 text-center text-sm text-gray-500">جاري التحميل…</div>
          ) : works.length === 0 ? (
            <div className="py-8 text-center text-sm text-gray-500">النوع هذا ما فيه أعمال</div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-gray-700">الأعمال</span>
                <button
                  type="button"
                  className="text-xs font-semibold text-blue-700 hover:underline"
                  onClick={() => setPicked(allPicked ? new Set() : new Set(works.map((w) => w.id)))}
                >
                  {allPicked ? "إلغاء الكل" : "تحديد الكل"}
                </button>
              </div>
              <div className="border rounded-lg divide-y max-h-[40vh] overflow-y-auto">
                {groups.map((g) => (
                  <div key={g.zoneId}>
                    {groups.length > 1 && (
                      <div className="px-3 py-1.5 bg-gray-50 text-xs font-semibold text-gray-600">{g.name}</div>
                    )}
                    {g.works.map((w) => (
                      <label
                        key={w.id}
                        className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-blue-50/40"
                      >
                        <input
                          type="checkbox"
                          className="w-4 h-4 accent-blue-600"
                          checked={picked.has(w.id)}
                          onChange={() => toggle(w.id)}
                        />
                        <span className="flex-1 text-sm text-gray-900">{w.name}</span>
                        <span className="text-xs text-gray-400">{w.items.length} بند</span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  className="w-4 h-4 accent-blue-600"
                  checked={withPrices}
                  onChange={(e) => setWithPrices(e.target.checked)}
                />
                انسخ الأسعار كلهن
              </label>
            </div>
          ))}

        {error && (
          <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button onClick={submit} disabled={pickedWorks.length === 0 || copying} loading={copying}>
            {pickedWorks.length > 0 ? `نسخ ${pickedWorks.length} عمل (${pickedItems} بند)` : "نسخ"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
