/**
 * Tiny signal from the network layer to the consent pop-up: the server said this person needs a
 * parent's or guardian's consent. (Kept separate so api.ts and the consent store don't import
 * each other.)
 */
type Listener = () => void;
const listeners = new Set<Listener>();
export const onConsentRequired = (fn: Listener) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const emitConsentRequired = () => listeners.forEach(fn => { try { fn(); } catch { /* ignore */ } });
