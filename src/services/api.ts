import type { AuthPayload, User } from '../types';

// In-memory Secure Token Vault (never stored in localStorage/sessionStorage)
class MemoryTokenVault {
  accessToken: string | null = null;
  refreshToken: string | null = null;
  user: User | null = null;
  impersonatedBy: User | null = null;
  deviceFingerprint: string;

  constructor() {
    this.deviceFingerprint =
      typeof navigator !== 'undefined'
        ? `web-${navigator.platform}-${navigator.language}`.slice(0, 48)
        : 'web-client';
  }

  setAuth(payload: AuthPayload) {
    this.accessToken = payload.accessToken;
    this.refreshToken = payload.refreshToken;
    this.user = payload.user;
    this.impersonatedBy = payload.impersonatedBy || null;
  }

  clear() {
    this.accessToken = null;
    this.refreshToken = null;
    this.user = null;
    this.impersonatedBy = null;
  }
}

export const tokenVault = new MemoryTokenVault();

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `idem_${crypto.randomUUID()}`;
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function tryRefreshToken(): Promise<boolean> {
  if (!tokenVault.refreshToken) return false;
  try {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokenVault.refreshToken }),
    });
    if (!res.ok) {
      tokenVault.clear();
      return false;
    }
    const data = (await res.json()) as AuthPayload;
    tokenVault.setAuth(data);
    return true;
  } catch {
    return false;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const buildHeaders = () => {
    const h = new Headers(options.headers || {});
    if (!h.has('Content-Type') && options.body) {
      h.set('Content-Type', 'application/json');
    }
    if (tokenVault.accessToken) {
      h.set('Authorization', `Bearer ${tokenVault.accessToken}`);
    }
    h.set('X-Device-Fingerprint', tokenVault.deviceFingerprint);
    return h;
  };

  let res = await fetch(path, { ...options, headers: buildHeaders() });
  if (res.status === 401 && tokenVault.refreshToken) {
    const refreshed = await tryRefreshToken();
    if (refreshed) {
      res = await fetch(path, { ...options, headers: buildHeaders() });
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erreur HTTP ${res.status}`);
  }
  return data as T;
}
