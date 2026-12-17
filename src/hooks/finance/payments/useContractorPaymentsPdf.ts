import { useState } from "react";
import { PDFDocument } from "pdf-lib";
import { agreementsDb } from "../../../lib/agreementsDb";
import { supabase } from "../../../lib/supabaseClient";
import { api, API_ENABLED } from "../../../lib/apiClient";
import { fetchManagementApi } from "../../../lib/managementApiClient";
import { fetchableFileUrl } from "../../../lib/fileStorage";
import type { AgreementDetail } from "../../../types/agreements.types";
import { ContractPayment } from "../../../types/contracts.type";
import { itemsAtVersion } from "../../../utils/agreements/versions";
import { formatDate } from "../../../utils/helpper";

export interface ContractorPaymentPdfItem {
  payments_number: string;
  project_name: string;
  contractor_name: string;
  prev_amount: number;
  amount: number;
  penalty_amount: number;
  penalty_reason: string | null;
  payments_reason: string | null;
  grand_total: number;
  currency: string;
  method: string;
  created_at: string;
  created_by_name: string;
  expense_reference: string | null;
  bank_name: string | null;
  bank_number: string | null;
  bank_holder_name: string | null;
  whatsapp_number: string | null;
  contractor_phone: string | null;

  // The agreement the payment is paid against. Null on old payments, made
  // before agreements existed.
  agreement_title: string | null;
  /** The agreement's total when the payment was made. */
  agreement_total: number | null;
  agreement_version: number | null;
  /** agreement_total − prev_amount − amount */
  remaining_after: number | null;
  /** Paid as plain expenses before the agreement was created. */
  opening_paid: number;
  /** How many expense payments opening_paid is made of. */
  opening_payments: number;
  // The agreement itself, as it stood at agreement_version (null / empty on
  // old payments).
  agreement_description: string | null;
  agreement_note: string | null;
  agreement_created_at: string | null;
  agreement_created_by_name: string | null;
  agreement_items: ContractorPaymentPdfAgreementItem[];

  /** Itemized; empty → the template uses penalty_amount / penalty_reason. */
  penalties: { reason: string | null; amount: number }[];

  approved_by_name: string | null;
  approved_at: string | null;
}

export interface ContractorPaymentPdfAgreementItem {
  no: number;
  description: string;
  quantity: number;
  unit_name: string | null;
  unit_price: number;
  /** quantity × unit_price */
  total: number;
  note: string | null;
}

/** `detail` = contracts.agreement_detail() of the payment's agreement. */
export function contractPaymentToPdfItem(
  payment: ContractPayment,
  detail?: AgreementDetail | null,
): ContractorPaymentPdfItem {
  const agreement = payment.agreement;
  const version = agreement
    ? detail?.versions.find((v) => v.version_no === agreement.version)
    : undefined;
  const v1 = detail?.versions.find((v) => v.version_no === 1);
  return {
    payments_number: payment.payments_number,
    project_name: payment.project?.name ?? "",
    contractor_name: payment.contractor
      ? `${payment.contractor.first_name} ${payment.contractor.last_name ?? ""}`.trim()
      : (payment.new_contractor_name ?? ""),
    prev_amount: payment.prev_amount,
    amount: payment.amount,
    penalty_amount: payment.penalty_amount,
    penalty_reason: payment.penalty_reason,
    payments_reason: payment.payments_reason,
    grand_total: payment.grand_total ?? 0,
    currency: payment.currency,
    method:
      payment.method === "cash"
        ? "نقداً"
        : payment.method === "bank"
          ? "بنك"
          : "—",
    created_at: formatDate(payment.created_at),
    created_by_name: payment.created_by_employee
      ? `${payment.created_by_employee.first_name} ${payment.created_by_employee.last_name ?? ""}`.trim()
      : "",
    expense_reference: payment.expense
      ? [payment.expense.serial_number, payment.expense.description]
          .filter((part) => part !== null && part !== "")
          .join(" - ") || null
      : null,
    bank_name: payment.bank_name,
    bank_number: payment.bank_number,
    bank_holder_name: payment.bank_holder_name,
    whatsapp_number: payment.contractor?.whatsapp_number ?? null,
    contractor_phone: payment.contractor?.phone_number ?? null,

    agreement_title: agreement?.title ?? null,
    agreement_total: agreement?.total ?? null,
    agreement_version: agreement?.version ?? null,
    remaining_after: agreement
      ? agreement.total - (Number(payment.prev_amount) || 0) - (Number(payment.amount) || 0)
      : null,
    opening_paid: agreement?.opening_paid ?? 0,
    opening_payments: detail?.agreement.opening_payments ?? 0,
    agreement_description: version?.description ?? detail?.agreement.description ?? null,
    agreement_note: version ? version.note : (detail?.agreement.note ?? null),
    agreement_created_at: detail ? formatDate(detail.agreement.created_at) : null,
    agreement_created_by_name: v1?.created_by_name ?? detail?.agreement.created_by_name ?? null,
    agreement_items:
      agreement && detail
        ? itemsAtVersion(detail.items, agreement.version).map((item, i) => ({
            no: i + 1,
            description: item.description,
            quantity: Number(item.quantity) || 0,
            unit_name: item.unit_name,
            unit_price: Number(item.unit_price) || 0,
            total: Number(item.price) || 0,
            note: item.note,
          }))
        : [],

    penalties: payment.penalties ?? [],

    approved_by_name: payment.approved_by_employee
      ? `${payment.approved_by_employee.first_name} ${payment.approved_by_employee.last_name ?? ""}`.trim()
      : null,
    approved_at: payment.approved_at ? formatDate(payment.approved_at) : null,
  };
}

async function convertImageToJpeg(blob: Blob): Promise<ArrayBuffer | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      URL.revokeObjectURL(url);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob(
          async (b) => {
            if (!b) return resolve(null);
            resolve(await b.arrayBuffer());
          },
          "image/jpeg",
          0.92,
        );
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export async function appendAttachmentsToPdf(
  basePdfBytes: ArrayBuffer,
  attachments: { file_path: string; file_name?: string | null; mime_type?: string | null }[],
): Promise<Uint8Array> {
  if (!attachments || attachments.length === 0) {
    return new Uint8Array(basePdfBytes);
  }

  const pdfDoc = await PDFDocument.load(basePdfBytes);

  for (const att of attachments) {
    try {
      const url = fetchableFileUrl("attachments", att.file_path);
      const res = await fetch(url);
      if (!res.ok) continue;

      const fileBuffer = await res.arrayBuffer();
      const bytes = new Uint8Array(fileBuffer);

      // PNG magic number: 89 50 4E 47
      const isPng =
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47;
      // JPEG magic number: FF D8 FF
      const isJpg =
        bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      // PDF magic number: %PDF (25 50 44 46)
      const isPdf =
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46;

      if (isPdf) {
        const attachedPdf = await PDFDocument.load(fileBuffer);
        const copiedPages = await pdfDoc.copyPages(
          attachedPdf,
          attachedPdf.getPageIndices(),
        );
        copiedPages.forEach((p) => pdfDoc.addPage(p));
      } else {
        let img;
        if (isPng) {
          try {
            img = await pdfDoc.embedPng(fileBuffer);
          } catch (e) {
            console.warn("embedPng failed, fallback to canvas convert:", e);
          }
        } else if (isJpg) {
          try {
            img = await pdfDoc.embedJpg(fileBuffer);
          } catch (e) {
            console.warn("embedJpg failed, fallback to canvas convert:", e);
          }
        }

        if (!img) {
          const blob = new Blob([fileBuffer], { type: att.mime_type || "image/jpeg" });
          const convertedBuffer = await convertImageToJpeg(blob);
          if (convertedBuffer) {
            try {
              img = await pdfDoc.embedJpg(convertedBuffer);
            } catch (embedErr) {
              console.warn("Failed to embed converted JPEG:", embedErr);
            }
          }
        }

        if (img) {
          const pageWidth = 595.28;
          const pageHeight = 841.89;
          const margin = 36;
          const maxWidth = pageWidth - margin * 2;
          const maxHeight = pageHeight - margin * 2;

          const scale = Math.min(maxWidth / img.width, maxHeight / img.height, 1);
          const drawWidth = img.width * scale;
          const drawHeight = img.height * scale;
          const x = (pageWidth - drawWidth) / 2;
          const y = (pageHeight - drawHeight) / 2;

          const page = pdfDoc.addPage([pageWidth, pageHeight]);
          page.drawImage(img, {
            x,
            y,
            width: drawWidth,
            height: drawHeight,
          });
        }
      }
    } catch (err) {
      console.warn("Could not embed attachment in PDF:", att.file_name, err);
    }
  }

  return pdfDoc.save();
}

/** Loads each payment's agreement once, builds PDF rows and gathers attachments. */
export async function buildContractorPaymentPdfData(
  payments: ContractPayment[],
): Promise<{
  items: ContractorPaymentPdfItem[];
  attachments: { file_path: string; file_name?: string | null; mime_type?: string | null }[];
}> {
  const ids = [...new Set(payments.map((p) => p.agreement?.id).filter(Boolean))] as string[];
  const details = new Map(
    await Promise.all(
      ids.map(async (id) => {
        if (API_ENABLED) {
          const { data } = await api.get<{ data: AgreementDetail | null }>(`/agreements/${id}`);
          return [id, data] as const;
        }
        const { data, error } = await agreementsDb
          .schema("contracts")
          .rpc("agreement_detail", { p_agreement_id: id });
        if (error) throw error;
        return [id, data as AgreementDetail | null] as const;
      }),
    ),
  );

  // What the engineer chose to send with each payment ("موافق — صرف" on
  // the phone): its own files (entity "payment") and his note.
  const paymentIds = payments.map((p) => p.id).filter(Boolean);
  const ownFiles = await loadPaymentFiles(paymentIds);
  const notes = await loadPaymentNotes(paymentIds);

  const items = payments.map((p) => {
    const item = contractPaymentToPdfItem(p, p.agreement ? details.get(p.agreement.id) : null);
    const note = notes.get(p.id);
    // the voucher template prints the reason — the note goes under it
    if (note) item.payments_reason = [item.payments_reason, `ملاحظة المهندس: ${note}`].filter(Boolean).join(" — ");
    return item;
  });

  const seenPaths = new Set<string>();
  const attachments: { file_path: string; file_name?: string | null; mime_type?: string | null }[] = [];
  const push = (att: { file_path: string; file_name?: string | null; mime_type?: string | null }) => {
    if (att.file_path && !seenPaths.has(att.file_path)) {
      seenPaths.add(att.file_path);
      attachments.push(att);
    }
  };

  // 1. Each payment's own files — exactly what the engineer chose.
  for (const p of payments) (ownFiles.get(p.id) ?? []).forEach(push);

  // 2. A payment without its own files (older payments, or paid from the
  //    agreement screen): its agreement's attachments, as before.
  const fallbackAgreements = new Set(
    payments.flatMap((p) => (p.agreement && !ownFiles.get(p.id)?.length ? [p.agreement.id] : [])),
  );
  for (const id of fallbackAgreements) details.get(id)?.attachments?.forEach(push);

  return { items, attachments };
}

type FileRow = { file_path: string; file_name: string | null; mime_type: string | null; entity_id: string };

type EngineerFiles = { files: FileRow[]; notes: { id: string; engineer_note: string | null }[] };

/** Both from the API in one answer: the payments' own files and the engineer's notes. */
async function fetchEngineerFiles(paymentIds: string[]): Promise<EngineerFiles> {
  const all: EngineerFiles = { files: [], notes: [] };
  // The ids go in the URL: in chunks, so it stays short.
  for (let i = 0; i < paymentIds.length; i += 100) {
    const ids = new URLSearchParams(paymentIds.slice(i, i + 100).map((id) => ["payment_ids[]", id]));
    const { data } = await api.get<{ data: EngineerFiles }>(`/agreement-payments/engineer-files?${ids}`);
    all.files.push(...data.files);
    all.notes.push(...data.notes);
  }
  return all;
}

/** Each payment's own attachments (entity "payment"), by payment id. */
async function loadPaymentFiles(paymentIds: string[]) {
  const byPayment = new Map<string, FileRow[]>();
  if (paymentIds.length === 0) return byPayment;
  try {
    const { data } = API_ENABLED
      ? { data: (await fetchEngineerFiles(paymentIds)).files }
      : await supabase
          .from("attachments")
          .select("file_path, file_name, mime_type, entity_id")
          .eq("entity_type", "payment")
          .in("entity_id", paymentIds)
          .order("created_at", { ascending: true });
    for (const f of (data ?? []) as FileRow[]) {
      byPayment.set(f.entity_id, [...(byPayment.get(f.entity_id) ?? []), f]);
    }
  } catch (e) {
    console.warn("Could not load payment attachments:", e);
  }
  return byPayment;
}

/** The engineer's note on each payment (contracts.payments.engineer_note). */
async function loadPaymentNotes(paymentIds: string[]) {
  const notes = new Map<string, string>();
  if (paymentIds.length === 0) return notes;
  try {
    const { data } = API_ENABLED
      ? { data: (await fetchEngineerFiles(paymentIds)).notes }
      : await (
          agreementsDb.schema("contracts") as unknown as {
            from: (t: string) => {
              select: (c: string) => { in: (col: string, v: string[]) => PromiseLike<{ data: unknown }> };
            };
          }
        )
          .from("payments")
          .select("id, engineer_note")
          .in("id", paymentIds);
    for (const r of (data ?? []) as { id: string; engineer_note: string | null }[]) {
      if (r.engineer_note) notes.set(r.id, r.engineer_note);
    }
  } catch (e) {
    console.warn("Could not load payment notes:", e);
  }
  return notes;
}

/** Backwards-compatible function for external callers. */
export async function buildContractorPaymentPdfItems(
  payments: ContractPayment[],
): Promise<ContractorPaymentPdfItem[]> {
  const { items } = await buildContractorPaymentPdfData(payments);
  return items;
}

export function useContractorPaymentsPdf() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate(payments: ContractPayment[]) {
    setLoading(true);
    setError(null);
    try {
      const { items, attachments } = await buildContractorPaymentPdfData(payments);
      const payload = { payments: items };

      const res = await fetchManagementApi(
        "/api/v1/egc/management/contractor-payment/pdf",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      if (!res.ok) {
        throw new Error(`${res.status} ${res.statusText}`);
      }

      let blob: Blob;
      if (attachments && attachments.length > 0) {
        const baseBuffer = await res.arrayBuffer();
        const mergedBytes = await appendAttachmentsToPdf(baseBuffer, attachments);
        blob = new Blob([mergedBytes as BlobPart], { type: "application/pdf" });
      } else {
        blob = await res.blob();
      }

      const url = URL.createObjectURL(blob);

      window.open(url, "_blank");

      // Optional cleanup after some time
      setTimeout(() => URL.revokeObjectURL(url), 10000);

      return true;
    } catch (err) {
      console.error("Error generating contractor payments PDF:", err);
      setError(
        "فشل إنشاء تقرير المدفوعات: " +
          (err instanceof Error ? err.message : "خطأ غير معروف"),
      );
      return false;
    } finally {
      setLoading(false);
    }
  }

  return { generate, loading, error };
}
