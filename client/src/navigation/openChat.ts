import { requireContact } from '../store/consentStore';

/**
 * Open a conversation the way messaging apps do: inside the Messages tab, with the
 * conversation list underneath, so Back always leads to your chat history.
 * (Admins have no Messages tab; for them the chat opens in the current stack.)
 */
export function openChat(navigation: any, params: Record<string, any>) {
    // Under-18s need a parent's or guardian's consent to chat (Support is always reachable)
    const other = params.otherUserId || params.receiverId;
    requireContact(() => openChatNow(navigation, params), other);
}

function openChatNow(navigation: any, params: Record<string, any>) {
    let nav = navigation;
    while (nav) {
        const state = nav.getState?.();
        if (state?.routeNames?.includes('Messages')) {
            nav.navigate('Messages', { screen: 'Chat', params, initial: false });
            return;
        }
        nav = nav.getParent?.();
    }
    navigation.navigate('Chat', params);
}

/**
 * Open a conversation from outside a screen (e.g. when a call ends or from the call window).
 * If that conversation is already on screen, nothing changes.
 */
export function openChatFromAnywhere(params: Record<string, any>, opts: { checkConsent?: boolean } = {}) {
    // Imported here to keep this file free of an import cycle with the navigation setup
    const { navigationRef } = require('./navigationRef');
    if (!navigationRef.isReady()) return;
    const other = params.otherUserId || params.receiverId;
    const current = navigationRef.getCurrentRoute?.();
    const cp: any = current?.params || {};
    if (current?.name === 'Chat' && other && (cp.otherUserId === other || cp.receiverId === other)) return;
    const go = () => openChatNow({
        getState: () => navigationRef.getRootState(),
        getParent: () => undefined,
        navigate: (...args: any[]) => (navigationRef.navigate as any)(...args),
    }, params);
    if (opts.checkConsent) requireContact(go, other);
    else go();
}
