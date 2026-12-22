import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { clearDbCache } from "../lib/db/cache";
import { inviteReturnPath } from "../lib/officers";
import { supabase } from "../lib/supabase";

const OAUTH_FAILED_NOTICE = "구글 로그인에 실패했습니다. 운영자에게 등록된 계정인지 확인해 주세요.";
const EXPIRED_NOTICE = "세션이 만료되어 로그아웃되었습니다. 다시 로그인해 주세요.";

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const userSignOut = useRef(false);

  useEffect(() => {
    let active = true;
    // OAuth failure comes back as ?error=... or #error=... (e.g. sign-up blocked for an unregistered account)
    const { search, hash, pathname } = window.location;
    const failed = [search, hash].some((part) => {
      const params = new URLSearchParams(part.replace(/^[?#]/, ""));
      return params.has("error") || params.has("error_description");
    });
    if (failed) {
      setNotice(OAUTH_FAILED_NOTICE);
      window.history.replaceState(null, "", pathname);
    }
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        // After an OAuth return the library clears the fragment but leaves a bare "#" in the address
        if (window.location.href.endsWith("#")) window.history.replaceState(window.history.state, "", pathname + search);
        setSession(data.session);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false); // a failed read is a signed-out screen, not an endless spinner
      });
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") clearDbCache(); // never show one account's reads to the next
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

  const signInWithGoogle = useCallback(async (): Promise<string | null> => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + inviteReturnPath(window.location.pathname) },
    });
    return error ? "구글 로그인을 시작할 수 없습니다. 잠시 후 다시 시도해 주세요." : null;
  }, []);

  const signOut = useCallback(async () => {
    userSignOut.current = true;
    try {
      // Offline / 5xx keeps the session on a global sign-out; clear this browser's session regardless
      const { error } = await supabase.auth.signOut();
      if (error) await supabase.auth.signOut({ scope: "local" });
    } finally {
      userSignOut.current = false; // a thrown sign-out must not make the next expiry look like a deliberate one
    }
  }, []);

  return { session, loading, notice, signIn, signInWithGoogle, signOut };
}
