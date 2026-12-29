import { useRef } from "react";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../../lib/apiClient";
import { getAuthUserId } from "../../lib/authUser";
import { pairSignedUrls } from "./clientAppHelpers";
import { differsFromSent, MONEY_FILE_TYPES, shouldRemoveUploads } from "./moneyHelpers";
import type { Tone } from "../../components/performance/PerfUi";

// =====================================================================
// «المالية», money in. A recorded entry stays on hold until someone else
// reviews it. Every call goes through egc-api (routes/api/money.php); the
// rules live in its database functions. No Supabase fallback.
// =====================================================================

export type MoneyKind = "cash" | "bank";
export type MoneyStatus = "pending" | "returned" | "accepted" | "declined";
export type MoneyCurrency = "LYD" | "USD";

/** One entry, as public._money_json builds it. */
export interface MoneyMovement {
  id: string;
  kind: MoneyKind;
  currency: MoneyCurrency;
  amount: number;
  status: MoneyStatus;
  version: number;
  /** YYYY-MM-DD */
  date: string;
  party_name: string | null;
  transfer_number: string | null;
  description: string | null;
  /** Why it was returned, declined or undone. */
  reason: string | null;
  /** Paths in the money-files bucket. */
  files: string[];
  /** Paths in the client-receipts bucket. */
  client_receipts: string[];
  /** Null is «غير معروف». */
  project: { id: string; name: string; code: string } | null;
  client_name: string | null;
  client_payment_id: string | null;
  income_id: string | null;
  created_by: string;
  created_by_name: string | null;
  created_at: string;
  submitted_at: string;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
}

/** public.money_access(): what the signed-in person may do. */
export interface MoneyAccess {
  in_enabled: boolean;
  cash: boolean;
  bank: boolean;
  review: boolean;
}

/** GET /money/totals: cash LYD, cash USD, bank LYD, in that order. Never add them together. */
export type MoneyTotals = {
  kind: MoneyKind;
  currency: MoneyCurrency;
  total: number;
  on_hold: number;
}[];

export const MONEY_STATUS: Record<MoneyStatus, { label: string; tone: Tone }> = {
  pending: { label: "معلّقة", tone: "amber" },
  returned: { label: "مُرجعة", tone: "blue" },
  accepted: { label: "مقبولة", tone: "green" },
  declined: { label: "مرفوضة", tone: "red" },
};

export function useMoneyAccess(): UseQueryResult<MoneyAccess> {
  return useQuery({
    queryKey: ["money", "access"],
    queryFn: async () =>
      (await api.get<{ data: MoneyAccess }>("/money/access")).data,
  });
}

// ─── Recording ────────────────────────────────────────────────────────

const BUCKET = "money-files";

/** A receipt in the form: already stored, or picked and still to upload. */
export type MoneyFile = { path: string } | { file: File };

export interface MoneyInput {
  /** The one-time key: the server makes one entry however often it is sent. */
  clientKey: string;
  kind: MoneyKind;
  currency: MoneyCurrency;
  amount: number;
  /** Null is «غير معروف». */
  projectId: string | null;
  /** YYYY-MM-DD */
  date: string;
  partyName: string;
  transferNumber: string | null;
  description: string | null;
  files: MoneyFile[];
}

export type MoneyEdit = { id: string; version: number };

export interface MoneyProject {
  id: string;
  name: string;
  code: string;
  client_name: string | null;
}

export function useMoneyProjects(): UseQueryResult<MoneyProject[]> {
  return useQuery({
    queryKey: ["money", "projects"],
    queryFn: async () =>
      (await api.get<{ data: MoneyProject[] }>("/money/projects")).data,
  });
}

/** The caller's newest 100 entries of one kind. */
export function useMyMoney(kind: MoneyKind): UseQueryResult<MoneyMovement[]> {
  return useQuery({
    queryKey: ["money", "mine", kind],
    queryFn: async () =>
      (await api.get<{ data: MoneyMovement[] }>("/money/mine", { query: { kind } })).data,
  });
}

/** Whether a live entry looks like this one (other than the one being edited). */
export async function checkDuplicates(
  input: MoneyInput & { edit?: MoneyEdit },
): Promise<{ same_amount: boolean; same_transfer: boolean }> {
  const { data } = await api.get<{ data: { same_amount: boolean; same_transfer: boolean } }>(
    "/money/duplicates",
    {
      query: {
        kind: input.kind,
        currency: input.currency,
        amount: input.amount,
        date: input.date,
        transfer_number: input.transferNumber,
        except: input.edit?.id,
      },
    },
  );
  return data;
}

/** Best effort: the server keeps any file an entry lists, and a leftover does no harm. */
async function removeMoneyFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  try {
    await api.delete(`/storage/${BUCKET}`, { body: { paths } });
  } catch {
    // The failure that led here is the one to show.
  }
}

/**
 * Uploads the picked files. `paths` is everything to send, in order;
 * `uploaded` only what this call stored.
 */
export async function uploadMoneyFiles(
  files: MoneyFile[],
): Promise<{ paths: string[]; uploaded: string[] }> {
  const uid = getAuthUserId();
  if (!uid) throw new Error("انتهت الجلسة، يرجى تسجيل الدخول من جديد");
  const paths: string[] = [];
  const uploaded: string[] = [];
  try {
    for (const [i, item] of files.entries()) {
      if ("path" in item) {
        paths.push(item.path);
        continue;
      }
      const path = `${uid}/${Date.now()}-${i}.${MONEY_FILE_TYPES[item.file.type]}`;
      await api.upload(`/storage/${BUCKET}/${path}`, item.file, item.file.type);
      paths.push(path);
      uploaded.push(path);
    }
  } catch (error) {
    if (shouldRemoveUploads(error)) await removeMoneyFiles(uploaded);
    throw error;
  }
  return { paths, uploaded };
}

/**
 * Records an entry, or with `edit` corrects one. An uploaded file is
 * remembered, so pressing send again doesn't upload it again.
 */
export function useSendMoney() {
  const qc = useQueryClient();
  const stored = useRef(new Map<File, string>());
  /** The send whose reply never came, if any. */
  const unsure = useRef<string | null>(null);
  // What the server's resend check compares, plus the key.
  const core = (v: MoneyInput) =>
    JSON.stringify([v.clientKey, v.kind, v.currency, v.amount, v.projectId, v.date]);

  const mutation = useMutation({
    // Offline, fail at once and say so; "online" would hold the send, silent.
    networkMode: "always",
    mutationFn: async (input: MoneyInput & { edit?: MoneyEdit }) => {
      let sending = false;
      try {
        const paths: string[] = [];
        for (const item of input.files) {
          if ("path" in item) {
            paths.push(item.path);
            continue;
          }
          let path = stored.current.get(item.file);
          if (!path) {
            path = (await uploadMoneyFiles([item])).paths[0];
            stored.current.set(item.file, path);
          }
          paths.push(path);
        }

        const body = {
          kind: input.kind,
          currency: input.currency,
          amount: input.amount,
          project_id: input.projectId,
          date: input.date,
          party_name: input.partyName,
          transfer_number: input.transferNumber,
          description: input.description,
          files: paths,
        };
        sending = true;
        const { data } = input.edit
          ? await api.put<{ data: MoneyMovement }>(`/money/in/${input.edit.id}`, {
              ...body,
              version: input.edit.version,
            })
          : await api.post<{ data: MoneyMovement }>("/money/in", {
              ...body,
              client_key: input.clientKey,
            });
        // `differs`: a resend answered with the first, older entry.
        return { ...data, differs: differsFromSent(data, input, paths) };
      } catch (error) {
        if (shouldRemoveUploads(error)) {
          // Only what this form uploaded: never a file the entry already had.
          const mine: string[] = [];
          for (const item of input.files) {
            if ("path" in item) continue;
            const path = stored.current.get(item.file);
            if (path) mine.push(path);
            stored.current.delete(item.file);
          }
          await removeMoneyFiles(mine);
        } else if (sending) {
          unsure.current = core(input);
        }
        throw error;
      }
    },
    onSuccess: () => {
      unsure.current = null;
      stored.current.clear();
    },
    // Also after a failure: the entry may be there all the same.
    // Not awaited: offline, the refetches would hold back the error.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["money"] });
    },
  });

  return {
    ...mutation,
    /** True when these values may already be saved, so they would match themselves. */
    mayBeSaved: (input: MoneyInput) => unsure.current === core(input),
  };
}

// ─── Receipts ─────────────────────────────────────────────────────────

async function signPaths(bucket: string, paths: string[]) {
  if (paths.length === 0) return [];
  const { data } = await api.post<{ data: { path: string; signedUrl: string | null }[] }>(
    `/storage/sign/${bucket}`,
    { paths, expires_in: 3600 },
  );
  return pairSignedUrls(paths, data);
}

/** Signed links, valid an hour, to the entry's own files and the client's receipts. */
export function useMoneyFileUrls(m: MoneyMovement | null) {
  const files = m?.files ?? [];
  const receipts = m?.client_receipts ?? [];
  return useQuery({
    queryKey: ["money", "files", m?.id, files, receipts],
    enabled: files.length + receipts.length > 0,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => [
      ...(await signPaths(BUCKET, files)),
      ...(await signPaths("client-receipts", receipts)),
    ],
  });
}
