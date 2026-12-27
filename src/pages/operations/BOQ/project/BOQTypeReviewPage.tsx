import React, { useState } from "react";
import { Plus, Trash } from "lucide-react";
import { useParams } from "react-router-dom";
import LoadingPage from "../../../../components/ui/LoadingPage";
import ErrorPage from "../../../../components/ui/errorPage";
import ConfirmDialog from "../../../../components/ui/ConfirmDialog";
import Button from "../../../../components/ui/Button";
import BOQPDFDialogButton from "../../../../components/operations/boq/BOQPDFDialogButton";
import { useProject } from "../../../../hooks/useProjects";

import {
  ItemRow,
  TemplateWorkFull,
  WorkFull,
} from "../../../../hooks/operations/boq/types";
import {
  useCreateWork,
  useCreateWorkFromTemplate,
  useDeleteWork,
  useDeleteWorks,
  useTypeWorks,
  useUpdateWork,
} from "../../../../hooks/operations/boq/useWorks";
import {
  useBulkCreateItems,
  useBulkUpdateQuantities,
  useCreateItem,
  useDeleteItem,
  useDeleteItems,
  useUpdateItem,
} from "../../../../hooks/operations/boq/useItems";
import { useZones, Zone } from "../../../../hooks/operations/boq/useZones";
import { useTypes } from "../../../../hooks/operations/boq/useTypes";
import { useLockedTypes } from "../../../../hooks/operations/boq/useLockedTypes";
import { useReorder } from "../../../../hooks/operations/boq/useReorder";
import { computeNextSortOrder } from "../../../../hooks/operations/boq/sortOrder";

import BOQTree, {
  BOQSelection,
  ItemEditUpdate,
} from "../../../../components/operations/boq/BOQTree";
import {
  BOQLockCheckFailed,
  BOQLockedNotice,
} from "../../../../components/operations/boq/BOQLockNotice";
import WorkFormDialog from "../../../../components/operations/boq/WorkFormDialog";
import CopyWorksDialog from "../../../../components/operations/boq/CopyWorksDialog";
import ItemFormDialog, {
  TemplateItemSelection,
} from "../../../../components/operations/boq/ItemFormDialog";
import { WorkFormValues } from "../../../../types/schema/boq/work.schema";
import { ItemFormValues } from "../../../../types/schema/boq/item.schema";

type WorkDialogState =
  | { mode: "create"; zone: Zone | null }
  | { mode: "edit"; work: WorkFull }
  | null;

type ItemDialogState =
  | { mode: "create"; work: WorkFull }
  | { mode: "edit"; work: WorkFull; item: ItemRow }
  | null;

type DeleteState =
  | { kind: "work"; work: WorkFull }
  | { kind: "item"; work: WorkFull; item: ItemRow }
  | { kind: "selection"; workIds: string[]; itemIds: string[]; itemsInWorks: number }
  | null;

const BOQTypeReviewPage = () => {
  const { projectId, typeId } = useParams<{
    projectId: string;
    typeId: string;
  }>();

  const {
    works,
    setWorks,
    loading,
    error,
    refetch: refetchWorks,
  } = useTypeWorks(typeId ?? "");
  const locks = useLockedTypes(projectId ?? "");
  const readOnly = !locks.canEdit(typeId ?? "");
  // After every save: a refused one may mean the type was just locked.
  const refetch = () => {
    refetchWorks();
    locks.refetch();
  };
  const { types } = useTypes(projectId ?? "");
  const { zones } = useZones(projectId ?? "");
  const { project } = useProject(projectId ?? "");

  const { createWork, loading: savingWork } = useCreateWork();
  const { createWorkFromTemplate, loading: savingWorkFromTemplate } =
    useCreateWorkFromTemplate();
  const { updateWork } = useUpdateWork();
  const { deleteWork, loading: deletingWork } = useDeleteWork();
  const { reorder: reorderWorks } = useReorder("works");

  const { createItem, loading: savingItem } = useCreateItem();
  const { bulkCreateItems, loading: savingItemsFromTemplate } =
    useBulkCreateItems();
  const { updateItem } = useUpdateItem();
  const { deleteItem, loading: deletingItem } = useDeleteItem();
  const { deleteItems, loading: deletingItems } = useDeleteItems();
  const { deleteWorks, loading: deletingWorks } = useDeleteWorks();
  const emptySelection = (): BOQSelection => ({ works: new Set(), items: new Set() });
  const [selection, setSelection] = useState<BOQSelection>(emptySelection);
  const flip = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };
  const toggleWork = (id: string) => setSelection((s) => ({ ...s, works: flip(s.works, id) }));
  const toggleItem = (id: string) => setSelection((s) => ({ ...s, items: flip(s.items, id) }));
  const { reorder: reorderItems } = useReorder("items");
  const { bulkUpdateQuantities, loading: savingQuantities } =
    useBulkUpdateQuantities();

  const [workDialog, setWorkDialog] = useState<WorkDialogState>(null);
  const [itemDialog, setItemDialog] = useState<ItemDialogState>(null);
  const [deleteState, setDeleteState] = useState<DeleteState>(null);
  const [copyZone, setCopyZone] = useState<Zone | null>(null);

  if (!projectId || !typeId) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <p className="text-gray-600">لا يوجد مشروع أو نوع محدد</p>
      </div>
    );
  }

  if ((loading && works.length === 0) || locks.loading) {
    return <LoadingPage label="جاري تحميل جدول الكميات..." />;
  }
  if (error) {
    return (
      <ErrorPage
        label="حدث خطأ أثناء تحميل جدول الكميات"
        error={error.message}
      />
    );
  }

  const currentType = types.find((t) => t.id === typeId);
  const typeName = currentType?.name ?? "";

  const zonesInUse = zones.filter((zone) =>
    works.some((w) => w.zone_id === zone.id),
  );

  const handleWorkSubmit = async (values: WorkFormValues, zoneId: string) => {
    if (!workDialog) return;
    if (workDialog.mode === "create") {
      const siblings = works.filter((w) => w.zone_id === zoneId);
      await createWork(typeId, zoneId, values, siblings);
    } else {
      await updateWork(workDialog.work.id, values);
    }
    setWorkDialog(null);
    refetch();
  };

  const handleItemSubmit = async (values: ItemFormValues) => {
    if (!itemDialog) return;
    if (itemDialog.mode === "create") {
      await createItem(itemDialog.work.id, values, itemDialog.work.items);
    } else {
      await updateItem(itemDialog.item.id, values);
    }
    setItemDialog(null);
    refetch();
  };

  const handleWorkSubmitFromTemplate = async (
    templateWork: TemplateWorkFull,
    zoneId: string,
  ) => {
    if (!workDialog || workDialog.mode !== "create") return;
    const siblings = works.filter((w) => w.zone_id === zoneId);
    await createWorkFromTemplate(typeId, zoneId, templateWork, siblings);
    setWorkDialog(null);
    refetch();
  };

  const handleItemSubmitFromTemplate = async (
    items: TemplateItemSelection[],
  ) => {
    if (!itemDialog || itemDialog.mode !== "create") return;
    let nextSortOrder = computeNextSortOrder(itemDialog.work.items);
    await bulkCreateItems(
      itemDialog.work.id,
      items.map((item) => ({ ...item, sort_order: nextSortOrder++ })),
    );
    setItemDialog(null);
    refetch();
  };

  const handleReorderWorks = (zone: Zone, reordered: WorkFull[]) => {
    reorderWorks(
      reordered,
      (w) => ({
        id: w.id,
        type_id: w.type_id,
        zone_id: w.zone_id,
        name: w.name,
        sort_order: w.sort_order,
        template_work_id: w.template_work_id,
      }),
      (withNewOrder) => {
        setWorks((prev) => [
          ...prev.filter((w) => w.zone_id !== zone.id),
          ...withNewOrder,
        ]);
      },
      refetch,
    );
  };

  const handleReorderItems = (work: WorkFull, reordered: ItemRow[]) => {
    reorderItems(
      reordered,
      (i) => ({
        id: i.id,
        work_id: work.id,
        name: i.name,
        unit: i.unit,
        sort_order: i.sort_order,
        created_by: i.created_by,
      }),
      (withNewOrder) => {
        setWorks((prev) =>
          prev.map((w) =>
            w.id === work.id ? { ...w, items: withNewOrder } : w,
          ),
        );
      },
      refetch,
    );
  };

  const handleSaveQuantities = async (
    work: WorkFull,
    updates: ItemEditUpdate[],
  ) => {
    const updateById = new Map(updates.map((u) => [u.id, u]));
    const nextItems = work.items.map((item) => {
      const update = updateById.get(item.id);
      if (!update) return item;
      return {
        ...item,
        ...(update.quantity !== undefined
          ? { quantity: update.quantity, quantity_formula: update.quantity_formula ?? null }
          : {}),
        ...(update.unit_price !== undefined
          ? { unit_price: update.unit_price }
          : {}),
      };
    });
    setWorks((prev) =>
      prev.map((w) => (w.id === work.id ? { ...w, items: nextItems } : w)),
    );

    const changedItems = nextItems.filter((item) => updateById.has(item.id));
    const { error } = await bulkUpdateQuantities(work.id, changedItems);
    if (error) refetch();
  };

  const deleteMessage = (): string | undefined => {
    if (!deleteState) return undefined;
    switch (deleteState.kind) {
      case "work": {
        const itemCount = deleteState.work.items.length;
        return `سيتم حذف ${itemCount} بند ضمن هذا العمل. هل أنت متأكد؟`;
      }
      case "item":
        return "هل تريد حذف هذا البند؟";
      case "selection": {
        const parts: string[] = [];
        if (deleteState.workIds.length > 0)
          parts.push(`${deleteState.workIds.length} عمل ببنوده (${deleteState.itemsInWorks} بند)`);
        if (deleteState.itemIds.length > 0) parts.push(`${deleteState.itemIds.length} بند`);
        return `سيتم حذف ${parts.join(" و ")}. هل أنت متأكد؟`;
      }
      default:
        return undefined;
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteState) return;

    if (deleteState.kind === "work") {
      await deleteWork(deleteState.work);
      setDeleteState(null);
      refetch();
      return;
    }
    if (deleteState.kind === "item") {
      await deleteItem(deleteState.item.id);
      setSelection((s) => {
        const items = new Set(s.items);
        items.delete(deleteState.item.id);
        return { ...s, items };
      });
      setDeleteState(null);
      refetch();
      return;
    }
    if (deleteState.kind === "selection") {
      const a = await deleteItems(deleteState.itemIds);
      const b = a.error ? a : await deleteWorks(deleteState.workIds);
      if (!b.error) setSelection(emptySelection());
      setDeleteState(null);
      refetch();
      return;
    }
  };

  const isDeleting = deletingWork || deletingItem || deletingItems || deletingWorks;
  // what is ticked and still on the page; items inside a ticked work go with it
  const selWorks = works.filter((w) => selection.works.has(w.id));
  const selItemIds = works
    .filter((w) => !selection.works.has(w.id))
    .flatMap((w) => w.items.filter((i) => selection.items.has(i.id)).map((i) => i.id));
  const itemsInSelWorks = selWorks.reduce((n, w) => n + w.items.length, 0);
  const selCount = selWorks.length + selItemIds.length;
  const selLabel = [
    selWorks.length > 0 ? `${selWorks.length} عمل (${itemsInSelWorks} بند)` : "",
    selItemIds.length > 0 ? `${selItemIds.length} بند` : "",
  ]
    .filter(Boolean)
    .join(" + ");

  return (
    <div className="p-4">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-bold">
            {typeName} — v{currentType?.version ?? 0}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {!readOnly && (
            <Button
              size="sm"
              variant="primary-light"
              className="gap-1"
              onClick={() => setWorkDialog({ mode: "create", zone: null })}
            >
              <Plus className="w-3.5 h-3.5" />
              عمل جديد
            </Button>
          )}
          {project && currentType && (
            <BOQPDFDialogButton
              project={project}
              currentType={currentType}
              allTypes={types}
              works={works}
              zones={zones}
            />
          )}
        </div>
      </div>

      {locks.isLocked(typeId) && <BOQLockedNotice />}
      {locks.failed && <BOQLockCheckFailed onRetry={() => locks.refetch()} />}

      {!readOnly && selCount > 0 && (
        <div className="sticky top-2 z-20 mb-3 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 shadow-sm">
          <span className="text-sm font-semibold text-red-800">
            محدد: {selLabel}
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setSelection(emptySelection())}>
              إلغاء التحديد
            </Button>
            <Button
              size="sm"
              variant="error"
              className="gap-1"
              onClick={() =>
                setDeleteState({
                  kind: "selection",
                  workIds: selWorks.map((w) => w.id),
                  itemIds: selItemIds,
                  itemsInWorks: itemsInSelWorks,
                })
              }
            >
              <Trash className="w-3.5 h-3.5" />
              مسح المحدد
            </Button>
          </div>
        </div>
      )}

      <BOQTree
        readOnly={readOnly}
        selection={selection}
        onToggleWork={toggleWork}
        onToggleItem={toggleItem}
        zones={zonesInUse}
        works={works}
        onAddWork={(zone) => setWorkDialog({ mode: "create", zone })}
        onCopyWorks={setCopyZone}
        onEditWork={(work) => setWorkDialog({ mode: "edit", work })}
        onDeleteWork={(work) => setDeleteState({ kind: "work", work })}
        onReorderWorks={handleReorderWorks}
        onAddItem={(work) => setItemDialog({ mode: "create", work })}
        onEditItem={(work, item) => setItemDialog({ mode: "edit", work, item })}
        onDeleteItem={(work, item) => setDeleteState({ kind: "item", work, item })}
        onReorderItems={handleReorderItems}
        onSaveQuantities={handleSaveQuantities}
        savingQuantities={savingQuantities}
      />

      {!readOnly && copyZone && (
        <CopyWorksDialog
          projectId={projectId}
          typeId={typeId}
          zone={copyZone}
          siblings={works.filter((w) => w.zone_id === copyZone.id)}
          onClose={() => setCopyZone(null)}
          onDone={() => {
            setCopyZone(null);
            refetch();
          }}
        />
      )}

      {!readOnly && workDialog !== null && (
        <WorkFormDialog
          isOpen={workDialog !== null}
          onClose={() => setWorkDialog(null)}
          onSubmit={handleWorkSubmit}
          onSubmitFromTemplate={handleWorkSubmitFromTemplate}
          loading={savingWork || savingWorkFromTemplate}
          templateTypeId={currentType?.template_type_id}
          zones={zones}
          zone={workDialog?.mode === "create" ? workDialog.zone : null}
          defaultValues={
            workDialog?.mode === "edit"
              ? { name: workDialog.work.name }
              : undefined
          }
        />
      )}

      {!readOnly && itemDialog !== null && (
        <ItemFormDialog
          isOpen={itemDialog !== null}
          onClose={() => setItemDialog(null)}
          onSubmit={handleItemSubmit}
          onSubmitFromTemplate={handleItemSubmitFromTemplate}
          loading={savingItem || savingItemsFromTemplate}
          templateWorkId={
            itemDialog?.mode === "create"
              ? itemDialog.work.template_work_id
              : null
          }
          defaultValues={
            itemDialog?.mode === "edit"
              ? {
                  name: itemDialog.item.name,
                  unit: itemDialog.item.unit,
                  quantity: itemDialog.item.quantity,
                  unit_price: itemDialog.item.unit_price,
                }
              : undefined
          }
        />
      )}

      <ConfirmDialog
        open={!readOnly && deleteState !== null}
        onCancel={() => setDeleteState(null)}
        onConfirm={handleConfirmDelete}
        loading={isDeleting}
        message={deleteMessage()}
        confirmVariant="error"
      />
    </div>
  );
};

export default BOQTypeReviewPage;
