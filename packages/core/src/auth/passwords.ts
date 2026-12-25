import { randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { COMMON_PASSWORDS } from './common-passwords.js';

/**
 * Story 27.2 — password hashing and policy (ADR-P4 decision 5, spec §5).
 *
 * argon2id at the OWASP Password Storage minimum (19 MiB, 2 iterations,
 * parallelism 1), sized for a small host. The parameters are stored in each
 * PHC string, so they can be raised later: `needsRehash` reports hashes made
 * with weaker settings, and the login path re-hashes them.
 */

/** `algorithm: 2` is Argon2id (`Algorithm.Argon2id` is an ambient const enum, unusable with isolatedModules). */
export const ARGON2_PARAMS = { algorithm: 2 as const, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 256;

export class PasswordPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PasswordPolicyError';
  }
}

/** NFC-normalised form used for hashing, checking and comparing. */
export function normalizePassword(pw: string): string {
  return pw.normalize('NFC');
}

/** Throws PasswordPolicyError naming the rule; never echoes the password. */
export function checkPasswordPolicy(password: string, username?: string): void {
  if (typeof password !== 'string') throw new PasswordPolicyError('the password must be text');
  const pw = normalizePassword(password);
  const len = [...pw].length;
  if (len < PASSWORD_MIN) throw new PasswordPolicyError(`the password must be at least ${PASSWORD_MIN} characters`);
  if (len > PASSWORD_MAX) throw new PasswordPolicyError(`the password must be at most ${PASSWORD_MAX} characters`);
  if (username && pw.toLowerCase() === username.toLowerCase()) throw new PasswordPolicyError('the password must not be the username');
  if (COMMON_PASSWORDS.has(pw.toLowerCase())) throw new PasswordPolicyError('this password is too common; choose another');
}

export async function hashPassword(password: string): Promise<string> {
  return hash(normalizePassword(password), ARGON2_PARAMS);
}

export async function verifyPassword(phc: string, password: string): Promise<boolean> {
  try {
    return await verify(phc, normalizePassword(password));
  } catch {
    return false;
  }
}

/** True when the stored hash was made with weaker parameters than ARGON2_PARAMS (or isn't argon2id). */
export function needsRehash(phc: string): boolean {
  const m = /^\$argon2id\$v=\d+\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(phc);
  if (!m) return true;
  return Number(m[1]) < ARGON2_PARAMS.memoryCost || Number(m[2]) < ARGON2_PARAMS.timeCost || Number(m[3]) < ARGON2_PARAMS.parallelism;
}

let dummy: Promise<string> | null = null;

/** Make the dummy hash now (call at startup), so the first unknown-user login isn't slower than later ones. */
export function warmDummyHash(): Promise<string> {
  dummy ??= hash('not-a-real-password-' + randomBytes(8).toString('hex'), ARGON2_PARAMS);
  return dummy;
}

/**
 * Run one verify against a fixed dummy hash, so an unknown username takes
 * about as long as a wrong password (no account enumeration by timing).
 */
export async function verifyDummy(password: string): Promise<false> {
  await verifyPassword(await warmDummyHash(), password);
  return false;
}

/** Unambiguous characters (no I, O, l, 0, 1): 24 + 25 + 8 = 57. */
export const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const TEMP_BOUND = Math.floor(256 / TEMP_PASSWORD_ALPHABET.length) * TEMP_PASSWORD_ALPHABET.length; // 228

/** A 16-character temporary password (owner reset, new users); the user must change it. */
export function generateTemporaryPassword(): string {
  let out = '';
  while (out.length < 16) {
    for (const b of randomBytes(32)) {
      if (b >= TEMP_BOUND) continue; // rejection sampling: every character equally likely
      out += TEMP_PASSWORD_ALPHABET[b % TEMP_PASSWORD_ALPHABET.length];
      if (out.length === 16) break;
    }
  }
  return out;
}
