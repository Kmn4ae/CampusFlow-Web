import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
