/**
 * Version of the Terms of Service and Privacy Policy. Change it (a later date) whenever either
 * page changes in a way people must agree to again: everyone is then asked once more in the app.
 * The app compares with "<", so the app's copy (client/src/constants/legal.ts) may lag behind.
 */
export const LEGAL_VERSION = '2026-12-13';

/** The date shown on the pages as "Last updated". */
export const LEGAL_UPDATED = '13 December 2026';

/**
 * Who runs Pointer and how to reach them, shown on the pages. Set on the server (Render →
 * Environment) so the published pages name the real operator and a real inbox:
 *   POINTER_LEGAL_NAME     e.g. the registered business name (CAC)
 *   POINTER_CONTACT_EMAIL  a support / privacy inbox you read
 */
export function legalContact() {
    const name = (process.env.POINTER_LEGAL_NAME || '').trim() || 'Pointer';
    const rawEmail = (process.env.POINTER_CONTACT_EMAIL || '').trim();
    const email = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(rawEmail) ? rawEmail : null;
    return { name, email };
}
