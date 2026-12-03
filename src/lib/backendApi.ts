import { auth } from "@/lib/firebase";

export const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

/**
 * fetch() wrapper for the EMS Python backend.
 * Attaches the signed-in user's Firebase ID token so the backend can verify
 * the caller (the backend rejects requests without a valid admin token).
 */
export async function backendFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = await auth.currentUser?.getIdToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(`${BACKEND_URL}${path}`, { ...init, headers });
}
