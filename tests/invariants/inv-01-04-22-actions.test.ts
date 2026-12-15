import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { notRef } from '@/core/authz/action';
import { dbSystem as db } from '@/core/db/system';
import { actionHarnessMs, discover, fresh, generate, harnessStats, inlineUseServer, REUSE_MAX_AGE_MS, runInvariants, unguardedEntrypoints } from './harness';

// INV-01 anonymous refused · INV-02 other org's ids refused · INV-03 one secondary id swapped ·
// INV-04 cross-org ≡ nonexistent · INV-22 unenrolled admin refused. Every 'use server' export in
// src/ is found by glob, so a clone's actions are covered with no registration.
describe('every server action', () => {
  it('is discovered by glob', async () => {
    const names = (await discover()).map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['startOrg', 'joinOrg', 'setRole', 'removeFromOrg', 'inviteMember', 'destroyOrg', 'deleteMyAccount', 'submitTotp']));
  });

  it('passes INV-01/02/03/04/22', async () => {
    const findings = await runInvariants(await discover());
    expect(findings).toEqual([]);
  }, actionHarnessMs()); // 180 s unless the clone sets FOUNDATION_ACTION_HARNESS_MS (v1.7.1, #30/#32)

  it('has no inline use server the glob cannot see (FR-07)', () => {
    expect(inlineUseServer()).toEqual([]);
  });
});

describe('every page, layout and route handler (FR-06)', () => {
  it('guards first, or says why it is public', () => {
    expect(unguardedEntrypoints()).toEqual([]);
  });
});

// Controls for FR-06/07/08: each must stay red, or the check is blind.
describe('controls FR-06/07/08', () => {
  it('flags a late guard, a missing guard, one unguarded handler and a reasonless marker', () => {
    const none = 'first await is none, not requireUser/requireOrg';
    expect(unguardedEntrypoints('**/{page,layout,route}.{ts,tsx}', `${process.cwd()}/tests/invariants/controls/entrypoints`)).toEqual([
      'late-guard/page.tsx: first await is db.project.findMany, not requireUser/requireOrg',
      `no-guard/layout.tsx: ${none}`,
      `no-reason/page.tsx: ${none}`,
      'one-handler-unguarded/route.ts: first await is req.json, not requireUser/requireOrg',
    ]);
  });

  it('flags an inline use server', () => {
    expect(inlineUseServer('tests/invariants/controls/*.{ts,tsx}')).toEqual(['tests/invariants/controls/inline-use-server.tsx']);
  });

  it('refuses an untagged id field', async () => {
    const findings = await runInvariants(await discover('tests/invariants/controls/untagged-id.ts'));
    expect(findings).toEqual([expect.objectContaining({ inv: 'HARNESS', detail: expect.stringContaining('untagged id-like field "inviteId"') })]);
  });

  it('takes notRef() as not an id', () => {
    expect(generate(z.object({ token: notRef(z.string()) }), () => 'unused').value).toEqual({ token: 'x' });
  });
});

// Each control is a known-bad action. If one stops turning its invariant red, the harness is blind.
describe.each([
  ['unwrapped.ts', 'INV-01'],
  ['fake-wrapped.ts', 'INV-01'],
  ['unscoped-where.ts', 'INV-02'],
  ['unscoped-secondary.ts', 'INV-03'],
  ['echo-before-authz.ts', 'INV-04'],
  ['own-membership-check.ts', 'INV-22'],
])('control %s', (file, inv) => {
  it(`turns ${inv} red`, async () => {
    const findings = await runInvariants(await discover(`tests/invariants/controls/${file}`));
    expect(findings.map((f) => f.inv)).toContain(inv);
    expect(findings.filter((f) => f.inv === 'HARNESS')).toEqual([]);
  });
});

// v1.7.1 (#30, #32): the sweep's time budget is the clone's to set, and its cost no longer comes from emptying every
// table before every call. Neither changes what a call is checked against.
describe('harness time budget', () => {
  it('is 180 s unless the clone sets FOUNDATION_ACTION_HARNESS_MS (unset or empty: the default)', () => {
    expect(actionHarnessMs({})).toBe(180_000);
    expect(actionHarnessMs({ FOUNDATION_ACTION_HARNESS_MS: '' })).toBe(180_000);
    expect(actionHarnessMs({ FOUNDATION_ACTION_HARNESS_MS: '420000' })).toBe(420_000);
  });

  it.each(['0', '-5', '1.5', 'abc', '1e6', ' 9', '180s'])('refuses %j rather than guessing', (v) => {
    expect(() => actionHarnessMs({ FOUNDATION_ACTION_HARNESS_MS: v })).toThrow(/FOUNDATION_ACTION_HARNESS_MS/);
  });
});

describe('harness reset between calls', () => {
  it('reuses the database only when every table, RateLimit included, is identical to the seeded snapshot', async () => {
    await fresh(true);
    const seeds = harnessStats.seeds;
    await fresh();
    expect(harnessStats.seeds).toBe(seeds); // untouched: reused

    await db.org.update({ where: { slug: 'org-b' }, data: { name: 'tampered' } });
    await fresh();
    expect(harnessStats.seeds).toBe(seeds + 1);
    expect((await db.org.findUniqueOrThrow({ where: { slug: 'org-b' } })).name).toBe('Org b');

    await db.rateLimit.create({ data: { key: 'link:ip:203.0.113.9', windowStart: new Date(), count: 1 } });
    await fresh();
    expect(harnessStats.seeds).toBe(seeds + 2);
    expect(await db.rateLimit.count()).toBe(0);

    await db.$executeRawUnsafe(`INSERT INTO "AuditEvent" ("action") VALUES ('harness.probe')`);
    await fresh();
    expect(harnessStats.seeds).toBe(seeds + 3);
    expect(await db.auditEvent.count({ where: { action: 'harness.probe' } })).toBe(0);
  });

  it('reseeds rows older than REUSE_MAX_AGE_MS even when nothing changed, so a short fixture expiry cannot lapse mid-sweep', async () => {
    await fresh(true);
    const seeds = harnessStats.seeds;
    await fresh(false, 0);
    expect(harnessStats.seeds).toBe(seeds + 1);
    expect(REUSE_MAX_AGE_MS).toBe(60_000);
  });

  it('reseeds after a control that writes, and every finding is unchanged by reuse', async () => {
    const seeds = harnessStats.seeds;
    const findings = await runInvariants(await discover('tests/invariants/controls/unscoped-where.ts'));
    expect(findings.map((f) => f.inv)).toContain('INV-02');
    expect(harnessStats.seeds).toBeGreaterThan(seeds + 1); // the own-org call wrote, and so did the cross-org one
  });
});
