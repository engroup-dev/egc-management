import { useQuery } from "@tanstack/react-query";
import { FileText, MessageSquareText, Paperclip } from "lucide-react";
import { agreementsDb } from "../../lib/agreementsDb";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED, asResult } from "../../lib/apiClient";
import { attachmentUrl } from "../../hooks/agreements/useAgreements";
import LoadingSpinner from "../ui/LoadingSpinner";

// =====================================================================
// "من المهندس" — what the engineer sent to finance with this payment
// =====================================================================
// At "موافق — صرف" (phone or desktop) the engineer picks the photos /
// files that go with the payment (attachments, entity "payment") and may
// write a note (contracts.payments.engineer_note, migration
// 20261123200000). Finance sees them here; the voucher prints them too.
// Nothing shows when he sent nothing.
// =====================================================================

type FileRow = { id: string; file_name: string | null; file_path: string; mime_type: string | null };

function usePaymentEngineerFiles(paymentId: string) {
  return useQuery({
    queryKey: ["payment-engineer-files", paymentId],
    queryFn: async () => {
      if (API_ENABLED) {
        // A failed read shows nothing, as the two reads below do.
        const { data } = await asResult(
          api.get<{ data: { files: FileRow[]; note: string | null } }>(`/agreement-payments/${paymentId}/engineer-files`),
        );
        return { files: data?.files ?? [], note: data?.note ?? null };
      }
      const [files, note] = await Promise.all([
        supabase
          .from("attachments")
          .select("id, file_name, file_path, mime_type")
          .eq("entity_type", "payment")
          .eq("entity_id", paymentId)
          .order("created_at", { ascending: true }),
        (
          agreementsDb.schema("contracts") as unknown as {
            from: (t: string) => {
              select: (c: string) => {
                eq: (col: string, v: string) => { maybeSingle: () => PromiseLike<{ data: unknown }> };
              };
            };
          }
        )
          .from("payments")
          .select("engineer_note")
          .eq("id", paymentId)
          .maybeSingle(),
      ]);
      return {
        files: (files.data ?? []) as FileRow[],
        note: ((note.data as { engineer_note: string | null } | null)?.engineer_note ?? null) as string | null,
      };
    },
  });
}

const isImage = (f: FileRow) =>
  (f.mime_type ?? "").startsWith("image/") || /\.(jpe?g|png|webp|heic)$/i.test(f.file_name ?? f.file_path);

export default function PaymentEngineerFiles({ paymentId, showEmpty }: { paymentId: string; showEmpty?: boolean }) {
  const { data, isLoading } = usePaymentEngineerFiles(paymentId);
  if (isLoading) {
    return (
      <div className="flex justify-center py-2">
        <LoadingSpinner />
      </div>
    );
  }
  if (!data || (data.files.length === 0 && !data.note)) {
    return showEmpty ? <p className="px-1 text-xs text-gray-500">ما بعتش مرفقات ولا ملاحظة مع الدفعة هذي.</p> : null;
  }

  const images = data.files.filter(isImage);
  const others = data.files.filter((f) => !isImage(f));

  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-emerald-800">
        <Paperclip className="w-4 h-4" /> من المهندس — مع الدفعة ({data.files.length})
      </h3>

      {data.note && (
        <div className="flex items-start gap-2 rounded-lg bg-white px-3 py-2 text-sm text-gray-800">
          <MessageSquareText className="mt-0.5 w-4 h-4 shrink-0 text-emerald-700" />
          <span className="whitespace-pre-wrap">{data.note}</span>
        </div>
      )}

      {images.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {images.map((f) => {
            const url = attachmentUrl(f.file_path);
            return (
              <a key={f.id} href={url} target="_blank" rel="noreferrer" title={f.file_name ?? ""}>
                <img src={url} alt="" className="h-24 w-24 rounded-lg border object-cover" />
              </a>
            );
          })}
        </div>
      )}

      {others.map((f) => (
        <a
          key={f.id}
          href={attachmentUrl(f.file_path)}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-3 rounded-lg border border-gray-100 bg-white px-3 py-2 hover:bg-gray-50"
        >
          <FileText className="w-5 h-5 text-red-600" />
          <span className="flex-1 truncate text-sm font-medium text-gray-800">{f.file_name ?? "ملف"}</span>
        </a>
      ))}

      <p className="text-xs text-gray-500">تنطبع مع سند الصرف.</p>
    </div>
  );
}
