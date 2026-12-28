import { create } from 'zustand';
import { consentAPI } from '../services/api';
import { onConsentRequired } from '../utils/consentEvents';

/**
 * Whether the signed-in person may chat, call and use location features (everyone 18+, and
 * people aged 13–17 whose parent or guardian agreed), plus the two consent pop-ups:
 *   prompt  the teen's "ask your parent or guardian" window
 *   parent  the parent's "requests to approve / teens you approved" window
 * The server enforces the rule too; this only makes the app explain it nicely.
 */
interface ConsentState {
    summary: any | null;
    emailAvailable: boolean;
    promptVisible: boolean;
    parentVisible: boolean;
    load: () => Promise<void>;
    clear: () => void;
    openPrompt: () => void;
    closePrompt: () => void;
    openParent: () => void;
    closeParent: () => void;
}

export const useConsentStore = create<ConsentState>((set, get) => ({
    summary: null,
    emailAvailable: false,
    promptVisible: false,
    parentVisible: false,
    load: async () => {
        try {
            const res = await consentAPI.me();
            const { emailAvailable, ...summary } = res.data || {};
            set({ summary, emailAvailable: Boolean(emailAvailable) });
        } catch {
            // keep what we had; the server still enforces the rule
        }
    },
    clear: () => set({ summary: null, promptVisible: false, parentVisible: false }),
    openPrompt: () => { set({ promptVisible: true }); get().load(); },
    closePrompt: () => set({ promptVisible: false }),
    openParent: () => set({ parentVisible: true }),
    closeParent: () => set({ parentVisible: false }),
}));

onConsentRequired(() => useConsentStore.getState().openPrompt());

/** Pointer Support is always reachable, also for teens without consent. */
const SUPPORT_UID = 'qiira_official_support';

/**
 * Run an action that needs consent (chat, call, directions). If this person is a teen without a
 * parent's or guardian's consent, show the "ask your parent" window instead.
 */
export function requireContact(run: () => void, otherUid?: string) {
    const s = useConsentStore.getState().summary;
    if (otherUid === SUPPORT_UID || !s || s.mayContact) { run(); return; }
    useConsentStore.getState().openPrompt();
}

export const mayContactNow = () => {
    const s = useConsentStore.getState().summary;
    return !s || Boolean(s.mayContact);
};
