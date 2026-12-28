import { Platform } from 'react-native';
import { hasFilter, FilterKey } from './filters';

/**
 * Text on photos/videos and voice-overs. Saved with the post and drawn when it is shown (like the
 * video trim), so the uploaded files are not changed. Positions are fractions of the picture, so
 * the text sits in the same place on every screen size.
 */
export type OverlayFont = 'classic' | 'bold' | 'serif' | 'mono';

export interface TextOverlay {
    id?: string;
    text: string;
    x: number;      // centre, 0–1 of the width
    y: number;      // centre, 0–1 of the height
    size: number;   // font size as a fraction of the width
    color: string;  // #RRGGBB
    font: OverlayFont;
    bg: boolean;    // text on a rounded box
}

export interface VoiceOver {
    /** Local recording (before posting) */
    uri?: string;
    /** Stored file (on posts) */
    url?: string;
    volume: number;          // 0–1, the voice
    originalVolume: number;  // 0–1, the video's own sound
    duration: number;        // seconds
}

export interface MediaEdit {
    overlays?: TextOverlay[];
    voice?: VoiceOver | null;
    /** width / height of the picture the text was placed on */
    aspect?: number | null;
    /** Videos: filter applied while playing. Photos: chosen filter, baked in before upload. */
    filter?: FilterKey | null;
}

export const OVERLAY_COLORS = ['#FFFFFF', '#000000', '#B28A45', '#EF4444', '#F59E0B', '#10B981', '#3B82F6', '#A855F7', '#EC4899'];
export const OVERLAY_FONTS: { key: OverlayFont; label: string }[] = [
    { key: 'classic', label: 'Classic' },
    { key: 'bold', label: 'Bold' },
    { key: 'serif', label: 'Serif' },
    { key: 'mono', label: 'Type' },
];
export const MAX_OVERLAYS = 8;
export const MAX_OVERLAY_TEXT = 120;
export const MAX_VOICE_SECONDS = 60;

export function fontStyle(font: OverlayFont) {
    switch (font) {
        case 'bold': return { fontWeight: '900' as const, letterSpacing: 0.3 };
        case 'serif': return { fontFamily: Platform.select({ ios: 'Georgia', android: 'serif', default: 'Georgia, serif' }), fontWeight: '700' as const };
        case 'mono': return { fontFamily: Platform.select({ ios: 'Courier', android: 'monospace', default: 'monospace' }), fontWeight: '700' as const };
        default: return { fontWeight: '700' as const };
    }
}

/** Readable text colour on a box of the given colour */
export function contrastOn(hex: string) {
    const n = parseInt(hex.replace('#', ''), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#000000' : '#FFFFFF';
}

export const hasEdits = (e?: MediaEdit | null) => Boolean(e && ((e.overlays && e.overlays.length) || e.voice || hasFilter(e.filter)));
