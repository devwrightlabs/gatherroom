import { isRecord, requestWrite } from './writes';
export interface PiInitConfig {
  version: '2.0';
  sandbox?: true;
}

export interface PiUser {
  uid: string;
  username: string;
}

export interface SandboxDetectContext {
  hostname?: string;
  referrer?: string;
  ancestorOrigins?: readonly string[] | ArrayLike<string>;
}

function isSandboxOrigin(raw: string | undefined | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.hostname === 'sandbox.minepi.com';
  } catch {
    return false;
  }
}

export function isPiSandbox(ctx?: SandboxDetectContext): boolean {
  const hostname =
    ctx?.hostname ??
    (typeof window !== 'undefined' && window.location ? window.location.hostname : '');
  if (hostname === 'sandbox.minepi.com') return true;

  const referrer =
    ctx?.referrer ?? (typeof document !== 'undefined' ? document.referrer : '');
  if (isSandboxOrigin(referrer)) return true;

  const ancestors =
    ctx?.ancestorOrigins ??
    (typeof window !== 'undefined' && window.location ? window.location.ancestorOrigins : undefined);
  if (ancestors && typeof ancestors.length === 'number') {
    for (let i = 0; i < ancestors.length; i++) {
      if (isSandboxOrigin(ancestors[i])) return true;
    }
  }
  return false;
}

export function getPiInitConfig(ctx?: SandboxDetectContext): PiInitConfig {
  return isPiSandbox(ctx) ? { version: '2.0', sandbox: true } : { version: '2.0' };
}

let initialized = false;

export function initPiSdk(): boolean {
  if (typeof window === 'undefined') return false;
  const Pi = (window as any).Pi;
  if (!Pi || typeof Pi.init !== 'function') return false;
  if (!initialized) {
    Pi.init(getPiInitConfig());
    initialized = true;
  }
  return true;
}

export async function signInWithPi(): Promise<{ user: PiUser; sessionToken: string }> {
  const Pi = typeof window !== 'undefined' ? (window as any).Pi : null;
  if (!Pi || typeof Pi.authenticate !== 'function') {
    throw new Error('Open GatherRoom inside Pi Browser or Pi Developer Portal Sandbox to sign in with Pi.');
  }
  initPiSdk();
  const auth = await Pi.authenticate(['username', 'payments'], () => {});
  const accessToken = auth?.accessToken;
  if (!accessToken || typeof accessToken !== 'string') {
    throw new Error('Pi Wallet did not return an access token.');
  }
  const result = await requestWrite<{ user: PiUser; sessionToken: string }>({
    path: '/api/auth/pi',
    body: { accessToken },
    expect: { user: 'object', sessionToken: 'string' },
    validate: (data) =>
      isRecord(data.user) &&
      typeof data.user.uid === 'string' &&
      typeof data.user.username === 'string' &&
      typeof data.sessionToken === 'string' &&
      data.sessionToken.length > 0,
  });
  if (!result.ok) throw result.error;
  return result.data;
}
