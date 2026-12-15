import { log } from '@/core/log';
import { sessionFor, type SessionCtx, type SignInMethod } from './session';

// Where a signed-in user lands (v1.7.1, #31). Every sign-in path (magic link, SSO callback, demo, TOTP, recovery code,
// /login/mfa when already verified) asks the clone's `afterSignIn` hook (clone-owned src/app/org-hooks.ts) through
// landingFor() below. The hook returns a path; the template takes only a same-origin one. Anything else, or a hook that
// throws, lands on DEFAULT_LANDING and is logged, so a clone bug can never turn a sign-in into an open redirect or a
// failed sign-in. A landing grants nothing: the page there runs its own guard (membership, Require SSO, MFA).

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

/**
 * The path a finished sign-in redirects to. A session still waiting for its TOTP code never reaches the hook: it lands
 * on DEFAULT_LANDING, whose guard sends it to /login/mfa, as before v1.7.1; the hook runs once the code is accepted.
 */
export async function landingFor(who: Who, hook: AfterSignIn): Promise<string> {
  if (who.pendingMfa) return DEFAULT_LANDING;
  let got: unknown;
  try {
    got = await hook(Object.freeze({ userId: who.userId, email: who.email, method: who.method, isDemo: who.isDemo }));
  } catch (e) {
    log('auth.landing_hook_failed', { error: (e as Error)?.name ?? 'unknown' });
    return DEFAULT_LANDING;
  }
  const safe = safeLandingPath(got);
  if (safe === null) log('auth.landing_refused', { type: typeof got });
  return safe ?? DEFAULT_LANDING;
}

/** For the sign-in routes, which hold the new session's raw token. */
export async function landingForToken(token: string, hook: AfterSignIn): Promise<string> {
  const s = await sessionFor(token);
  return s ? landingFor({ ...s, pendingMfa: s.totpEnrolled && !s.mfaAt }, hook) : DEFAULT_LANDING;
}
