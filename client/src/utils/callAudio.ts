import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

/**
 * Native call helpers (modules/call-audio, Android):
 *  - earpiece / loudspeaker routing (the phone stays in call mode for the whole call)
 *  - an ongoing-call service so calls keep running in the background or with the screen off
 *  - picture-in-picture: a video call floats over other apps
 * Every call is a no-op where the module or a function isn't available (web, iOS, older builds).
 */
type CallAudioNative = {
    start(speaker: boolean): boolean;
    setSpeaker(speaker: boolean): boolean;
    stop(): boolean;
    startService?(title: string, text: string, video: boolean): boolean;
    stopService?(): boolean;
    isPipSupported?(): boolean;
    setPip?(enabled: boolean, width: number, height: number): boolean;
    enterPip?(): boolean;
    addListener?(event: string, listener: (...args: any[]) => void): { remove(): void };
};

const native: CallAudioNative | null =
    Platform.OS === 'android' ? requireOptionalNativeModule<CallAudioNative>('CallAudio') : null;

let pipSupported: boolean | null = null;

export const callAudio = {
    available: Boolean(native),
    start(speaker: boolean) {
        try { native?.start(speaker); } catch {}
    },
    setSpeaker(speaker: boolean) {
        try { native?.setSpeaker(speaker); } catch {}
    },
    stop() {
        try { native?.stop(); } catch {}
    },

    /** Show the ongoing-call notification and keep the call alive in the background. */
    startService(title: string, text: string, video: boolean) {
        try { native?.startService?.(title, text, video); } catch {}
    },
    stopService() {
        try { native?.stopService?.(); } catch {}
    },
    /** "Hang up" pressed in the ongoing-call notification. */
    onHangup(listener: () => void): () => void {
        try {
            const sub = native?.addListener?.('onHangup', listener);
            return () => { try { sub?.remove(); } catch {} };
        } catch {
            return () => {};
        }
    },

    /** Whether this phone can float a video call over other apps. */
    pipSupported(): boolean {
        if (pipSupported === null) {
            try { pipSupported = Boolean(native?.isPipSupported?.()); } catch { pipSupported = false; }
        }
        return pipSupported;
    },
    /** Allow floating (Android 12+ then floats by itself when you leave the app). */
    setPip(enabled: boolean, width = 9, height = 16) {
        try { native?.setPip?.(enabled, Math.round(width), Math.round(height)); } catch {}
    },
    /** Float the call now. */
    enterPip(): boolean {
        try { return Boolean(native?.enterPip?.()); } catch { return false; }
    },
};
