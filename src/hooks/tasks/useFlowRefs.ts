import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";
import type { DependencyPair, TaskRow } from "./useTaskBoard";
import type { TaskLinks } from "./dependencyFlags";
import type { ZoneSpan } from "./useZones";
import { emitTaskError } from "./taskErrorBus";
import { extractErrorMessage } from "./extractErrorMessage";

// Tasks of another zone shown in this zone's مخطط الروابط (migration
// 20261212110000_flow_refs.sql), so a link can go from a task on one floor to
// a task on another floor of the same site. The links themselves are ordinary
// task_dependencies — the database already schedules the zones of a space
// together; only the diagram drew one zone at a time.
//
// A box from another zone ("مرجع") is shown when:
//   - someone put it here: right-click a task → «نسخ كمرجع», then
//     «لصق» in the other zone's diagram, or «إضافة مهمة من منطقة أخرى»
//     (saved in tasks.flow_refs with its place), or
//   - it is linked to a task here (not by "chain zones", which links every
//     task to its twin on the next floor and would flood the diagram).
// It wears its zone's colour and name, and can be moved and linked, never
// edited here: double-click opens it in its own zone.

export interface FlowRef {
  task: TaskRow;
  boardId: string;
  zoneName: string;
  color: string;
  done: boolean;
  /** Put here by someone (removable); otherwise shown only for its links. */
  pinned: boolean;
}

export interface FlowRefClip {
  taskId: string;
  title: string;
  boardId: string;
  spaceId: string;
  zoneName: string;
}

/** One colour per zone, by its place in the space. */
const ZONE_COLORS = ["#EA580C", "#2563EB", "#7C3AED", "#0D9488", "#DB2777", "#CA8A04", "#16A34A", "#4F46E5", "#DC2626", "#0891B2"];

export function zoneColor(zones: ZoneSpan[], boardId: string): string {
  const i = zones.findIndex((z) => z.boardId === boardId);
  return ZONE_COLORS[(i < 0 ? 0 : i) % ZONE_COLORS.length];
}

const zoneLabel = (z: ZoneSpan | undefined) => z?.zoneName ?? z?.boardName ?? "منطقة أخرى";

type RpcResult = PromiseLike<{ data: unknown; error: unknown }>;
const tasksRpc = () =>
  supabase.schema("tasks") as unknown as { rpc: (fn: string, args?: Record<string, unknown>) => RpcResult };

const CLIP_KEY = "flow-ref-clip";

function readClip(): FlowRefClip | null {
  try {
    const raw = localStorage.getItem(CLIP_KEY);
    return raw ? (JSON.parse(raw) as FlowRefClip) : null;
  } catch {
    return null;
  }
}

interface SavedRef {
  task_id: string;
  x: number;
  y: number;
}

export function useFlowRefs(opts: {
  boardId: string | undefined;
  spaceId: string | undefined;
  zones: ZoneSpan[];
  localTaskIds: Set<string>;
  dependencyLinks: Map<string, TaskLinks> | undefined;
  enabled: boolean;
}) {
  const { boardId, spaceId, zones, localTaskIds, dependencyLinks, enabled } = opts;
  const queryClient = useQueryClient();
  const zoneByBoard = useMemo(() => new Map(zones.map((z) => [z.boardId, z])), [zones]);

  // --- Saved refs (put here by someone) -------------------------------------
  const savedKey = ["flow-refs", boardId];
  const saved = useQuery({
    queryKey: savedKey,
    enabled: enabled && !!boardId,
    queryFn: async (): Promise<SavedRef[]> => {
      if (API_ENABLED) {
        const { data } = await api.get<{ data: SavedRef[] | null }>(`/tasks/boards/${boardId}/flow/refs`);
        return data ?? [];
      }
      const { data, error } = await tasksRpc().rpc("flow_refs_list", { p_board_id: boardId });
      if (error) throw error;
      return (data as SavedRef[] | null) ?? [];
    },
  });
  const savedRefs = saved.data ?? [];

  // --- Links to tasks of other zones of this space ----------------------------
  const { autoIds, crossLinks } = useMemo(() => {
    const autoIds = new Set<string>();
    const crossLinks: DependencyPair[] = [];
    if (!dependencyLinks) return { autoIds, crossLinks };
    for (const [localId, links] of dependencyLinks) {
      if (!localTaskIds.has(localId)) continue;
      for (const r of links.waitsFor) {
        if (!r.otherBoard || !zoneByBoard.has(r.boardId) || r.boardId === boardId) continue;
        if (!r.zoneChain) autoIds.add(r.taskId);
        crossLinks.push({ blocking_task_id: r.taskId, blocked_task_id: localId, link_type: r.linkType, zone_chain: r.zoneChain });
      }
      for (const r of links.waitedBy) {
        if (!r.otherBoard || !zoneByBoard.has(r.boardId) || r.boardId === boardId) continue;
        if (!r.zoneChain) autoIds.add(r.taskId);
        crossLinks.push({ blocking_task_id: localId, blocked_task_id: r.taskId, link_type: r.linkType, zone_chain: r.zoneChain });
      }
    }
    return { autoIds, crossLinks };
  }, [dependencyLinks, localTaskIds, zoneByBoard, boardId]);

  const refIds = useMemo(() => {
    const ids = new Set(autoIds);
    for (const r of savedRefs) ids.add(r.task_id);
    for (const id of localTaskIds) ids.delete(id);
    return Array.from(ids).sort();
  }, [autoIds, savedRefs, localTaskIds]);

  // --- The ref tasks themselves ------------------------------------------------
  const rows = useQuery({
    queryKey: ["flow-ref-tasks", boardId, refIds],
    enabled: enabled && refIds.length > 0,
    queryFn: async () => {
      if (API_ENABLED) {
        const { data: all } = await api.post<{ data: TaskRow[] }>("/tasks/lookup", { ids: refIds });
        const tasks = (all ?? []).filter((t) => !t.is_archived);
        const statusIds = Array.from(new Set(tasks.map((t) => t.status_id)));
        const { data: statuses } = statusIds.length
          ? await api.post<{ data: { id: string; category: string }[] }>("/tasks/statuses/lookup", { ids: statusIds })
          : { data: [] };
        const category = new Map((statuses ?? []).map((st) => [st.id, st.category]));
        return tasks.map((task) => ({
          task,
          done: ["done", "closed"].includes(category.get(task.status_id) ?? ""),
        }));
      }
      const db = supabase.schema("tasks");
      const { data: tasks, error } = await db.from("tasks").select("*").in("id", refIds).eq("is_archived", false);
      if (error) throw error;
      const statusIds = Array.from(new Set((tasks ?? []).map((t) => t.status_id)));
      const { data: statuses, error: sErr } = statusIds.length
        ? await db.from("statuses").select("id, category").in("id", statusIds)
        : { data: [], error: null };
      if (sErr) throw sErr;
      const category = new Map((statuses ?? []).map((s) => [s.id, s.category as string]));
      return (tasks ?? []).map((task) => ({
        task: task as TaskRow,
        done: ["done", "closed"].includes(category.get(task.status_id) ?? ""),
      }));
    },
  });

  const pinnedIds = useMemo(() => new Set(savedRefs.map((r) => r.task_id)), [savedRefs]);
  const refs = useMemo((): FlowRef[] => {
    if (!enabled) return [];
    return (rows.data ?? [])
      .filter(({ task }) => task.board_id !== boardId && zoneByBoard.has(task.board_id))
      .map(({ task, done }) => ({
        task,
        boardId: task.board_id,
        zoneName: zoneLabel(zoneByBoard.get(task.board_id)),
        color: zoneColor(zones, task.board_id),
        done,
        pinned: pinnedIds.has(task.id),
      }));
  }, [enabled, rows.data, boardId, zoneByBoard, zones, pinnedIds]);

  const refIdSet = useMemo(() => new Set(refs.map((r) => r.task.id)), [refs]);
  const positions = useMemo(
    () => new Map(savedRefs.filter((r) => refIdSet.has(r.task_id)).map((r) => [r.task_id, { x: r.x, y: r.y }])),
    [savedRefs, refIdSet],
  );
  const links = useMemo(
    () => crossLinks.filter((l) => refIdSet.has(l.blocking_task_id) || refIdSet.has(l.blocked_task_id)),
    [crossLinks, refIdSet],
  );

  // --- Saving ---------------------------------------------------------------
  const onError = (error: unknown) => emitTaskError(extractErrorMessage(error, "تعذّر حفظ المخطط"));
  const save = useMutation({
    mutationFn: async (places: SavedRef[]) => {
      if (API_ENABLED) {
        await api.post(`/tasks/boards/${boardId}/flow/refs`, { refs: places });
        return;
      }
      const { error } = await tasksRpc().rpc("flow_refs_save", { p_board_id: boardId, p_refs: places });
      if (error) throw error;
    },
    onMutate: (places) => {
      queryClient.setQueryData<SavedRef[]>(savedKey, (old = []) => {
        const next = new Map(old.map((r) => [r.task_id, r]));
        for (const p of places) next.set(p.task_id, p);
        return Array.from(next.values());
      });
    },
    onError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: savedKey }),
  });
  const remove = useMutation({
    mutationFn: async (taskIds: string[]) => {
      if (API_ENABLED) {
        await api.post(`/tasks/boards/${boardId}/flow/refs/remove`, { task_ids: taskIds });
        return;
      }
      const { error } = await tasksRpc().rpc("flow_refs_remove", { p_board_id: boardId, p_task_ids: taskIds });
      if (error) throw error;
    },
    onMutate: (taskIds) => {
      queryClient.setQueryData<SavedRef[]>(savedKey, (old = []) => old.filter((r) => !taskIds.includes(r.task_id)));
    },
    onError,
    onSettled: () => queryClient.invalidateQueries({ queryKey: savedKey }),
  });

  // --- «نسخ كمرجع» — kept in this browser, so it survives going to another zone
  const [clip, setClipState] = useState<FlowRefClip | null>(readClip);
  const copy = (task: TaskRow) => {
    if (!boardId || !spaceId) return;
    const next: FlowRefClip = {
      taskId: task.id,
      title: task.title,
      boardId,
      spaceId,
      zoneName: zoneLabel(zoneByBoard.get(boardId)),
    };
    try {
      localStorage.setItem(CLIP_KEY, JSON.stringify(next));
    } catch {
      // storage blocked: the copy lives only on this page
    }
    setClipState(next);
  };
  /** The copied task, when it can be pasted here (another zone of this space, not already shown). */
  const pastable =
    clip && clip.spaceId === spaceId && clip.boardId !== boardId && zoneByBoard.has(clip.boardId) && !refIdSet.has(clip.taskId)
      ? clip
      : null;

  return {
    refs,
    links,
    positions,
    clip: pastable,
    copy,
    /** Put tasks of other zones here, at these places (also moves them). */
    place: (places: SavedRef[]) => places.length > 0 && save.mutate(places),
    /** Take tasks put here away (a linked one stays, shown for its link). */
    unpin: (taskIds: string[]) => taskIds.length > 0 && remove.mutate(taskIds),
  };
}

export type FlowRefsApi = ReturnType<typeof useFlowRefs>;
