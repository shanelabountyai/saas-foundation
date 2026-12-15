import { log } from '@/core/log';
import { sessionFor, type SessionCtx, type SignInMethod } from './session';

// Where a signed-in user lands (v1.7.1, #31). Every sign-in path (magic link, SSO callback, demo, TOTP, recovery code,
// /login/mfa when already verified) asks the clone's `afterSignIn` hook (clone-owned src/app/org-hooks.ts) through
// landingFor() below. The hook returns a path; the template takes only a same-origin one. Anything else, or a hook that
// throws or hangs past LANDING_HOOK_MS, lands on DEFAULT_LANDING and is logged, so a clone bug can never turn a sign-in
// into an open redirect or a failed sign-in. A landing grants nothing: the page there runs its own guard (membership,
// Require SSO, MFA).

export const DEFAULT_LANDING = '/onboarding';

/** What the hook is told about the person who just signed in. Frozen: the hook cannot edit it. */
export type SignedIn = { readonly userId: string; readonly email: string; readonly method: SignInMethod; readonly isDemo: boolean };

/** The clone's hook: a same-origin path (`/o/acme`), never a URL. */
export type AfterSignIn = (user: SignedIn) => Promise<string> | string;

const BASE = 'http://landing.invalid';
const MAX = 2048;

/**
 * `p` as a same-origin path, or null. Refused: anything but a string; an empty or over-long one; anything not starting
 * with exactly one `/` (a URL, `//host`, a relative path); a backslash, whitespace or control character anywhere
 * (browsers read `/\host` as `//host` and strip tabs and newlines); a path whose dot segments normalise to `//host`.
 * The result is the normalised path, query and fragment, so what is checked is what is sent.
 */
export function safeLandingPath(p: unknown): string | null {
  if (typeof p !== 'string' || p.length === 0 || p.length > MAX) return null;
  if (p[0] !== '/' || p[1] === '/') return null;
  if (/[\\\s\u0000-\u001f\u007f]/.test(p)) return null;
  let u: URL;
  try {
    u = new URL(p, BASE);
  } catch {
    return null;
  }
  if (u.origin !== BASE) return null;
  const out = `${u.pathname}${u.search}${u.hash}`;
  return out.startsWith('//') || out.length > MAX ? null : out;
}

type Who = Pick<SessionCtx, 'userId' | 'email' | 'method' | 'isDemo'> & { pendingMfa: boolean };

/** How long a sign-in waits for the hook. The session cookie only reaches the browser when the response is sent, and the
 *  link or SSO state is already spent, so a hook that hangs must not hold the sign-in: after this it lands on the default. */
export const LANDING_HOOK_MS = 2_000;

const errorName = (e: unknown) => {
  try {
    return String((e as Error)?.name ?? 'unknown');
  } catch {
    return 'unknown';
  }
};

/**
 * The path a finished sign-in redirects to. A session still waiting for its TOTP code never reaches the hook: it lands
 * on DEFAULT_LANDING, whose guard sends it to /login/mfa, as before v1.7.1; the hook runs once the code is accepted.
 * Never throws: a hook that throws, rejects, takes longer than `limitMs` or answers with anything but a same-origin path
 * lands on DEFAULT_LANDING, logged by error name or type only.
 */
export async function landingFor(who: Who, hook: AfterSignIn, limitMs = LANDING_HOOK_MS): Promise<string> {
  if (who.pendingMfa) return DEFAULT_LANDING;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = Symbol('late');
  let got: unknown;
  try {
    got = await Promise.race([
      Promise.resolve().then(() => hook(Object.freeze({ userId: who.userId, email: who.email, method: who.method, isDemo: who.isDemo }))),
      new Promise((r) => (timer = setTimeout(() => r(late), limitMs))),
    ]);
  } catch (e) {
    log('auth.landing_hook_failed', { error: errorName(e) });
    return DEFAULT_LANDING;
  } finally {
    clearTimeout(timer);
  }
  if (got === late) {
    log('auth.landing_hook_timeout', { ms: limitMs });
    return DEFAULT_LANDING;
  }
  const safe = safeLandingPath(got);
  if (safe === null) log('auth.landing_refused', { type: typeof got });
  return safe ?? DEFAULT_LANDING;
}

/** For the sign-in routes, which hold the new session's raw token. Never throws: the cookie is already set. */
export async function landingForToken(token: string, hook: AfterSignIn, limitMs = LANDING_HOOK_MS): Promise<string> {
  try {
    const s = await sessionFor(token);
    return s ? await landingFor({ ...s, pendingMfa: s.totpEnrolled && !s.mfaAt }, hook, limitMs) : DEFAULT_LANDING;
  } catch (e) {
    log('auth.landing_failed', { error: errorName(e) });
    return DEFAULT_LANDING;
  }
}
