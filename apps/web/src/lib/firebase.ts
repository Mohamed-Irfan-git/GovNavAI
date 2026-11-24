import type { Auth } from "firebase/auth";

/**
 * Firebase is used only for officer Google sign-in. The SDK is loaded on demand,
 * so citizens never download it. The web config is public by design; the API
 * verifies every ID token and checks the officer allow-list itself.
 */
const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export const firebaseConfigured = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);

let authPromise: Promise<Auth> | null = null;

export function firebaseAuth(): Promise<Auth> {
  if (!firebaseConfigured) return Promise.reject(new Error("firebase is not configured"));
  authPromise ??= (async () => {
    const [{ getApps, initializeApp }, { getAuth }] = await Promise.all([import("firebase/app"), import("firebase/auth")]);
    const app = getApps()[0] ?? initializeApp(config as Required<typeof config>);
    return getAuth(app);
  })();
  return authPromise;
}
