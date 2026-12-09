import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";

const EXPIRED_NOTICE = "세션이 만료되어 로그아웃되었습니다. 다시 로그인해 주세요.";

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const userSignOut = useRef(false);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === "SIGNED_IN") setNotice(null);
      if (event === "SIGNED_OUT") {
        if (!userSignOut.current) setNotice(EXPIRED_NOTICE);
        userSignOut.current = false;
      }
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<string | null> => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (!error) return null;
    return error.status === 400
      ? "이메일 또는 비밀번호가 올바르지 않습니다."
      : "로그인 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.";
  }, []);

  const signOut = useCallback(async () => {
    userSignOut.current = true;
    // Offline / 5xx keeps the session on a global sign-out; clear this browser's session regardless
    const { error } = await supabase.auth.signOut();
    if (error) await supabase.auth.signOut({ scope: "local" });
    userSignOut.current = false;
  }, []);

  return { session, loading, notice, signIn, signOut };
}
