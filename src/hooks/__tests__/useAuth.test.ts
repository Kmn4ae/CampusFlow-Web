import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cached } from "../../lib/db/cache";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../useAuth";

vi.mock("../../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      onAuthStateChange: vi.fn(),
      signInWithOAuth: vi.fn(),
      signInWithPassword: vi.fn(),
      signOut: vi.fn(),
    },
  },
}));

const auth = vi.mocked(supabase.auth, true);

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  auth.getSession.mockResolvedValue({ data: { session: null } } as never);
  auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } } as never);
});

describe("signInWithGoogle", () => {
  it("calls OAuth with the origin redirect and returns null", async () => {
    auth.signInWithOAuth.mockResolvedValue({ error: null } as never);
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await expect(result.current.signInWithGoogle()).resolves.toBeNull();
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
  });

  it.each([
    [`/invite/${"a1".repeat(32)}`, `/invite/${"a1".repeat(32)}`],
    ["/ledger", ""],
    [`/invite/${"a1".repeat(32)}/x`, ""],
  ])("comes back to an invite address only (%s)", async (path, back) => {
    window.history.replaceState(null, "", path);
    auth.signInWithOAuth.mockResolvedValue({ error: null } as never);
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await result.current.signInWithGoogle();
    expect(auth.signInWithOAuth).toHaveBeenLastCalledWith({ provider: "google", options: { redirectTo: window.location.origin + back } });
  });

  it("returns a Korean message on error", async () => {
    auth.signInWithOAuth.mockResolvedValue({ error: { message: "x" } } as never);
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await expect(result.current.signInWithGoogle()).resolves.toBe(
      "구글 로그인을 시작할 수 없습니다. 잠시 후 다시 시도해 주세요.",
    );
  });
});

describe("OAuth error return", () => {
  it.each(["/?error=access_denied", "/#error=server_error&error_description=Database+error"])(
    "sets notice and cleans the URL (%s)",
    async (url) => {
      window.history.replaceState(null, "", url);
      const { result } = renderHook(() => useAuth());
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.notice).toBe("구글 로그인에 실패했습니다. 운영자에게 등록된 계정인지 확인해 주세요.");
      expect(window.location.search + window.location.hash).toBe("");
    },
  );

  it("leaves notice empty on a normal URL", async () => {
    const { result } = renderHook(() => useAuth());
    await act(async () => {});
    expect(result.current.notice).toBeNull();
  });
});

describe("bare # after an OAuth return", () => {
  it("is removed from the address, keeping the path and query", async () => {
    window.history.replaceState({ idx: 3 }, "", "/ledger?x=1#");
    renderHook(() => useAuth());
    await act(async () => {});
    expect(window.location.href.endsWith("#")).toBe(false);
    expect(window.location.pathname + window.location.search).toBe("/ledger?x=1");
    expect(window.history.state).toEqual({ idx: 3 }); // the router's own state is kept
  });
});

describe("failure paths", () => {
  it("a failed session read ends loading (signed-out screen, not an endless spinner)", async () => {
    auth.getSession.mockRejectedValue(new Error("storage"));
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.session).toBeNull();
  });

  it("a thrown sign-out does not leave the next expiry looking like a deliberate sign-out", async () => {
    let listener: (event: string, session: null) => void = () => {};
    auth.onAuthStateChange.mockImplementation(((cb: typeof listener) => {
      listener = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }) as never);
    auth.signOut.mockRejectedValue(new Error("network"));
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await expect(result.current.signOut()).rejects.toThrow("network");
    act(() => listener("SIGNED_OUT", null)); // the session later expires by itself
    expect(result.current.notice).toBe("세션이 만료되어 로그아웃되었습니다. 다시 로그인해 주세요.");
  });

  it("signing in or out forgets what was read for the previous account", async () => {
    let listener: (event: string, session: null) => void = () => {};
    auth.onAuthStateChange.mockImplementation(((cb: typeof listener) => {
      listener = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }) as never);
    const load = vi.fn(() => Promise.resolve(1));
    renderHook(() => useAuth());
    await cached("inbox:1", load);
    act(() => listener("TOKEN_REFRESHED", null));
    await cached("inbox:1", load);
    expect(load).toHaveBeenCalledTimes(1); // a token refresh keeps it
    act(() => listener("SIGNED_OUT", null));
    await cached("inbox:1", load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
