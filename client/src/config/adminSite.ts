import { Platform } from 'react-native';

/**
 * The admin website: the same app built for the browser with EXPO_PUBLIC_ADMIN_SITE=yes.
 * Only admin accounts can sign in; it has a menu on the left and logs out when left idle.
 */
export const IS_ADMIN_SITE = Platform.OS === 'web' && process.env.EXPO_PUBLIC_ADMIN_SITE === 'yes';

/** Log out after this long without mouse, keyboard or touch activity */
export const ADMIN_IDLE_MINUTES = 30;

/** Ask search engines not to list the admin website (also robots.txt and a response header). */
export function hideFromSearchEngines() {
    if (!IS_ADMIN_SITE) return;
    try {
        const d: any = (globalThis as any).document;
        if (!d || d.querySelector('meta[name="robots"]')) return;
        const m = d.createElement('meta');
        m.name = 'robots';
        m.content = 'noindex, nofollow';
        d.head.appendChild(m);
        d.title = 'Pointer Admin';
    } catch {}
}
