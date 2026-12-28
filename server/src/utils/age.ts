import { db } from '../config/firebase';
import { MASTER_ADMIN_UID, SUPPORT_UID } from './authMiddleware';

/**
 * Age and parent/guardian consent.
 *
 * Pointer is for people aged 13 and over. People aged 13–17 need a parent's or guardian's consent
 * before they can chat or call with others or use location features (Nigeria Data Protection Act
 * 2023 treats under-18s as children). Stored on users/{uid}:
 *   birthDate            'YYYY-MM-DD' (private; set once at sign-up, admins can correct it)
 *   birthDateRequired    true for accounts created after this rule without a birth date yet
 *   parentalConsent      { status: pending|granted|declined|revoked, method: app|email,
 *                          parentUid?, parentEmail?, parentName?, relationship?, requestedAt, decidedAt? }
 *
 * Accounts from before this rule (no birth date, not marked as needing one) agreed to the 18+
 * terms and count as adults.
 */

export const MIN_AGE = 13;
export const ADULT_AGE = 18;

/** Whole years between a 'YYYY-MM-DD' birth date and today. NaN if invalid. */
export function ageFrom(birthDate: unknown, now = new Date()): number {
    if (typeof birthDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return NaN;
    const [y, m, d] = birthDate.split('-').map(Number);
    const born = new Date(Date.UTC(y, m - 1, d));
    if (born.getUTCFullYear() !== y || born.getUTCMonth() !== m - 1 || born.getUTCDate() !== d) return NaN;
    let age = now.getUTCFullYear() - y;
    const beforeBirthday = now.getUTCMonth() < m - 1 || (now.getUTCMonth() === m - 1 && now.getUTCDate() < d);
    if (beforeBirthday) age--;
    return age;
}

/** Check a birth date from a form: returns it or a problem to show. */
export function checkBirthDate(v: unknown): { birthDate?: string; problem?: string; underAge?: boolean } {
    const age = ageFrom(v);
    if (!Number.isFinite(age) || age > 120 || age < 0) return { problem: 'Enter a valid date of birth' };
    if (age < MIN_AGE) return { problem: `Pointer is for people aged ${MIN_AGE} and over.`, underAge: true };
    return { birthDate: String(v) };
}

export type AgeStatus = 'adult' | 'teen' | 'unknown';

export function ageStatus(u: any): AgeStatus {
    if (!u) return 'unknown';
    if (u.role === 'admin') return 'adult';
    if (u.birthDate) return ageFrom(u.birthDate) >= ADULT_AGE ? 'adult' : 'teen';
    return u.birthDateRequired ? 'unknown' : 'adult'; // older accounts agreed to the 18+ terms
}

/** May this person chat, call and use location features? */
export function mayContact(u: any): boolean {
    const s = ageStatus(u);
    if (s === 'adult') return true;
    return s === 'teen' && u?.parentalConsent?.status === 'granted';
}

const isPointerStaff = (uid: string, u: any) => uid === SUPPORT_UID || uid === MASTER_ADMIN_UID || u?.role === 'admin';

/**
 * Can `fromUid` message or call `toUid`? Pointer's admins and Support can always reach anyone and
 * be reached (so teens can always get help). Returns null when allowed, else a reason code.
 */
export async function contactBlockedReason(fromUid: string, toUid: string): Promise<null | 'PARENTAL_CONSENT_REQUIRED' | 'RECIPIENT_RESTRICTED'> {
    const [fromDoc, toDoc] = await Promise.all([
        fromUid === SUPPORT_UID ? null : db.collection('users').doc(fromUid).get(),
        toUid === SUPPORT_UID ? null : db.collection('users').doc(toUid).get(),
    ]);
    const from = fromDoc?.data(), to = toDoc?.data();
    if (isPointerStaff(fromUid, from) || isPointerStaff(toUid, to)) return null;
    if (!mayContact(from)) return 'PARENTAL_CONSENT_REQUIRED';
    if (!mayContact(to)) return 'RECIPIENT_RESTRICTED';
    return null;
}

export const CONSENT_MESSAGES = {
    PARENTAL_CONSENT_REQUIRED: 'You need a parent or guardian to agree before you can chat or call on Pointer.',
    RECIPIENT_RESTRICTED: 'This person can\'t receive messages or calls right now.',
} as const;

/** What the app needs to know about the signed-in person. */
export function consentSummary(u: any) {
    const status = ageStatus(u);
    const c = u?.parentalConsent || null;
    return {
        ageStatus: status,
        needsBirthDate: status === 'unknown',
        mayContact: mayContact(u),
        consent: c ? {
            status: c.status, method: c.method, parentName: c.parentName || null,
            parentEmail: c.parentEmail ? maskEmail(c.parentEmail) : null, requestedAt: c.requestedAt || null, decidedAt: c.decidedAt || null,
        } : null,
    };
}

export function maskEmail(e: string) {
    const [user, domain] = String(e).split('@');
    if (!domain) return '***';
    return `${user.slice(0, 2)}***@${domain}`;
}
