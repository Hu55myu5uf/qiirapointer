import { create } from 'zustand';
import { Alert as RNAlert, Platform } from 'react-native';
import { useAuthStore } from './authStore';
import { useToastStore } from './toastStore';

export type AlertType = 'info' | 'success' | 'warning' | 'error' | 'confirm';

export interface ThemedAlertButton {
    text: string;
    onPress?: () => void | Promise<void>;
    style?: 'default' | 'cancel' | 'destructive';
}

export interface ThemedAlertData {
    id: string;
    title: string;
    message?: string;
    type: AlertType;
    buttons: ThemedAlertButton[];
    cancelable?: boolean;
    onDismiss?: () => void;
}

interface AlertStoreState {
    currentAlert: ThemedAlertData | null;
    showAlert: (
        title: string,
        message?: string,
        buttons?: ThemedAlertButton[],
        options?: { cancelable?: boolean; onDismiss?: () => void; type?: AlertType }
    ) => void;
    hideAlert: () => void;
}

/**
 * Infer alert type from title/message/buttons if not explicitly provided
 */
function inferAlertType(title: string, message?: string, buttons?: ThemedAlertButton[]): AlertType {
    const combined = `${title || ''} ${message || ''}`.toLowerCase();
    
    if (combined.includes('error') || combined.includes('failed') || combined.includes('denied') || combined.includes('unable') || combined.includes('invalid')) {
        return 'error';
    }
    if (combined.includes('success') || combined.includes('saved') || combined.includes('verified') || combined.includes('completed') || combined.includes('published') || combined.includes('🎉')
        || /^(deleted|sent|updated|added|submitted|copied|done|removed)\b/i.test((title || '').trim())) {
        return 'success';
    }
    if (combined.includes('warning') || combined.includes('suspended') || combined.includes('required') || combined.includes('missing')) {
        return 'warning';
    }
    if (buttons && buttons.some(b => b.style === 'destructive' || b.text.toLowerCase().includes('delete') || b.text.toLowerCase().includes('remove'))) {
        return 'warning';
    }
    if (buttons && buttons.length > 1) {
        return 'confirm';
    }
    return 'info';
}

const GENERIC_TITLE = /^(success|done|saved|sent|deleted|updated|added|submitted|copied|removed|error|failed|oops|sorry)[!.]?$/i;
const stripEmoji = (t: string) => t.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').replace(/\s+/g, ' ').trim();

/**
 * Quick results ("Saved", "Failed to update profile") show as the small ✓ / ✕ toast instead
 * of a pop-up. Questions (several buttons), warnings and long explanations stay as pop-ups.
 * Returns true when the alert was shown as a toast.
 */
function tryToast(type: AlertType, title: string, message: string | undefined, buttons: ThemedAlertButton[] | undefined, onDismiss?: () => void): boolean {
    if (type !== 'success' && type !== 'error') return false;
    const real = (buttons || []).filter(Boolean);
    if (real.length > 1) return false;
    if (real.length === 1 && real[0].style === 'destructive') return false;
    const msg = stripEmoji(message || '');
    const head = stripEmoji(title || '');
    if (type === 'success' && msg.length > 120) return false;
    if (type === 'error' && msg.length > 160) return false;

    let caption: string;
    if (type === 'success') {
        caption = head && !GENERIC_TITLE.test(head) ? head : msg;
    } else {
        // For failures the reason matters most
        caption = msg || (GENERIC_TITLE.test(head) ? '' : head);
    }
    useToastStore.getState().show(type, caption);
    // The OK action (often "go back") runs straight away; the toast stays on top while it does
    try { const r = real[0]?.onPress?.(); if (r && typeof (r as any).catch === 'function') (r as any).catch((e: any) => console.error('Alert OK error:', e)); }
    catch (e) { console.error('Alert OK error:', e); }
    try { onDismiss?.(); } catch {}
    return true;
}

const SIGN_IN_PROMPT_ID = 'sign-in-prompt';

/** Shown when a guest tries something that needs an account (like, favourite, comment, ...). */
export function showSignInPrompt(onSignIn: () => void) {
    useAlertStore.setState({
        currentAlert: {
            id: `${SIGN_IN_PROMPT_ID}_${Date.now()}`,
            title: 'Sign in to continue',
            message: 'Create a free Pointer account or sign in to like, save, review, comment and chat.',
            type: 'info',
            buttons: [
                { text: 'Not now', style: 'cancel' },
                { text: 'Sign in', style: 'default', onPress: onSignIn },
            ],
            cancelable: true,
        },
    });
}

export const useAlertStore = create<AlertStoreState>((set, get) => ({
    currentAlert: null,

    showAlert: (title, message, buttons, options) => {
        // While the guest "Sign in to continue" prompt is showing, the screen's own follow-up
        // error alert for the same action is dropped (one clear message instead of two).
        if (get().currentAlert?.id.startsWith(SIGN_IN_PROMPT_ID)) return;
        // Screens' own "Sign in required" messages get a working "Sign in" button
        if (/sign in required|authentication required/i.test(title || '') && !useAuthStore.getState().isAuthenticated) {
            showSignInPrompt(() => useAuthStore.getState().requestSignIn('Login'));
            return;
        }
        const inferred: AlertType = options?.type || inferAlertType(title, message, buttons);
        if (tryToast(inferred, title, message, buttons, options?.onDismiss)) return;

        let alertButtons: ThemedAlertButton[] = [];

        if (buttons && buttons.length > 0) {
            alertButtons = buttons;
        } else {
            alertButtons = [
                {
                    text: 'OK',
                    style: 'default',
                }
            ];
        }

        const type: AlertType = inferred;

        set({
            currentAlert: {
                id: `${Date.now()}_${Math.random()}`,
                title: title || 'Notification',
                message: message || '',
                type,
                buttons: alertButtons,
                cancelable: options?.cancelable ?? true,
                onDismiss: options?.onDismiss,
            },
        });
    },

    hideAlert: () => {
        set((state) => {
            if (state.currentAlert?.onDismiss) {
                try {
                    state.currentAlert.onDismiss();
                } catch (e) {
                    console.error('Alert onDismiss error:', e);
                }
            }
            return { currentAlert: null };
        });
    },
}));

/**
 * Installs global monkey patches so standard Alert.alert() across all components
 * renders through our custom themed modal on both native and web.
 */
let isPatched = false;
export function initGlobalAlertPatch() {
    if (isPatched) return;
    try {
        isPatched = true;

        if (RNAlert) {
            try {
                (RNAlert as any).alert = (
                    title: string,
                    message?: string,
                    buttons?: ThemedAlertButton[] | any[],
                    options?: any
                ) => {
                    useAlertStore.getState().showAlert(title, message, buttons, options);
                };
            } catch {
                try {
                    Object.defineProperty(RNAlert, 'alert', {
                        value: (
                            title: string,
                            message?: string,
                            buttons?: ThemedAlertButton[] | any[],
                            options?: any
                        ) => {
                            useAlertStore.getState().showAlert(title, message, buttons, options);
                        },
                        configurable: true,
                        writable: true,
                    });
                } catch (e2) {
                    console.warn('Could not override RNAlert.alert:', e2);
                }
            }
        }

        if (Platform.OS === 'web' && typeof window !== 'undefined') {
            // Also intercept window.alert so web fallback calls use Pointer theme
            try {
                window.alert = (message?: any) => {
                    useAlertStore.getState().showAlert('Notification', String(message || ''));
                };
            } catch (e3) {
                console.warn('Could not override window.alert:', e3);
            }
        }
    } catch (e) {
        console.warn('initGlobalAlertPatch error:', e);
    }
}
