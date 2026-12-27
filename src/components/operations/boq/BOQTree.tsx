import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, Copy, Pencil, Plus, Trash } from "lucide-react";
import Button from "../../ui/Button";
import SortableList from "./SortableList";
import { WorkFull, ItemRow } from "../../../hooks/operations/boq/types";
import { Zone } from "../../../hooks/operations/boq/useZones";
import { formatCurrency } from "../../../utils/helpper";
import { evalQuantity, formatQuantity } from "../../../utils/quantityFormula";
import { dropSaved } from "../../../utils/failedSave";

export type ItemEditUpdate = {
  id: string;
  quantity?: number;
  /** Set with quantity: the formula it came from, or null for a plain number. */
  quantity_formula?: string | null;
  unit_price?: number | null;
};

// Multi-select. A ticked work = the work with all its items goes; ticked
// items (inside a work that isn't ticked) = only those items go.
export type BOQSelection = { works: Set<string>; items: Set<string> };
type Selection = {
  value: BOQSelection;
  toggleWork: (id: string) => void;
  toggleItem: (id: string) => void;
} | null;
const SelectionContext = createContext<Selection>(null);

// A type in a contractor agreement: everything shown, nothing editable.
const ReadOnlyContext = createContext(false);

function WorkSelectBox({ work }: { work: WorkFull }) {
  const sel = useContext(SelectionContext);
  const ref = useRef<HTMLInputElement>(null);
  const checked = !!sel?.value.works.has(work.id);
  const someItems = !checked && !!sel && work.items.some((i) => sel.value.items.has(i.id));
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = someItems;
  }, [someItems]);
  if (!sel) return null;
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={`تحديد ${work.name} ببنوده`}
      className="w-4 h-4 shrink-0 accent-red-600 cursor-pointer"
      checked={checked}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onChange={() => sel.toggleWork(work.id)}
    />
  );
}

function ItemSelectBox({ workId, itemId }: { workId: string; itemId: string }) {
  const sel = useContext(SelectionContext);
  if (!sel) return null;
  const byWork = sel.value.works.has(workId);
  return (
    <input
      type="checkbox"
      aria-label="تحديد البند"
      className="w-4 h-4 shrink-0 accent-red-600 cursor-pointer disabled:cursor-default"
      checked={byWork || sel.value.items.has(itemId)}
      disabled={byWork}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onChange={() => sel.toggleItem(itemId)}
    />
  );
}

// Enter in a quantity / price box → the same box of the next item (across
// the open works, in page order); Shift+Enter → the one above. The value is
// selected so typing replaces it.
function jumpOnEnter(e: React.KeyboardEvent<HTMLInputElement>, column: "qty" | "price") {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const boxes = Array.from(
    document.querySelectorAll<HTMLInputElement>(`input[data-boq-col="${column}"]`),
  );
  const at = boxes.indexOf(e.currentTarget);
  const next = boxes[at + (e.shiftKey ? -1 : 1)];
  if (next) {
    next.focus();
    next.select();
  }
}

type BOQTreeProps = {
  readOnly?: boolean;
  selection?: BOQSelection;
  onToggleWork?: (id: string) => void;
  onToggleItem?: (id: string) => void;
  zones: Zone[];
  works: WorkFull[];
  onAddWork: (zone: Zone) => void;
  onCopyWorks?: (zone: Zone) => void;
  onEditWork: (work: WorkFull) => void;
  onDeleteWork: (work: WorkFull) => void;
  onReorderWorks: (zone: Zone, reordered: WorkFull[]) => void;
  onAddItem: (work: WorkFull) => void;
  onEditItem: (work: WorkFull, item: ItemRow) => void;
  onDeleteItem: (work: WorkFull, item: ItemRow) => void;
  onReorderItems: (work: WorkFull, reordered: ItemRow[]) => void;
  /** Resolves to null once saved, or to why it was not. */
  onSaveQuantities: (work: WorkFull, updates: ItemEditUpdate[]) => Promise<string | null>;
  savingQuantities?: boolean;
};

function useExpanded() {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  return { expanded, toggle };
}

const BOQTree: React.FC<BOQTreeProps> = ({
  readOnly = false,
  zones,
  works,
  onAddWork,
  onCopyWorks,
  onEditWork,
  onDeleteWork,
  onReorderWorks,
  onAddItem,
  onEditItem,
  onDeleteItem,
  onReorderItems,
  onSaveQuantities,
  savingQuantities,
  selection,
  onToggleWork,
  onToggleItem,
}) => {
  const { expanded, toggle } = useExpanded();
  const sel: Selection =
    !readOnly && selection && onToggleWork && onToggleItem
      ? { value: selection, toggleWork: onToggleWork, toggleItem: onToggleItem }
      : null;

  if (zones.length === 0) {
    return (
      <div className="border border-dashed rounded-xl py-12 text-center text-sm text-gray-400">
        لا توجد مناطق بعد
      </div>
    );
  }

  return (
    <ReadOnlyContext.Provider value={readOnly}>
    <SelectionContext.Provider value={sel}>
    <div className="border rounded-xl shadow-sm overflow-hidden divide-y">
      {zones.map((zone) => (
        <ZoneRow
          key={zone.id}
          zone={zone}
          works={works.filter((w) => w.zone_id === zone.id)}
          expanded={expanded}
          toggle={toggle}
          onAddWork={onAddWork}
          onCopyWorks={onCopyWorks}
          onEditWork={onEditWork}
          onDeleteWork={onDeleteWork}
          onReorderWorks={onReorderWorks}
          onAddItem={onAddItem}
          onEditItem={onEditItem}
          onDeleteItem={onDeleteItem}
          onReorderItems={onReorderItems}
          onSaveQuantities={onSaveQuantities}
          savingQuantities={savingQuantities}
        />
      ))}
    </div>
    </SelectionContext.Provider>
    </ReadOnlyContext.Provider>
  );
};

type ZoneRowProps = {
  zone: Zone;
  works: WorkFull[];
  expanded: Set<string>;
  toggle: (key: string) => void;
  onAddWork: (zone: Zone) => void;
  onCopyWorks?: (zone: Zone) => void;
  onEditWork: (work: WorkFull) => void;
  onDeleteWork: (work: WorkFull) => void;
  onReorderWorks: (zone: Zone, reordered: WorkFull[]) => void;
  onAddItem: (work: WorkFull) => void;
  onEditItem: (work: WorkFull, item: ItemRow) => void;
  onDeleteItem: (work: WorkFull, item: ItemRow) => void;
  onReorderItems: (work: WorkFull, reordered: ItemRow[]) => void;
  /** Resolves to null once saved, or to why it was not. */
  onSaveQuantities: (work: WorkFull, updates: ItemEditUpdate[]) => Promise<string | null>;
  savingQuantities?: boolean;
};

const ZoneRow: React.FC<ZoneRowProps> = ({
  zone,
  works,
  expanded,
  toggle,
  onAddWork,
  onCopyWorks,
  onEditWork,
  onDeleteWork,
  onReorderWorks,
  onAddItem,
  onEditItem,
  onDeleteItem,
  onReorderItems,
  onSaveQuantities,
  savingQuantities,
}) => {
  const readOnly = useContext(ReadOnlyContext);
  const key = `zone:${zone.id}`;
  const isOpen = expanded.has(key);

  return (
    <div className="bg-white">
      <div className="flex items-start justify-between gap-3 px-5 py-4 hover:bg-gray-50/70 transition-colors">
        <button
          type="button"
          className="flex items-start gap-2.5 text-[15px] font-semibold text-gray-900 min-w-0 text-right"
          onClick={() => toggle(key)}
        >
          {isOpen ? (
            <ChevronDown className="w-4 h-4 shrink-0 text-gray-400 mt-0.5" />
          ) : (
            <ChevronLeft className="w-4 h-4 shrink-0 text-gray-400 mt-0.5" />
          )}
          <span className="break-words">{zone.name}</span>
          <span className="text-xs text-gray-400 font-normal shrink-0 mt-0.5">
            {works.length} عمل
          </span>
        </button>
        {!readOnly && (
          <div className="flex items-center gap-1 shrink-0">
            {onCopyWorks && (
              <Button
                size="xs"
                variant="ghost"
                className="gap-1"
                onClick={() => onCopyWorks(zone)}
              >
                <Copy className="w-3.5 h-3.5" />
                نسخ من أعمال سابقة
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              className="gap-1"
              onClick={() => onAddWork(zone)}
            >
              <Plus className="w-3.5 h-3.5" />
              عمل جديد
            </Button>
          </div>
        )}
      </div>

      {isOpen && (
        <div className="pb-4 pr-9 pl-5">
          <div className="border-r-2 border-gray-100 pr-4">
            <SortableList
              items={works}
              disabled={readOnly}
              onReorder={(reordered) => onReorderWorks(zone, reordered)}
              emptyMessage="لا توجد أعمال بعد"
              renderItem={(work) => (
                <WorkRow
                  work={work}
                  expanded={expanded}
                  toggle={toggle}
                  onEditWork={onEditWork}
                  onDeleteWork={onDeleteWork}
                  onAddItem={onAddItem}
                  onEditItem={onEditItem}
                  onDeleteItem={onDeleteItem}
                  onReorderItems={onReorderItems}
                  onSaveQuantities={onSaveQuantities}
                  savingQuantities={savingQuantities}
                />
              )}
            />
          </div>
        </div>
      )}
    </div>
  );
};

type WorkRowProps = {
  work: WorkFull;
  expanded: Set<string>;
  toggle: (key: string) => void;
  onEditWork: (work: WorkFull) => void;
  onDeleteWork: (work: WorkFull) => void;
  onAddItem: (work: WorkFull) => void;
  onEditItem: (work: WorkFull, item: ItemRow) => void;
  onDeleteItem: (work: WorkFull, item: ItemRow) => void;
  onReorderItems: (work: WorkFull, reordered: ItemRow[]) => void;
  /** Resolves to null once saved, or to why it was not. */
  onSaveQuantities: (work: WorkFull, updates: ItemEditUpdate[]) => Promise<string | null>;
  savingQuantities?: boolean;
};

const NO_DRAFTS: Record<string, string> = {};

const WorkRow: React.FC<WorkRowProps> = ({
  work,
  expanded,
  toggle,
  onEditWork,
  onDeleteWork,
  onAddItem,
  onEditItem,
  onDeleteItem,
  onReorderItems,
  onSaveQuantities,
  savingQuantities,
}) => {
  const readOnly = useContext(ReadOnlyContext);
  const key = `work:${work.id}`;
  const isOpen = expanded.has(key);
  const [quantityEdits, setQuantityDrafts] = useState<Record<string, string>>(
    {},
  );
  const [priceEdits, setPriceDrafts] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  // Locked while something was typed: show what is saved, not the draft.
  const quantityDrafts = readOnly ? NO_DRAFTS : quantityEdits;
  const priceDrafts = readOnly ? NO_DRAFTS : priceEdits;
  // The quantity box is a spreadsheet cell: the formula while it has the
  // focus, its result otherwise (utils/quantityFormula.ts).
  const [focusedQty, setFocusedQty] = useState<string | null>(null);

  const handleQuantityDraftChange = (itemId: string, value: string) => {
    setQuantityDrafts((prev) => ({ ...prev, [itemId]: value }));
  };

  const handlePriceDraftChange = (itemId: string, value: string) => {
    setPriceDrafts((prev) => ({ ...prev, [itemId]: value }));
  };

  const pendingUpdates = work.items
    .map((item): ItemEditUpdate | null => {
      const quantityDraft = quantityDrafts[item.id];
      const priceDraft = priceDrafts[item.id];

      let quantity: number | undefined;
      let quantity_formula: string | null | undefined;
      if (quantityDraft !== undefined && quantityDraft.trim() !== "") {
        const r = evalQuantity(quantityDraft);
        const oldFormula = item.quantity_formula ?? null;
        if (r.ok && (r.formula !== oldFormula || r.value !== Number(item.quantity))) {
          quantity = r.value;
          quantity_formula = r.formula;
        }
      }

      let unit_price: number | undefined;
      if (priceDraft !== undefined && priceDraft !== "") {
        const parsed = Number(priceDraft);
        if (!Number.isNaN(parsed) && parsed !== item.unit_price) {
          unit_price = parsed;
        }
      }

      if (quantity === undefined && unit_price === undefined) return null;
      return { id: item.id, quantity, quantity_formula, unit_price };
    })
    .filter((u): u is ItemEditUpdate => u !== null);

  // A formula that can't be worked out holds the save back.
  const badQuantities = work.items.filter((item) => {
    const d = quantityDrafts[item.id];
    return d !== undefined && d.trim() !== "" && !evalQuantity(d).ok;
  });

  // What was typed stays in the boxes until the server has it.
  const handleSaveQuantities = async () => {
    if (pendingUpdates.length === 0 || badQuantities.length > 0) return;
    setSaveError(null);
    const failure = await onSaveQuantities(work, pendingUpdates);
    if (failure !== null) {
      setSaveError(failure);
      return;
    }
    setQuantityDrafts((prev) => dropSaved(prev, quantityEdits));
    setPriceDrafts((prev) => dropSaved(prev, priceEdits));
  };

  return (
    <div className="border rounded-lg bg-gray-50/40 hover:bg-gray-50 transition-colors overflow-hidden">
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div className="flex items-start gap-2.5 min-w-0">
        <span className="mt-0.5">
          <WorkSelectBox work={work} />
        </span>
        <button
          type="button"
          className="flex items-start gap-2.5 text-sm font-medium text-gray-800 min-w-0 text-right"
          onClick={() => toggle(key)}
        >
          {isOpen ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0 text-gray-400 mt-0.5" />
          ) : (
            <ChevronLeft className="w-3.5 h-3.5 shrink-0 text-gray-400 mt-0.5" />
          )}
          <span className="break-words">{work.name}</span>
          <span className="text-xs text-gray-400 font-normal shrink-0 mt-0.5">
            {work.items.length} بند
          </span>
        </button>
        </div>
        {!readOnly && (
          <div className="flex items-center gap-1 shrink-0">
            {pendingUpdates.length > 0 && (
              <Button
                size="xs"
                onClick={handleSaveQuantities}
                loading={savingQuantities}
                disabled={badQuantities.length > 0}
              >
                حفظ التعديلات ({pendingUpdates.length})
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              className="gap-1"
              onClick={() => onAddItem(work)}
            >
              <Plus className="w-3.5 h-3.5" />
              بند جديد
            </Button>
            <button
              type="button"
              className="p-1.5 rounded text-gray-400 hover:text-primary hover:bg-white"
              aria-label="تعديل العمل"
              onClick={() => onEditWork(work)}
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className="p-1.5 rounded text-gray-400 hover:text-error hover:bg-white"
              aria-label="حذف العمل"
              onClick={() => onDeleteWork(work)}
            >
              <Trash className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {!readOnly && saveError !== null && pendingUpdates.length > 0 && (
        <p
          role="alert"
          className="mx-4 mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          لم يتم الحفظ: {saveError}. ما كتبته ما زال موجودًا، حاول الحفظ مرة أخرى.
        </p>
      )}

      {isOpen && (
        <div className="px-4 pb-4">
          <SortableList
            items={work.items}
            disabled={readOnly}
            onReorder={(reordered) => onReorderItems(work, reordered)}
            emptyMessage="لا توجد بنود بعد"
            renderItem={(item) => {
              const quantityDraft = quantityDrafts[item.id];
              const draftResult =
                quantityDraft === undefined || quantityDraft.trim() === ""
                  ? null
                  : evalQuantity(quantityDraft);
              const effectiveQuantity =
                draftResult && draftResult.ok ? draftResult.value : item.quantity;
              const shownFormula = draftResult
                ? draftResult.ok
                  ? draftResult.formula
                  : null
                : (item.quantity_formula ?? null);
              const quantityValue =
                focusedQty === item.id
                  ? (quantityDraft ?? item.quantity_formula ?? String(item.quantity))
                  : draftResult && !draftResult.ok
                    ? quantityDraft
                    : formatQuantity(effectiveQuantity);

              const priceDraft = priceDrafts[item.id];
              const parsedPrice =
                priceDraft === undefined || priceDraft === ""
                  ? NaN
                  : Number(priceDraft);
              const effectivePrice = Number.isNaN(parsedPrice)
                ? item.unit_price
                : parsedPrice;

              return (
                <div className="flex items-center gap-3 text-sm bg-white border rounded-md px-3.5 py-3 hover:border-gray-300 transition-colors">
                  <ItemSelectBox workId={work.id} itemId={item.id} />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-gray-900 break-words">
                      {item.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-gray-400 text-xs mt-1">
                      <span>{item.unit}</span>
                      {effectivePrice !== null && (
                        <span>
                          الاجمالي:{" "}
                          {formatCurrency(effectivePrice * effectiveQuantity)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex flex-col items-start gap-0.5">
                      <span className="text-[10px] text-gray-400 leading-none">
                        الكمية
                        {shownFormula && focusedQty !== item.id && (
                          <span
                            className="ms-1 font-bold text-primary"
                            title={shownFormula}
                          >
                            ƒ
                          </span>
                        )}
                      </span>
                      <input
                        aria-label="الكمية"
                        type="text"
                        readOnly={readOnly}
                        inputMode="decimal"
                        dir="ltr"
                        data-boq-col="qty"
                        onKeyDown={(e) => jumpOnEnter(e, "qty")}
                        onFocus={() => setFocusedQty(item.id)}
                        onBlur={() => setFocusedQty(null)}
                        title={
                          draftResult && !draftResult.ok
                            ? draftResult.message
                            : (shownFormula ?? undefined)
                        }
                        className={`w-24 shrink-0 text-xs border rounded px-2 py-1 text-center focus:outline-none focus:ring-1 ${
                          draftResult && !draftResult.ok
                            ? "border-error bg-red-50 focus:ring-error"
                            : "focus:ring-primary"
                        } ${readOnly ? "bg-gray-50 text-gray-500" : ""}`}
                        value={quantityValue}
                        onChange={(e) =>
                          handleQuantityDraftChange(item.id, e.target.value)
                        }
                      />
                      {draftResult && !draftResult.ok && (
                        <span className="text-[10px] text-error leading-none max-w-24">
                          {draftResult.message}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-col items-start gap-0.5">
                      <span className="text-[10px] text-gray-400 leading-none">
                        السعر
                      </span>
                      <input
                        aria-label="السعر"
                        type="number"
                        readOnly={readOnly}
                        data-boq-col="price"
                        onKeyDown={(e) => jumpOnEnter(e, "price")}
                        className={`w-24 shrink-0 text-xs border rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-primary ${
                          readOnly ? "bg-gray-50 text-gray-500" : ""
                        }`}
                        value={priceDrafts[item.id] ?? item.unit_price ?? ""}
                        onChange={(e) =>
                          handlePriceDraftChange(item.id, e.target.value)
                        }
                      />
                    </div>
                  </div>
                  {!readOnly && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        className="p-1 rounded text-gray-400 hover:text-primary hover:bg-gray-100"
                        aria-label="تعديل البند"
                        onClick={() => onEditItem(work, item)}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        className="p-1 rounded text-gray-400 hover:text-error hover:bg-gray-100"
                        aria-label="حذف البند"
                        onClick={() => onDeleteItem(work, item)}
                      >
                        <Trash className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            }}
          />
          {pendingUpdates.length > 0 && (
            <div className="flex justify-end mt-3">
              <Button
                size="sm"
                onClick={handleSaveQuantities}
                loading={savingQuantities}
              >
                حفظ التعديلات ({pendingUpdates.length})
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default BOQTree;
