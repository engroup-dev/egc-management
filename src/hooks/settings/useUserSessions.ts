import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";
import { REALTIME_ENABLED, subscribePrivate } from "../../lib/realtime";
import type { Database } from "../../lib/supabase";

const SESSIONS_QUERY_KEY = ["user-sessions"];

export interface UserSessionRow {
  id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  app_id: string;
  app_label: string;
  app_version: string;
  platform: string;
  platform_label: string;
  os_version: string | null;
  locale: string | null;
  device_id: string | null;
  last_seen_at: string;
  first_seen_at: string;
  is_online: boolean;
}

const APP_LABELS: Record<string, string> = {
  electron: "تطبيق سطح المكتب",
  company_rn: "تطبيق الشركة (جوال)",
  client_rn: "تطبيق العملاء (جوال)",
};

const PLATFORM_LABELS: Record<string, string> = {
  ios: "iOS",
  android: "Android",
  darwin: "macOS",
  win32: "Windows",
  linux: "Linux",
  web: "ويب",
};

// A session counts as "online" if it's checked in within this window —
// the app pings every 5 minutes while open, so allow some slack.
const ONLINE_THRESHOLD_MS = 10 * 60 * 1000;

type SessionRecord = Database["app"]["Tables"]["user_sessions"]["Row"];
type SessionUser = { id: string; first_name: string; last_name: string | null; email: string | null };

const toRows = (sessions: SessionRecord[], users: SessionUser[]): UserSessionRow[] => {
  const usersById = new Map(users.map((u) => [u.id, u]));
  const now = Date.now();

  return sessions.map((s) => {
    const user = usersById.get(s.user_id);

    return {
      id: s.id,
      user_id: s.user_id,
      user_name: user
        ? `${user.first_name} ${user.last_name ?? ""}`.trim()
        : "مستخدم غير معروف",
      user_email: user?.email ?? "-",
      app_id: s.app_id,
      app_label: APP_LABELS[s.app_id] ?? s.app_id,
      app_version: s.app_version,
      platform: s.platform,
      platform_label: PLATFORM_LABELS[s.platform] ?? s.platform,
      os_version: s.os_version,
      locale: s.locale,
      device_id: s.device_id,
      last_seen_at: s.last_seen_at,
      first_seen_at: s.first_seen_at,
      is_online: now - new Date(s.last_seen_at).getTime() < ONLINE_THRESHOLD_MS,
    };
  });
};

const fetchUserSessions = async (): Promise<UserSessionRow[]> => {
  if (API_ENABLED) {
    // Sessions (latest seen first) and their users in one call.
    const res = await api.get<{ data: { sessions: SessionRecord[]; users: SessionUser[] } }>("/sessions");
    const sessions = res.data?.sessions ?? [];
    if (sessions.length === 0) return [];
    return toRows(sessions, res.data?.users ?? []);
  }

  const { data: sessions, error: sessionsError } = await supabase
    .schema("app")
    .from("user_sessions")
    .select("*")
    .order("last_seen_at", { ascending: false });

  if (sessionsError) throw sessionsError;
  if (!sessions || sessions.length === 0) return [];

  const userIds = Array.from(new Set(sessions.map((s) => s.user_id)));

  const { data: users, error: usersError } = await supabase
    .from("users")
    .select("id, first_name, last_name, email")
    .in("id", userIds);

  if (usersError) throw usersError;

  return toRows(sessions, users ?? []);
};

export const useUserSessions = () => {
  const queryClient = useQueryClient();

  // Push updates: any insert/update/delete on app.user_sessions (new session,
  // heartbeat, etc.) refetches immediately instead of waiting on the interval.
  useEffect(() => {
    // Reverb: session.changed on "sessions" (company accounts only).
    if (REALTIME_ENABLED) {
      return subscribePrivate("sessions", "session.changed", () => {
        queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
      });
    }

    // No Supabase behind a test build: the poll below still refreshes the list.
    if (__TEST_BUILD__) return;

    const channel = supabase
      .channel("user-sessions-changes")
      .on(
        "postgres_changes",
        { event: "*", schema: "app", table: "user_sessions" },
        () => {
          queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient]);

  return useQuery({
    queryKey: SESSIONS_QUERY_KEY,
    queryFn: fetchUserSessions,
    // Fallback poll: catches a device going quiet (no more heartbeats to
    // trigger a push) so "متصل الآن" still flips to offline on its own.
    refetchInterval: 60 * 1000,
  });
};
