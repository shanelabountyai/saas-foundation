'use server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { afterSignIn } from '@/app/org-hooks';
import { landingFor } from '@/core/auth/landing';
import { signOut, type SessionCtx } from '@/core/auth/session';
import { redeemRecoveryCode, verifyTotp } from '@/core/auth/totp';
import { userAction } from '@/core/authz/action';

const code = z.object({ code: z.string() });
// The code was accepted, so this session is no longer pending MFA: the clone's hook picks the landing (v1.7.1).
const landed = (s: SessionCtx) => landingFor({ ...s, pendingMfa: false }, afterSignIn);

export const submitTotp = userAction(code, async (s, i) => redirect((await verifyTotp(i.code)) ? await landed(s) : '/login/mfa?error=1'), { allowPendingMfa: true });

export const submitRecoveryCode = userAction(code, async (s, i) => redirect((await redeemRecoveryCode(i.code)) ? await landed(s) : '/login/mfa?error=1'), {
  allowPendingMfa: true,
});

export const signOutPending = userAction(
  z.object({}),
  async () => {
    await signOut();
    redirect('/');
  },
  { allowPendingMfa: true },
);
