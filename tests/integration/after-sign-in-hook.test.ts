// v1.7.1 (#31): the clone hook `afterSignIn` (clone-owned src/app/org-hooks.ts) decides where a fully signed-in user
// lands. Default: /onboarding, as before. The template takes only a same-origin path from it (core/auth/landing.ts):
// anything else, or a hook that throws, lands on /onboarding. A pending-MFA session never reaches the hook, and a
// landing grants nothing: the page there still runs its own guard (membership, MFA; Require SSO is in INV-36's file,
// which goes with the sso module, as do the SSO callback's cases).
import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sealSecret } from '@/core/auth/secret-box';
import { DEFAULT_LANDING, landingFor, safeLandingPath, type SignedIn } from '@/core/auth/landing';
import { requestLink } from '@/core/auth/link';
import { SESSION_COOKIE } from '@/core/auth/session';
import { requireOrg } from '@/core/authz/guards';
import { now } from '@/core/clock';
import { dbSystem as db } from '@/core/db/system'; // fixtures run as the owner role (RLS enforce leg)
import { env } from '@/core/env';
import { codeFor, resetAuthTables, signInAs } from '../helpers/auth';
import { jar, NavSignal } from '../helpers/next';

vi.hoisted(() => {
  process.env.DEMO_MODE = '1'; // env.ts parses process.env at import; /demo/signin 404s without it
});

// The routes import the clone's hook; each test swaps in the clone it wants (default: the real one).
const hook = vi.hoisted(() => ({ fn: null as null | ((u: unknown) => unknown), calls: [] as unknown[] }));
vi.mock('@/app/org-hooks', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/app/org-hooks')>();
  return {
    ...real,
    afterSignIn: (u: SignedIn) => {
      hook.calls.push(u);
      return hook.fn ? hook.fn(u) : real.afterSignIn(u);
    },
  };
});
const { POST: redeem } = await import('@/app/(public)/login/redeem/route');
const { POST: demoSignin } = await import('@/app/(public)/demo/signin/route');
const { submitTotp, submitRecoveryCode } = await import('@/app/(public)/login/mfa/actions');
const { default: MfaPage } = await import('@/app/(public)/login/mfa/page');

const ORIGIN = new URL(env.APP_URL).origin;
const form = (path: string, fields: Record<string, string>) =>
  new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' }, body: new URLSearchParams(fields) });
const landed = (res: Response) => {
  expect(res.status).toBe(303);
  const to = new URL(res.headers.get('location')!);
  expect(to.origin).toBe(ORIGIN);
  return to.pathname + to.search + to.hash;
};
const redirectOf = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(NavSignal);
  return (e as NavSignal).to;
};

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
let ada: { id: string };
let org: { id: string; slug: string };

async function linkToken(email: string) {
  await requestLink(email, '10.0.0.1');
  const m = await db.capturedMessage.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
  return m.body.match(/\/login\/([\w-]+)/)![1]!;
}

beforeEach(async () => {
  hook.fn = null;
  hook.calls = [];
  await resetAuthTables();
  org = await db.org.create({ data: { slug: 'only-co', name: 'Only Co' }, select: { id: true, slug: true } });
  ada = await db.user.create({ data: { email: 'ada@example.test' } });
  await db.membership.create({ data: { orgId: org.id, userId: ada.id, role: 'member' } });
});

describe('safeLandingPath: only a same-origin path', () => {
  it.each([
    ['/', '/'],
    ['/onboarding', '/onboarding'],
    ['/o/only-co', '/o/only-co'],
    ['/o/only-co/settings?tab=members#invite', '/o/only-co/settings?tab=members#invite'],
    ['/o/a/../b', '/o/b'],
    ['/o/%2F%2Fevil.example', '/o/%2F%2Fevil.example'],
  ])('keeps %j as %j', (p, want) => {
    expect(safeLandingPath(p)).toBe(want);
  });

  it.each([
    ['an absolute URL', 'https://evil.example/o/x'],
    ['another scheme', 'javascript:alert(1)'],
    ['a scheme-relative URL', '//evil.example'],
    ['a backslash after the slash (browsers read it as //)', '/\\evil.example'],
    ['a backslash anywhere', '/o/x\\y'],
    ['a tab, which browsers strip', '/\t/evil.example'],
    ['a raw CR LF', '/o/x\r\nSet-Cookie: a=b'],
    ['a leading space', ' /o/x'],
    ['a relative path', 'o/x'],
    ['dot segments that normalise to //', '/a/..//evil.example'],
    ['an empty string', ''],
    ['a path over 2048 characters', `/${'a'.repeat(2048)}`],
    ['a URL object', new URL('https://evil.example')],
    ['a number', 42],
    ['null', null],
    ['undefined', undefined],
  ])('refuses %s', (_, p) => {
    expect(safeLandingPath(p)).toBeNull();
  });
});

// The clone's own hook, unmocked: the template's returns /onboarding, so a clone that has not edited it lands there as
// before v1.7.1. In a clone that has, these follow its answer (made safe), so the template's tests stay green there.
const ownLanding = async (u: SignedIn) => safeLandingPath(await (await vi.importActual<typeof import('@/app/org-hooks')>('@/app/org-hooks')).afterSignIn(u)) ?? DEFAULT_LANDING;

describe('the clone’s own hook (the template’s: /onboarding, as before v1.7.1)', () => {
  it('a magic link', async () => {
    const to = landed(await redeem(form('/login/redeem', { token: await linkToken('ada@example.test') })));
    expect(hook.calls).toHaveLength(1);
    expect(to).toBe(await ownLanding(hook.calls[0] as SignedIn));
  });

  it('a demo sign-in', async () => {
    const demo = await db.user.create({ data: { email: 'demo@example.test', isDemo: true } });
    const to = landed(await demoSignin(form('/demo/signin', { userId: demo.id })));
    expect(to).toBe(await ownLanding(hook.calls[0] as SignedIn));
  });

  it('DEFAULT_LANDING, the fallback for anything unsafe, is /onboarding', () => {
    expect(DEFAULT_LANDING).toBe('/onboarding');
  });
});

describe('a clone hook that sends a one-org user to that org', () => {
  beforeEach(() => {
    hook.fn = (u) => ((u as SignedIn).userId === ada.id ? `/o/${org.slug}` : DEFAULT_LANDING);
  });

  it('a magic link lands there, with the cookie set', async () => {
    expect(landed(await redeem(form('/login/redeem', { token: await linkToken('ada@example.test') })))).toBe('/o/only-co');
    expect(jar.has(SESSION_COOKIE)).toBe(true);
    expect(hook.calls).toEqual([{ userId: ada.id, email: 'ada@example.test', method: 'link', isDemo: false }]);
    expect(Object.isFrozen(hook.calls[0])).toBe(true);
  });

  it('a demo sign-in passes isDemo and method demo', async () => {
    const demo = await db.user.create({ data: { email: 'demo@example.test', isDemo: true } });
    await db.membership.create({ data: { orgId: org.id, userId: demo.id, role: 'member' } });
    hook.fn = (u) => ((u as SignedIn).isDemo ? `/o/${org.slug}` : DEFAULT_LANDING);
    expect(landed(await demoSignin(form('/demo/signin', { userId: demo.id })))).toBe('/o/only-co');
    expect(hook.calls).toEqual([expect.objectContaining({ method: 'demo', isDemo: true })]);
  });
});

describe('MFA: the hook runs only for a fully signed-in session', () => {
  beforeEach(async () => {
    await db.user.update({ where: { id: ada.id }, data: { totpEnrolledAt: now(), totpSecretSealed: sealSecret(SECRET, 'totp') } });
    hook.fn = () => `/o/${org.slug}`;
  });

  it('a link for an enrolled user lands on /onboarding (which sends it to /login/mfa) without calling the hook', async () => {
    expect(landed(await redeem(form('/login/redeem', { token: await linkToken('ada@example.test') })))).toBe('/onboarding');
    expect(hook.calls).toHaveLength(0);
  });

  it('a right TOTP code lands where the hook says; a wrong one stays on /login/mfa', async () => {
    await signInAs(ada.id, { mfa: false });
    expect(await redirectOf(submitTotp({ code: '000000' === codeFor(SECRET) ? '111111' : '000000' }))).toBe('/login/mfa?error=1');
    expect(hook.calls).toHaveLength(0);
    expect(await redirectOf(submitTotp({ code: codeFor(SECRET) }))).toBe('/o/only-co');
    expect(hook.calls).toHaveLength(1);
  });

  it('a recovery code lands where the hook says', async () => {
    const code = 'abcdef0123'; // stored as core/auth/totp.ts stores one: HMAC under AUTH_SECRET
    await db.recoveryCode.create({ data: { userId: ada.id, hash: createHmac('sha256', env.AUTH_SECRET).update(code).digest('hex') } });
    await signInAs(ada.id, { mfa: false });
    expect(await redirectOf(submitRecoveryCode({ code }))).toBe('/o/only-co');
  });

  it('/login/mfa with MFA already passed lands where the hook says', async () => {
    await signInAs(ada.id, { mfa: true });
    expect(await redirectOf(MfaPage({ searchParams: Promise.resolve({}) }))).toBe('/o/only-co');
  });
});

describe('a hook that misbehaves lands on /onboarding, and the sign-in still holds', () => {
  it.each([
    ['an absolute URL', () => 'https://evil.example/'],
    ['a scheme-relative URL', () => '//evil.example'],
    ['a backslash trick', () => '/\\evil.example'],
    ['a non-string', () => 42],
    ['a rejected promise', () => Promise.reject(new Error('clone bug'))],
    ['a throw', () => {
      throw new Error('clone bug');
    }],
  ])('%s', async (_, fn) => {
    hook.fn = fn;
    expect(landed(await redeem(form('/login/redeem', { token: await linkToken('ada@example.test') })))).toBe('/onboarding');
    expect(jar.has(SESSION_COOKIE)).toBe(true);
    expect(await db.session.count()).toBe(1);
  });
});

describe('a hook that hangs, or throws something hostile, does not hold the sign-in (v1.7.1 review)', () => {
  const who = { userId: '00000000-0000-4000-8000-000000000001', email: 'x@example.test', method: 'link' as const, isDemo: false, pendingMfa: false };

  it('past the limit it lands on /onboarding, and a late answer is ignored', async () => {
    let answer!: (p: string) => void;
    const hung = new Promise<string>((r) => (answer = r));
    expect(await landingFor(who, () => hung, 50)).toBe('/onboarding');
    answer('/o/only-co');
    expect(await landingFor(who, async () => '/o/only-co', 50)).toBe('/o/only-co');
  });

  it('a magic link whose hook never answers still signs in, on /onboarding, after LANDING_HOOK_MS', async () => {
    hook.fn = () => new Promise(() => {});
    expect(landed(await redeem(form('/login/redeem', { token: await linkToken('ada@example.test') })))).toBe('/onboarding');
    expect(jar.has(SESSION_COOKIE)).toBe(true);
  });

  it('a thrown value whose name getter throws', async () => {
    const hostile = Object.defineProperty({}, 'name', { get: () => { throw new Error('gotcha'); } });
    expect(await landingFor(who, () => { throw hostile; })).toBe('/onboarding');
    expect(await landingFor(who, () => { throw new Proxy({}, { get: () => { throw new Error('gotcha'); } }); })).toBe('/onboarding');
  });
});

describe('a landing grants nothing: the page there still guards itself', () => {
  it('an org the user is not in is a 404 there, whatever the hook said', async () => {
    const other = await db.org.create({ data: { slug: 'not-mine', name: 'Not Mine' } });
    hook.fn = () => `/o/${other.slug}`;
    expect(landed(await redeem(form('/login/redeem', { token: await linkToken('ada@example.test') })))).toBe('/o/not-mine');
    const e = await requireOrg(other.slug).then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(NavSignal);
    expect((e as NavSignal).kind).toBe('notFound');
  });
});
