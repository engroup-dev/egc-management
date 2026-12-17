import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";
import type { DependencyPair } from "./useTaskBoard";

// Both ends of every dependency a list of tasks takes part in, reduced to
// what a row shows: the stop icon on a task that waits, the "!" on a task
// others wait on. Shared by the board (useTaskBoard.ts) and the directory
// views (useTaskDirectory.ts) so both read a link the same way.
//
// A link is active while the task being waited on isn't done/closed and
// neither end is archived (the scheduler treats archived tasks as gone).

export interface DependencyFlags {
  /** Titles of the open tasks this one waits on — the stop icon. */
  waitingOn: string[];
  /** Titles of the tasks waiting on this one while it's still open — the "!" icon. */
  holding: string[];
  /** Waited on something, and everything it waited on is now done/closed. */
  cleared: boolean;
}

export interface DependencyTaskInfo {
  id: string;
  title: string;
  status_id: string;
  is_archived: boolean;
  board_id: string;
}

/** The task at the other end of one link. */
export interface LinkRef {
  taskId: string;
  title: string;
  /** done/closed */
  done: boolean;
  /** On another board than the task it is listed under. */
  otherBoard: boolean;
  /** The board it is on. */
  boardId: string;
  linkType: "fs" | "ss";
  /** Made by "chain zones". */
  zoneChain: boolean;
}

/** Every link of one task (archived ends left out), for editing them. */
export interface TaskLinks {
  /** Tasks this one starts after. */
  waitsFor: LinkRef[];
  /** Tasks that start after this one. */
  waitedBy: LinkRef[];
}

export interface DependencyFlagsResult {
  /** Links whose waiting end is in the list — what the Gantt draws. */
  dependencies: DependencyPair[];
  /** Tasks in the list with at least one active link they wait on. */
  blockedTaskIds: Set<string>;
  dependencyFlags: Map<string, DependencyFlags>;
  dependencyLinks: Map<string, TaskLinks>;
}

const isFinished = (category: string | undefined) => category === "done" || category === "closed";

const LINK_COLUMNS = "blocked_task_id, blocking_task_id, link_type, zone_chain";

async function fetchInChunks<T>(
  ids: string[],
  chunkSize: number,
  fetchFn: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<{ data: T[]; error: unknown }> {
  if (ids.length === 0) return { data: [], error: null };
  if (ids.length <= chunkSize) {
    const res = await fetchFn(ids);
    return { data: res.data ?? [], error: res.error };
  }
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    chunks.push(ids.slice(i, i + chunkSize));
  }
  const results = await Promise.all(chunks.map(fetchFn));
  for (const r of results) {
    if (r.error) return { data: [], error: r.error };
  }
  return { data: results.flatMap((r) => r.data ?? []), error: null };
}

// The API's lookups take up to 5000 ids per request.
const API_CHUNK = 2000;

async function apiLookup<T>(path: string, key: string, ids: string[]): Promise<T[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += API_CHUNK) chunks.push(ids.slice(i, i + API_CHUNK));
  const results = await Promise.all(chunks.map((chunk) => api.post<{ data: T[] }>(path, { [key]: chunk })));
  return results.flatMap((r) => r.data ?? []);
}

/** Both sides of the links touching the tasks, as the two Supabase queries return them. */
async function apiDependencyRows(taskIds: string[]): Promise<{ waiting: DependencyPair[]; holding: DependencyPair[] }> {
  const rows = await apiLookup<DependencyPair & { id: string }>("/tasks/dependencies/lookup", "task_ids", taskIds);
  // A link can come back from two chunks; the same LINK_COLUMNS as below.
  const unique = Array.from(new Map(rows.map((r) => [r.id, r])).values());
  const shown = new Set(taskIds);
  const pick = (r: DependencyPair): DependencyPair => ({ blocked_task_id: r.blocked_task_id, blocking_task_id: r.blocking_task_id });
  return {
    waiting: unique.filter((r) => shown.has(r.blocked_task_id)).map(pick),
    holding: unique.filter((r) => shown.has(r.blocking_task_id)).map(pick),
  };
}

/**
 * @param taskIds the tasks being shown
 * @param known tasks already loaded (at least the shown ones), so only the
 *   other ends on other boards / archived are fetched
 * @param categoryByStatusId status categories already loaded
 */
export async function loadDependencyFlags(
  taskIds: string[],
  known: DependencyTaskInfo[],
  categoryByStatusId: Map<string, string>,
): Promise<DependencyFlagsResult> {
  const tasksDb = supabase.schema("tasks");
  const empty: DependencyFlagsResult = {
    dependencies: [],
    blockedTaskIds: new Set(),
    dependencyFlags: new Map(),
    dependencyLinks: new Map(),
  };
  if (!taskIds.length) return empty;

  const [waitingResult, holdingResult] = API_ENABLED
    ? await apiDependencyRows(taskIds).then(({ waiting, holding }) => [
        { data: waiting, error: null as unknown },
        { data: holding, error: null as unknown },
      ])
    : await Promise.all([
        fetchInChunks<DependencyPair>(taskIds, 100, (chunk) =>
          tasksDb.from("task_dependencies").select(LINK_COLUMNS).in("blocked_task_id", chunk).returns<DependencyPair[]>()
        ),
        fetchInChunks<DependencyPair>(taskIds, 100, (chunk) =>
          tasksDb.from("task_dependencies").select(LINK_COLUMNS).in("blocking_task_id", chunk).returns<DependencyPair[]>()
        ),
      ]);
  if (waitingResult.error) throw waitingResult.error;
  if (holdingResult.error) throw holdingResult.error;

  const dependencies = waitingResult.data;
  const shown = new Set(taskIds);
  // a link between two shown tasks comes back from both queries
  const edges = [
    ...dependencies,
    ...holdingResult.data.filter((d) => !shown.has(d.blocked_task_id)),
  ];
  if (!edges.length) return { ...empty, dependencies };

  const taskById = new Map(known.map((t) => [t.id, t]));
  const missingIds = Array.from(
    new Set(edges.flatMap((d) => [d.blocking_task_id, d.blocked_task_id]).filter((id) => !taskById.has(id))),
  );
  if (missingIds.length) {
    const missingRes = API_ENABLED
      ? {
          data: (await apiLookup<DependencyTaskInfo>("/tasks/lookup", "ids", missingIds)).map((t) => ({
            id: t.id,
            title: t.title,
            status_id: t.status_id,
            is_archived: t.is_archived,
            board_id: t.board_id,
          })),
          error: null as unknown,
        }
      : await fetchInChunks<DependencyTaskInfo>(missingIds, 100, (chunk) =>
          tasksDb.from("tasks").select("id, title, status_id, is_archived, board_id").in("id", chunk)
        );
    if (missingRes.error) throw missingRes.error;
    for (const t of missingRes.data) taskById.set(t.id, t);
  }

  // other boards can use other status sets
  const categories = new Map(categoryByStatusId);
  const missingStatusIds = Array.from(
    new Set(Array.from(taskById.values(), (t) => t.status_id).filter((id) => !categories.has(id))),
  );
  if (missingStatusIds.length) {
    const { data, error } = API_ENABLED
      ? {
          data: await apiLookup<{ id: string; category: string }>("/tasks/statuses/lookup", "ids", missingStatusIds),
          error: null,
        }
      : await tasksDb.from("statuses").select("id, category").in("id", missingStatusIds);
    if (error) throw error;
    for (const s of data ?? []) categories.set(s.id, s.category);
  }

  const dependencyFlags = new Map<string, DependencyFlags>();
  const flagsOf = (id: string) => {
    let flags = dependencyFlags.get(id);
    if (!flags) {
      flags = { waitingOn: [], holding: [], cleared: false };
      dependencyFlags.set(id, flags);
    }
    return flags;
  };

  const dependencyLinks = new Map<string, TaskLinks>();
  const linksOf = (id: string) => {
    let links = dependencyLinks.get(id);
    if (!links) {
      links = { waitsFor: [], waitedBy: [] };
      dependencyLinks.set(id, links);
    }
    return links;
  };
  const refTo = (other: DependencyTaskInfo, from: DependencyTaskInfo, d: DependencyPair): LinkRef => ({
    taskId: other.id,
    title: other.title,
    done: isFinished(categories.get(other.status_id)),
    otherBoard: other.board_id !== from.board_id,
    boardId: other.board_id,
    linkType: d.link_type ?? "fs",
    zoneChain: !!d.zone_chain,
  });

  const waitedOnSomething = new Set<string>();
  for (const d of edges) {
    const blocking = taskById.get(d.blocking_task_id);
    const blocked = taskById.get(d.blocked_task_id);
    if (!blocking || !blocked || blocking.is_archived || blocked.is_archived) continue;
    if (shown.has(blocked.id)) linksOf(blocked.id).waitsFor.push(refTo(blocking, blocked, d));
    if (shown.has(blocking.id)) linksOf(blocking.id).waitedBy.push(refTo(blocked, blocking, d));
    if (shown.has(blocked.id)) waitedOnSomething.add(blocked.id);
    if (isFinished(categories.get(blocking.status_id))) continue;
    if (shown.has(blocked.id)) flagsOf(blocked.id).waitingOn.push(blocking.title);
    if (shown.has(blocking.id)) flagsOf(blocking.id).holding.push(blocked.title);
  }

  const blockedTaskIds = new Set<string>();
  for (const id of waitedOnSomething) {
    if (dependencyFlags.get(id)?.waitingOn.length) blockedTaskIds.add(id);
    else flagsOf(id).cleared = true;
  }

  return { dependencies, blockedTaskIds, dependencyFlags, dependencyLinks };
}

/** Tasks waiting on this one (their cached detail views go stale on a status change). */
export async function fetchDependentTaskIds(taskId: string): Promise<{ data: { blocked_task_id: string }[] | null; error: unknown }> {
  if (API_ENABLED) {
    try {
      const { data } = await api.post<{ data: { blocking_task_id: string; blocked_task_id: string }[] }>(
        "/tasks/dependencies/lookup",
        { task_ids: [taskId] },
      );
      return { data: (data ?? []).filter((r) => r.blocking_task_id === taskId), error: null };
    } catch (error) {
      return { data: null, error };
    }
  }
  return supabase.schema("tasks").from("task_dependencies").select("blocked_task_id").eq("blocking_task_id", taskId);
}

/**
 * Tasks that wait on an open task the chart doesn't show (one on another
 * board). The Gantt and the link diagram draw every link between the tasks
 * they show, so only these still need the stop icon.
 */
export function externalWaitIds(
  tasks: { id: string; status_id: string }[],
  dependencies: DependencyPair[],
  flags: Map<string, DependencyFlags>,
  categoryOfStatus: (statusId: string) => string | undefined,
): Set<string> {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out = new Set<string>();
  for (const t of tasks) {
    const waiting = flags.get(t.id)?.waitingOn.length ?? 0;
    if (!waiting) continue;
    const openHere = dependencies.filter((d) => {
      if (d.blocked_task_id !== t.id) return false;
      const blocker = byId.get(d.blocking_task_id);
      return !!blocker && !isFinished(categoryOfStatus(blocker.status_id));
    }).length;
    if (waiting > openHere) out.add(t.id);
  }
  return out;
}
