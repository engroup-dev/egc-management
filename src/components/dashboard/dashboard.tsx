// src/renderer/components/Dashboard.tsx
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { signOutUser } from "../../lib/auth";
import { supabase } from "../../lib/supabaseClient";
import { API_AUTH } from "../../lib/apiClient";
import { useAuth } from "../../hooks/useAuth";

const Dashboard = () => {
  const [session, setSession] = useState<Session | null>(null); // State to hold the user session
  // API_AUTH: no Supabase session; the signed-in user comes from AuthProvider.
  const { user, logout } = useAuth();

  // Listen for authentication state changes
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setSession(session);
      }
    );

    return () => {
      authListener?.subscription?.unsubscribe();
    };
  }, []);

  const handleLogout = async () => {
    if (API_AUTH) return logout();
    await signOutUser();
    // The AppRouter's listener will catch the state change and redirect automatically
  };

  return (
    <div className="bg-green-200" style={{ padding: "20px" }}>
      <h2>اهلا {API_AUTH ? user?.email : session?.user?.email}!</h2>
      <p>لقد قمت بتسجيل الدخول.</p>
      <button onClick={handleLogout}>تسجيل الخروج</button>
    </div>
  );
};

export default Dashboard;
