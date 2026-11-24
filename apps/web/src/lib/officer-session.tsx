"use client";

import type { OfficerConfig, OfficerProfile } from "@govnav/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { agentUrl, ApiError } from "@/lib/api";
import { firebaseAuth, firebaseConfigured } from "@/lib/firebase";

/** Same key the Form Studio has used for the access code, so both stay signed in together. */
const CODE_KEY = "govnav-officer-token";

export type OfficerStatus = "loading" | "signed-out" | "signed-in";
export type OfficerError = "notAllowed" | "failed" | "disabled" | null;

interface OfficerSession {
  status: OfficerStatus;
  officer: OfficerProfile | null;
  config: OfficerConfig | null;
  /** Google sign-in is offered only when both this build and the API are configured for it. */
  googleAvailable: boolean;
  error: OfficerError;
  signInWithGoogle: () => Promise<void>;
  signInWithCode: (code: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Fresh auth headers for an officer API call. */
  authHeaders: () => Promise<Record<string, string>>;
  /** JSON call to an officer endpoint. Throws ApiError; a 401 signs the officer out. */
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
  /** Raw call (e.g. PDF downloads). Same auth and error handling as `request`. */
  fetchRaw: (path: string, init?: RequestInit) => Promise<Response>;
}

const Ctx = createContext<OfficerSession | null>(null);

const codeStore = {
  get: (): string | null => {
    try {
      return sessionStorage.getItem(CODE_KEY);
    } catch {
      return null;
    }
  },
  set: (v: string) => {
    try {
      sessionStorage.setItem(CODE_KEY, v);
    } catch {
      /* private mode: stays signed in for this page only */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(CODE_KEY);
    } catch {
      /* ignore */
    }
  },
};

async function whoAmI(headers: Record<string, string>): Promise<OfficerProfile> {
  let res: Response;
  try {
    res = await fetch(agentUrl("/v1/officer/me"), { headers });
  } catch {
    throw new ApiError(0, "network");
  }
  if (res.status === 403) throw new ApiError(403, "bad_input");
  if (!res.ok) throw new ApiError(res.status, res.status === 401 ? "bad_input" : "server");
  return (await res.json()) as OfficerProfile;
}

export function OfficerSessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<OfficerStatus>("loading");
  const [officer, setOfficer] = useState<OfficerProfile | null>(null);
  const [config, setConfig] = useState<OfficerConfig | null>(null);
  const [error, setError] = useState<OfficerError>(null);
  const codeRef = useRef<string | null>(null);

  const googleAvailable = Boolean(firebaseConfigured && config?.googleSignIn);

  const signedOut = useCallback((err: OfficerError = null) => {
    codeRef.current = null;
    setOfficer(null);
    setError(err);
    setStatus("signed-out");
  }, []);

  // Start-up: learn the server's sign-in methods, then restore a Google or code session.
  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    (async () => {
      let cfg: OfficerConfig;
      try {
        const res = await fetch(agentUrl("/v1/officer/config"));
        if (!res.ok) throw new Error(String(res.status));
        cfg = (await res.json()) as OfficerConfig;
      } catch {
        if (alive) signedOut("failed");
        return;
      }
      if (!alive) return;
      setConfig(cfg);
      if (!cfg.googleSignIn && !cfg.accessCode) {
        signedOut("disabled");
        return;
      }
      const saved = cfg.accessCode ? codeStore.get() : null;
      if (saved) {
        try {
          const me = await whoAmI({ "x-officer-token": saved });
          if (!alive) return;
          codeRef.current = saved;
          setOfficer(me);
          setStatus("signed-in");
          return;
        } catch {
          codeStore.clear();
        }
      }
      if (firebaseConfigured && cfg.googleSignIn) {
        const [{ onIdTokenChanged }, auth] = await Promise.all([import("firebase/auth"), firebaseAuth()]);
        if (!alive) return;
        unsubscribe = onIdTokenChanged(auth, (user) => {
          if (!user) {
            if (!codeRef.current) signedOut(null);
            return;
          }
          void user
            .getIdToken()
            .then((token) => whoAmI({ authorization: `Bearer ${token}` }))
            .then((me) => {
              if (!alive) return;
              setOfficer(me);
              setError(null);
              setStatus("signed-in");
            })
            .catch(async (e: unknown) => {
              const { signOut } = await import("firebase/auth");
              await signOut(auth).catch(() => undefined);
              if (alive) signedOut(e instanceof ApiError && e.status === 403 ? "notAllowed" : "failed");
            });
        });
      } else if (alive) {
        signedOut(null);
      }
    })();
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [signedOut]);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    try {
      const [{ GoogleAuthProvider, signInWithPopup }, auth] = await Promise.all([
        import("firebase/auth"),
        firebaseAuth(),
      ]);
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      setStatus("loading");
      await signInWithPopup(auth, provider); // onIdTokenChanged finishes the sign-in
    } catch {
      signedOut("failed");
    }
  }, [signedOut]);

  const signInWithCode = useCallback(
    async (code: string) => {
      setError(null);
      const trimmed = code.trim();
      if (!trimmed) return;
      try {
        const me = await whoAmI({ "x-officer-token": trimmed });
        codeStore.set(trimmed);
        codeRef.current = trimmed;
        setOfficer(me);
        setStatus("signed-in");
      } catch (e) {
        signedOut(e instanceof ApiError && e.status === 0 ? "failed" : "notAllowed");
      }
    },
    [signedOut],
  );

  const signOut = useCallback(async () => {
    codeStore.clear();
    if (firebaseConfigured) {
      const [{ signOut: fbSignOut }, auth] = await Promise.all([import("firebase/auth"), firebaseAuth()]);
      await fbSignOut(auth).catch(() => undefined);
    }
    signedOut(null);
  }, [signedOut]);

  const authHeaders = useCallback(async (): Promise<Record<string, string>> => {
    if (codeRef.current) return { "x-officer-token": codeRef.current };
    if (firebaseConfigured) {
      const auth = await firebaseAuth();
      const token = await auth.currentUser?.getIdToken();
      if (token) return { authorization: `Bearer ${token}` };
    }
    return {};
  }, []);

  const fetchRaw = useCallback(
    async (path: string, init: RequestInit = {}) => {
      const headers = { ...(await authHeaders()), ...((init.headers as Record<string, string>) ?? {}) };
      if (init.body && !(init.body instanceof FormData) && !("content-type" in headers)) {
        headers["content-type"] = "application/json";
      }
      let res: Response;
      try {
        res = await fetch(agentUrl(path), { ...init, headers });
      } catch {
        throw new ApiError(0, "network");
      }
      if (res.status === 401) {
        signedOut(null);
        throw new ApiError(401, "bad_input");
      }
      if (res.status === 403) throw new ApiError(403, "bad_input");
      if (res.status === 404) throw new ApiError(404, "not_found");
      if (res.status === 429) throw new ApiError(429, "rate_limited");
      if (res.status === 503) throw new ApiError(503, "unavailable");
      if (!res.ok) {
        const err = new ApiError(res.status, res.status === 422 || res.status === 415 ? "bad_input" : "server");
        (err as ApiError & { detail?: unknown }).detail = (await res.json().catch(() => null))?.detail;
        throw err;
      }
      return res;
    },
    [authHeaders, signedOut],
  );

  const request = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => (await (await fetchRaw(path, init)).json()) as T,
    [fetchRaw],
  );

  const value = useMemo<OfficerSession>(
    () => ({
      status,
      officer,
      config,
      googleAvailable,
      error,
      signInWithGoogle,
      signInWithCode,
      signOut,
      authHeaders,
      request,
      fetchRaw,
    }),
    [status, officer, config, googleAvailable, error, signInWithGoogle, signInWithCode, signOut, authHeaders, request, fetchRaw],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOfficer(): OfficerSession {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOfficer must be used inside <OfficerSessionProvider> (app/officer/layout.tsx)");
  return v;
}
