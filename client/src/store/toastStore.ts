import { create } from 'zustand';

export type ToastKind = 'success' | 'error';

export interface ToastData {
    id: number;
    kind: ToastKind;
    /** Short caption under the tick / cross. Optional for success. */
    text?: string;
    /** Runs after the toast disappears (e.g. the OK action of an old-style alert). */
    after?: () => void;
}

interface ToastState {
    current: ToastData | null;
    show: (kind: ToastKind, text?: string, after?: () => void) => void;
    hide: () => void;
}

let seq = 0;

export const useToastStore = create<ToastState>((set, get) => ({
    current: null,
    show: (kind, text, after) => {
        // A toast that is replaced still runs its follow-up action
        const prev = get().current;
        if (prev?.after) { try { prev.after(); } catch {} }
        set({ current: { id: ++seq, kind, text: text?.trim() || undefined, after } });
    },
    hide: () => {
        const cur = get().current;
        set({ current: null });
        if (cur?.after) { try { cur.after(); } catch (e) { console.error('Toast follow-up error:', e); } }
    },
}));

/** Small centred ✓ / ✕ that disappears by itself. Use for results, not for questions. */
export const toast = {
    success: (text?: string, after?: () => void) => useToastStore.getState().show('success', text, after),
    error: (text?: string, after?: () => void) => useToastStore.getState().show('error', text, after),
};
