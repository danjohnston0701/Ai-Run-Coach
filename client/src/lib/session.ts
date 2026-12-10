// Signed-in user on the web app: localStorage "userProfile" = { ...user, token } (same shape Login.tsx stores).

export function getAuthToken(): string | null {
  try {
    const parsed = JSON.parse(localStorage.getItem("userProfile") || "null");
    return parsed?.token ?? null;
  } catch {
    return null;
  }
}

export function getSignedInUser(): { id?: string; name?: string; email?: string } | null {
  try {
    const parsed = JSON.parse(localStorage.getItem("userProfile") || "null");
    return parsed?.token ? (parsed.user ? { ...parsed.user } : parsed) : null;
  } catch {
    return null;
  }
}

/** Store a login/register reply ({ user, token }) the way the rest of the web app reads it. */
export function saveSession(reply: { user?: any; token?: string }) {
  const user = reply.user ? { ...reply.user, token: reply.token } : reply;
  localStorage.setItem("userProfile", JSON.stringify(user));
}

export function signOut() {
  localStorage.removeItem("userProfile");
}

/** fetch with the signed-in user's token. */
export function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  return fetch(url, { ...init, headers });
}
