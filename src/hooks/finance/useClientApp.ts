import {
  QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED, asResult } from "../../lib/apiClient";
import { apiRpc } from "../../lib/apiRpc";
import { removeFromBucket, uploadToBucket } from "../../lib/fileStorage";
import { adminCreateUser, adminResetPassword } from "../../lib/adminApi";
import {
  fetchManagementApi,
  readManagementError,
} from "../../lib/managementApiClient";
import { buildInvoicePayload } from "../../utils/finance/invoicePayload";
import { statementNotice } from "../../utils/finance/currencyTotals";
import { incomeAmountInWords } from "../../utils/arabicNumberToWords";
import { getUserData } from "../../lib/userStorage";
import { bookProjectQueryOptions } from "../projects/useBookProjects";
import { differsFromHeld, pairSignedUrls } from "./clientAppHelpers";
import { holdCore, newSendMemory, rememberFailure, type SendMemory } from "./moneyHelpers";
import {
  uploadMoneyFiles,
  type MoneyFile,
  type MoneyKind,
  type MoneyMovement,
} from "./useMoney";

// =====================================================================
// "تطبيق الزبائن" (finance) — rows per project with a client, sending
// payment requests and publishing numbers to the clients' app, in bulk.
// Functions: migrations 20261209100000 … 20261209130000.
// =====================================================================

type Rpc = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
const db = supabase as unknown as Rpc;

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  if (API_ENABLED) return apiRpc<T>(fn, args);
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export type PaymentMethod = "cash" | "bank";
export type RequestStatus =
  | "sent"
  | "seen"
  | "submitted"
  | "received"
  | "rejected";

export interface ClientAppRow {
  project_id: string;
  project_name: string;
  project_serial: number | null;
  project_status: string;
  client_id: string;
  client_name: string;
  client_phone: string | null;
  has_login: boolean;
  cash: number | null;
  bank: number | null;
  last_published: string | null;
  open_requests: number;
  latest_request: {
    amount: number;
    method: PaymentMethod;
    status: RequestStatus;
    created_at: string;
    seen_at: string | null;
  } | null;
}

export interface PaymentTemplate {
  id: string;
  name: string;
  body: string;
}

export interface RequestItem {
  project_id: string;
  amount: number;
  method: PaymentMethod;
  due_date: string | null;
  message: string;
}

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: "نقداً",
  bank: "تحويل مصرفي",
};

/** How a request reads to finance. */
export const REQUEST_STATUS: Record<
  RequestStatus,
  { label: string; tone: "gray" | "blue" | "amber" | "green" | "red" }
> = {
  sent: { label: "أُرسل", tone: "gray" },
  seen: { label: "تم الاطلاع", tone: "blue" },
  submitted: { label: "أُرفق الإيصال", tone: "amber" },
  received: { label: "استُلمت", tone: "green" },
  rejected: { label: "مرفوضة", tone: "red" },
};

/** Fills the template's {…} fields for one request. */
export function fillTemplate(
  body: string,
  v: {
    client: string;
    project: string;
    amount: number;
    method: PaymentMethod;
    due: string | null;
  },
): string {
  const dueText = v.due
    ? new Date(v.due).toLocaleDateString("ar-LY")
    : "أقرب وقت ممكن";
  const methodText = v.method === "bank" ? "عن طريق التحويل المصرفي" : "نقداً";
  return body
    .split("{اسم الزبون}")
    .join(v.client)
    .split("{المشروع}")
    .join(v.project)
    .split("{المبلغ}")
    .join(Math.round(v.amount).toLocaleString("en-US"))
    .split("{طريقة الدفع}")
    .join(methodText)
    .split("{آخر موعد}")
    .join(dueText);
}

const KEY = "client-app";

export function useClientAppRows() {
  return useQuery({
    queryKey: [KEY, "rows"],
    queryFn: () => call<ClientAppRow[]>("client_app_rows").then((r) => r ?? []),
  });
}

export function usePaymentTemplates() {
  return useQuery({
    queryKey: [KEY, "templates"],
    queryFn: () =>
      call<PaymentTemplate[]>("client_payment_templates_list").then(
        (r) => r ?? [],
      ),
  });
}

export function useSaveTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (t: { id: string | null; name: string; body: string }) =>
      call<string>("client_payment_template_save", {
        p_id: t.id,
        p_name: t.name,
        p_body: t.body,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY, "templates"] }),
  });
}

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      call<void>("client_payment_template_delete", { p_id: id }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY, "templates"] }),
  });
}

export function useSendRequests() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: RequestItem[]) =>
      call<number>("create_client_payment_requests", { p_items: items }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY, "rows"] }),
  });
}

export interface PublishResult {
  published: number;
  published_ids: string[];
  skipped: { project: string; reason: string }[];
  /** Projects whose numbers were published but whose PDF failed. */
  statements_failed: { project_id: string; reason: string }[];
  /** Projects whose statement leaves out deposits not in LYD, and what to say. */
  statement_notices: { project_id: string; notice: string }[];
}

export function usePublishSnapshots() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (projectIds: string[]): Promise<PublishResult> => {
      const res = await call<Omit<PublishResult, "statements_failed" | "statement_notices">>(
        "publish_client_snapshots",
        { p_project_ids: projectIds },
      );
      const statements_failed: PublishResult["statements_failed"] = [];
      const statement_notices: PublishResult["statement_notices"] = [];
      // One at a time: each is a full invoice print on pdf-service.
      for (const id of res?.published_ids ?? []) {
        try {
          const notice = await publishStatement(qc, id);
          if (notice) statement_notices.push({ project_id: id, notice });
        } catch (e) {
          statements_failed.push({
            project_id: id,
            reason: e instanceof Error ? e.message : String(e),
          });
        }
      }
      return { ...res, statements_failed, statement_notices };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

// ─── Client statement: the bookkeeping «طباعة ← كامل» PDF, as is ───────

const STATEMENT_BUCKET = "client-statements";
const SCOPED_PDF_PATH = "/api/v1/egc/management/invoice/scoped/pdf";

/** Short-lived links to private files through the API: createSignedUrls' answer, in the order asked. */
async function signThroughApi(bucket: string, paths: string[], expiresIn: number) {
  type Signed = { path: string; signedUrl: string | null; error: string | null };
  const signed: Signed[] = [];
  // The API signs at most 100 at a time.
  for (let i = 0; i < paths.length; i += 100) {
    const { data } = await api.post<{ data: Signed[] }>(`/storage/sign/${bucket}`, {
      paths: paths.slice(i, i + 100),
      expires_in: expiresIn,
    });
    signed.push(...data);
  }
  // "" for a missing link, as supabase-js types it; never null.
  return signed.map((s) => ({ ...s, signedUrl: s.signedUrl ?? "" }));
}

async function uploadPdf(path: string, blob: Blob) {
  if (API_ENABLED) {
    await uploadToBucket(STATEMENT_BUCKET, path, blob, "application/pdf");
    return;
  }
  const { error: upErr } = await supabase.storage
    .from(STATEMENT_BUCKET)
    .upload(path, blob, { contentType: "application/pdf", upsert: false });
  if (upErr) throw new Error(upErr.message);
}

/** Best effort: the new file is already attached, a leftover does no harm. */
async function removePdf(path: string) {
  if (API_ENABLED) {
    await removeFromBucket(STATEMENT_BUCKET, [path]).catch((err) =>
      console.warn("Could not remove the previous PDF:", err),
    );
    return;
  }
  await supabase.storage.from(STATEMENT_BUCKET).remove([path]);
}

/**
 * Prints the project's full invoice exactly as the bookkeeping print
 * button does («كامل», original version), stores it, attaches it to the
 * snapshot just published and deletes the previous one. Returns what to
 * say about deposits the statement leaves out, if any.
 */
async function publishStatement(qc: QueryClient, projectId: string) {
  // Fresh numbers: the cached book may be older than what was published.
  await qc.invalidateQueries({ queryKey: bookProjectQueryOptions(projectId).queryKey });
  const project = await qc.fetchQuery(bookProjectQueryOptions(projectId));
  if (!project) throw new Error("تعذّر تحميل بيانات المشروع");

  const response = await fetchManagementApi(SCOPED_PDF_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...buildInvoicePayload(project),
      scope: "all",
      show_percentage: false,
    }),
  });
  if (!response.ok) {
    throw new Error(`خدمة PDF: ${await readManagementError(response)}`);
  }
  const blob = await response.blob();

  const path = `${projectId}/${Date.now()}.pdf`;
  await uploadPdf(path, blob);

  const old = await call<string | null>("set_client_statement", {
    p_project_id: projectId,
    p_path: path,
  });
  if (old) await removePdf(old);
  return statementNotice(project.project_incomes);
}

/** Latest statement file of each project, for the 📄 icon. */
export function useStatementPaths(projectIds: string[]) {
  return useQuery({
    queryKey: [KEY, "statements", ...projectIds],
    enabled: projectIds.length > 0,
    queryFn: async () => {
      const rows = await call<
        { project_id: string; statement_path: string; published_at: string }[]
      >("client_statement_paths", { p_project_ids: projectIds });
      return new Map((rows ?? []).map((r) => [r.project_id, r]));
    },
  });
}

/**
 * Opens a stored statement in a new tab (short-lived link). The tab is
 * opened before the await, so the browser does not block it as a popup.
 */
export async function openStatement(path: string) {
  const tab = window.open("", "_blank");
  const { data, error } = API_ENABLED
    ? await asResult<{ signedUrl: string }>(
        signThroughApi(STATEMENT_BUCKET, [path], 600).then(([data]) => ({ data })),
      )
    : await supabase.storage.from(STATEMENT_BUCKET).createSignedUrl(path, 600);
  if (error || !data?.signedUrl) {
    tab?.close();
    throw new Error(error?.message ?? "تعذّر فتح الملف");
  }
  if (tab) tab.location.href = data.signedUrl;
  else window.open(data.signedUrl, "_blank");
}

// ─── Client page: the app login and switches ─────────────────────────

export type ExpenseVisibility = "hidden" | "total" | "breakdown";

export interface ClientAppSettings {
  expense_visibility: ExpenseVisibility;
  show_deposits: boolean;
  allow_own_payment: boolean;
}

/** Same mapping as the clients' app: phone digits → <digits>@engroup.ly. */
export function phoneToEmail(input: string): string {
  const latin = input
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  return `${latin.replace(/\D/g, "")}@engroup.ly`;
}

export function useSaveClientAppSettings(clientId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: ClientAppSettings) =>
      call<void>("set_client_app_settings", {
        p_client_id: clientId,
        p_expense_visibility: s.expense_visibility,
        p_show_deposits: s.show_deposits,
        p_allow_own_payment: s.allow_own_payment,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm"] }),
  });
}

/** Creates the login (admin-users, kind client) and links it to this existing client. */
export function useCreateClientLogin(client: {
  id: string;
  first_name: string | null;
  last_name: string | null;
}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { phone: string; password: string }) => {
      const digits = phoneToEmail(v.phone).split("@")[0];
      if (digits.length < 9) throw new Error("رقم الهاتف غير صحيح");
      if (v.password.length < 8)
        throw new Error("يجب أن تتكوّن كلمة المرور من 8 أحرف على الأقل");
      const { data, error } = await adminCreateUser("client", {
        email: `${digits}@engroup.ly`,
        password: v.password,
        userMetadata: {
          firstName: client.first_name ?? "",
          lastName: client.last_name ?? "",
          phone: digits,
        },
      });
      if (error) {
        if (/already|registered|exists/i.test(error.message))
          throw new Error("يوجد حساب مسجّل بهذا الرقم مسبقاً");
        if (/failed to send/i.test(error.message))
          throw new Error("تعذّر الاتصال بخدمة إنشاء الحسابات (admin-users)");
        throw error;
      }
      const userId = data?.user?.id;
      if (!userId) throw new Error("تعذّر إنشاء الحساب");
      await call<void>("link_client_login", {
        p_client_id: client.id,
        p_user_id: userId,
      });
      return digits;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["crm"] }),
  });
}

export function useResetClientPassword() {
  return useMutation({
    mutationFn: async (v: { userId: string; password: string }) => {
      if (v.password.length < 8)
        throw new Error("يجب أن تتكوّن كلمة المرور من 8 أحرف على الأقل");
      const { error } = await adminResetPassword(v.userId, v.password);
      if (error) throw error;
    },
  });
}

// ─── Payments review (الدفعات tab) ────────────────────────────────────

export type PaymentStatus = RequestStatus | "cancelled";

export interface FinancePayment {
  id: string;
  project_id: string;
  project_name: string;
  client_id: string;
  client_name: string;
  kind: "request" | "client";
  amount: number;
  currency: string;
  method: PaymentMethod;
  due_date: string | null;
  message: string | null;
  status: PaymentStatus;
  receipt_paths: string[];
  client_note: string | null;
  reject_reason: string | null;
  income_id: string | null;
  handed_by: string | null;
  created_at: string;
  seen_at: string | null;
  submitted_at: string | null;
  decided_at: string | null;
  decided_by_name: string | null;
  /** The «المالية» entry on this payment, if any. An older server omits it. */
  movement?:
    | (Pick<
        MoneyMovement,
        "id" | "status" | "version" | "reason" | "created_by"
      > &
        Partial<Pick<MoneyMovement, "amount" | "currency" | "kind">>)
    | null;
}

export function useClientPayments() {
  return useQuery({
    queryKey: [KEY, "payments"],
    queryFn: () =>
      call<FinancePayment[]>("client_payments_finance_list").then(
        (r) => r ?? [],
      ),
  });
}

/** Signed links to the receipt photos (private bucket), valid for an hour. */
export function useReceiptUrls(paths: string[]) {
  return useQuery({
    queryKey: [KEY, "receipts", ...paths],
    enabled: paths.length > 0,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => {
      if (API_ENABLED) {
        return pairSignedUrls(paths, await signThroughApi("client-receipts", paths, 3600));
      }
      const { data, error } = await supabase.storage
        .from("client-receipts")
        .createSignedUrls(paths, 3600);
      if (error) throw error;
      // Each link stays with its own receipt; a failed one is left out.
      return pairSignedUrls(paths, data);
    },
  });
}

function usePaymentAction<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

export interface ReceivePaymentInput {
  paymentId: string;
  amount: number;
  method: PaymentMethod;
  incomeDate: string;
  clientName: string | null;
  description: string | null;
  handedBy: string | null;
}

/**
 * Records the income and marks the payment received in ONE server call
 * (client_payment_receive, 20261213100000). The old two steps (addIncome,
 * then client_payment_confirm) could record the money twice when the
 * second step failed. Returns the new income's id.
 */
export function useReceivePayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: ReceivePaymentInput) =>
      call<string>("client_payment_receive", {
        p_payment_id: v.paymentId,
        p_amount: v.amount,
        p_method: v.method,
        p_income_date: v.incomeDate,
        p_client_name: v.clientName,
        p_description: v.description,
        p_handed_by: v.handedBy,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [KEY] });
      // The income moved balances and counters too, as addIncome's
      // refreshProjectMoney did: every cached project view, the project
      // list and the company accounts.
      void qc.invalidateQueries({ queryKey: ["projects"] });
      void qc.invalidateQueries({ queryKey: ["projects-list"] });
      void qc.invalidateQueries({ queryKey: ["company"] });
    },
  });
}

/**
 * One hold, from the first press of send until it is saved: the dialog may be
 * closed and opened again in between.
 */
export interface HoldAttempt extends SendMemory {
  /** The server makes one entry however often this is sent. */
  clientKey: string;
}

export const newHoldAttempt = (): HoldAttempt => ({
  clientKey: crypto.randomUUID(),
  ...newSendMemory(),
});

export interface HoldPaymentInput {
  paymentId: string;
  attempt: HoldAttempt;
  amount: number;
  method: MoneyKind;
  date: string;
  partyName: string;
  transferNumber: string | null;
  description: string | null;
  files: MoneyFile[];
}

/**
 * With the money_in switch on, receiving is recording an entry that waits for
 * review (client_payment_hold): no income yet, and the client isn't told.
 */
export function useHoldPayment() {
  const qc = useQueryClient();
  return useMutation({
    // Offline, fail at once and say so: the dialog can't be closed while busy.
    networkMode: "always",
    mutationFn: async (v: HoldPaymentInput) => {
      const { stored, clientKey } = v.attempt;
      let sending = false;
      try {
        const paths: string[] = [];
        for (const item of v.files) {
          if ("path" in item) {
            paths.push(item.path);
            continue;
          }
          let path = stored.get(item.file);
          if (!path) {
            path = (await uploadMoneyFiles([item])).paths[0];
            stored.set(item.file, path);
          }
          paths.push(path);
        }
        sending = true;
        const { data } = await api.post<{ data: MoneyMovement }>(
          `/client-app/payments/${v.paymentId}/hold`,
          {
            client_key: clientKey,
            amount: v.amount,
            method: v.method,
            date: v.date,
            party_name: v.partyName,
            transfer_number: v.transferNumber,
            description: v.description,
            files: paths,
          },
        );
        // `differs`: a resend answered with the first, older entry.
        return { ...data, differs: differsFromHeld(data, v, paths) };
      } catch (e) {
        // Kept when the server may have saved the entry with them.
        const unused = rememberFailure(v.attempt, holdCore(clientKey, v), e, sending);
        if (unused.length > 0) {
          await api
            .delete("/storage/money-files", { body: { paths: unused } })
            .catch((): void => undefined);
        }
        throw e;
      }
    },
    // Also after a failure: the server may have saved it, or someone else did.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [KEY] });
      void qc.invalidateQueries({ queryKey: ["money"] });
    },
  });
}

/** The whole entry holding a payment, read afresh each time it is opened. */
export function useHeldEntry(movementId: string) {
  return useQuery({
    queryKey: ["money", "held", movementId],
    gcTime: 0,
    queryFn: async () =>
      (await api.get<{ data: MoneyMovement }>(`/money/movements/${movementId}`))
        .data,
  });
}

/** After an entry was changed by something that only refreshes ["money"]. */
export function useRefreshClientPayments() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: [KEY] });
}

export const useRejectPayment = () =>
  usePaymentAction((v: { paymentId: string; reason: string }) =>
    call<void>("client_payment_reject", {
      p_payment_id: v.paymentId,
      p_reason: v.reason,
    }),
  );

export const useCancelPayment = () =>
  usePaymentAction((paymentId: string) =>
    call<void>("client_payment_cancel", { p_payment_id: paymentId }),
  );

// ─── Cash receipt: the deposit receipt PDF, for the client ───────────────
// Same paper as «طباعة إيصال» on an income (pdf-service income/pdf).
// Cash only. Stored next to the statements: <project>/receipts/…

/** Default text of «سبب الدفع» on the receipt; finance may edit it. */
export const defaultReceiptReason = (projectName: string) =>
  `دفعة من مستحقات مشروع ${projectName}`;

export async function issueCashReceipt(args: {
  paymentId: string;
  projectId: string;
  incomeId: string;
  reason: string;
}) {
  const { data, error } = API_ENABLED
    ? await asResult(api.get<{ data: unknown }>(`/project-incomes/${args.incomeId}`))
    : await supabase
        .from("project_incomes")
        .select(
          "serial_number, description, currency, amount, payment_method, fund, income_date, client_name, projects ( name )",
        )
        .eq("id", args.incomeId)
        .single();
  if (error || !data) throw new Error("تعذّر جلب بيانات الإيداع");
  const income = data as unknown as {
    serial_number: number | string | null;
    description: string | null;
    currency: string | null;
    amount: number | null;
    payment_method: string | null;
    fund: string | null;
    income_date: string | null;
    client_name: string | null;
    projects: { name: string | null } | null;
  };
  const amount = Number(income.amount ?? 0);
  const user = await getUserData();

  const response = await fetchManagementApi(
    "/api/v1/egc/management/income/pdf",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serial_number: String(income.serial_number ?? ""),
        description: income.description ?? "",
        currency: income.currency ?? "LYD",
        amount,
        payment_method: income.payment_method ?? "cash",
        fund: income.fund ?? "",
        income_date: income.income_date ?? "",
        client_name: income.client_name ?? "",
        reason: args.reason.trim(),
        amount_in_word: incomeAmountInWords(amount, income.currency),
        note: "",
        project_name: income.projects?.name ?? "",
        created_by: user?.name ?? "",
      }),
    },
  );
  if (!response.ok) {
    throw new Error(`خدمة PDF: ${await readManagementError(response)}`);
  }
  const blob = await response.blob();

  const path = `${args.projectId}/receipts/${args.paymentId}-${Date.now()}.pdf`;
  await uploadPdf(path, blob);

  const old = await call<string | null>("set_client_cash_receipt", {
    p_payment_id: args.paymentId,
    p_path: path,
  });
  if (old) await removePdf(old);
  return blob;
}

/** Shows a freshly printed PDF the way the other print buttons do. */
export function showPdfBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank");
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function useIssueCashReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: issueCashReceipt,
    onSuccess: (blob) => {
      void qc.invalidateQueries({ queryKey: [KEY, "cash-receipts"] });
      // Finance sees the receipt that went to the client.
      showPdfBlob(blob);
    },
  });
}

/** payment id → stored cash receipt path. */
export function useCashReceipts(paymentIds: string[]) {
  return useQuery({
    queryKey: [KEY, "cash-receipts", ...paymentIds],
    enabled: paymentIds.length > 0,
    queryFn: async () => {
      const rows = await call<
        { payment_id: string; cash_receipt_path: string }[]
      >("client_cash_receipts_finance", { p_payment_ids: paymentIds });
      return new Map((rows ?? []).map((r) => [r.payment_id, r.cash_receipt_path]));
    },
  });
}
