import { Linking } from 'react-native';
import { API_URL } from '../services/api';

/**
 * Version of the Terms and Privacy Policy this app asks people to agree to. The server stores
 * the version each person agreed to (server/src/config/legal.ts); anyone on an older version
 * (or none) is asked once. Keep it equal to the server's, or older: never newer.
 */
export const LEGAL_VERSION = '2026-12-28';

const SITE = API_URL.replace(/\/api\/?$/, '');

export const LEGAL_URLS = {
    privacy: `${SITE}/privacy`,
    terms: `${SITE}/terms`,
    deleteAccount: `${SITE}/delete-account`,
} as const;

export const openLegalPage = (page: keyof typeof LEGAL_URLS) => {
    Linking.openURL(LEGAL_URLS[page]).catch(() => {});
};

/** True when this profile hasn't agreed to the current Terms and Privacy Policy yet. */
export const needsTermsAgreement = (profile: any) =>
    Boolean(profile) && !profile.isSupport && (!profile.termsVersion || String(profile.termsVersion) < LEGAL_VERSION);

/** Accounts made after the 13+ rule that still need to give a date of birth (e.g. Google sign-in from the login screen). */
export const needsBirthDate = (profile: any) =>
    Boolean(profile) && !profile.isSupport && profile.role !== 'admin' && Boolean(profile.birthDateRequired) && !profile.birthDate;

/** 'YYYY-MM-DD' for a picked date (local calendar day). */
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Whole years old on a date of birth. */
export function ageOn(birth: Date, now = new Date()) {
    let age = now.getFullYear() - birth.getFullYear();
    if (now.getMonth() < birth.getMonth() || (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate())) age--;
    return age;
}
export const MIN_AGE = 13;

// Someone who ticked the box on the sign-up screen and then used Google isn't asked again
let agreedAtSignUp = false;
export const noteAgreedAtSignUp = () => { agreedAtSignUp = true; };
export const takeAgreedAtSignUp = () => { const v = agreedAtSignUp; agreedAtSignUp = false; return v; };
