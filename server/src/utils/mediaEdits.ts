/**
 * Text on photos/videos and voice-overs, saved with a post and applied when it is shown
 * (like the video trim): the uploaded files themselves are not changed.
 *
 * mediaEdits[i] belongs to mediaUrls[i]:
 *   { overlays: [{ text, x, y, size, color, font, bg }], voice: { url, volume, originalVolume, duration }, filter? }
 * x / y are the centre of the text as a fraction (0–1) of the picture; size is the font size
 * as a fraction of the picture's width.
 */
import { decodeVoice, saveUpload, storagePathOf, UploadError } from './fileStorage';

export const OVERLAY_FONTS = ['classic', 'bold', 'serif', 'mono'] as const;
export const MAX_OVERLAYS = 8;
/** Video filters, applied while playing (photos have theirs baked in before upload) */
export const FILTERS = ['bright', 'warm', 'cool', 'vivid', 'mono', 'vintage', 'fade', 'dramatic'] as const;
export const MAX_OVERLAY_TEXT = 120;
const COLOR = /^#[0-9a-fA-F]{6}$/;

const clamp = (v: unknown, lo: number, hi: number, dflt: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

export interface TextOverlay { text: string; x: number; y: number; size: number; color: string; font: string; bg: boolean }
export interface VoiceOver { url: string; volume: number; originalVolume: number; duration: number }
export interface MediaEdit { overlays: TextOverlay[]; voice: VoiceOver | null; aspect: number | null; filter?: string }

export function cleanOverlays(raw: unknown): TextOverlay[] {
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, MAX_OVERLAYS).map((o: any) => {
        const text = typeof o?.text === 'string' ? o.text.replace(/[\u0000-\u0009\u000b-\u001f]/g, '').trim().slice(0, MAX_OVERLAY_TEXT) : '';
        if (!text) return null;
        return {
            text,
            x: clamp(o.x, 0, 1, 0.5),
            y: clamp(o.y, 0, 1, 0.5),
            size: clamp(o.size, 0.03, 0.2, 0.07),
            color: typeof o.color === 'string' && COLOR.test(o.color) ? o.color : '#FFFFFF',
            font: OVERLAY_FONTS.includes(o.font) ? o.font : 'classic',
            bg: o.bg === true,
        };
    }).filter((o): o is TextOverlay => Boolean(o));
}

/**
 * Check and store the edits sent with a new post. A voice-over arrives as base64 (`voice.data`)
 * and is uploaded here; anything else in `voice.url` must already be one of our storage links.
 */
export async function resolveMediaEdits(raw: unknown, count: number, creatorId: string): Promise<(MediaEdit | null)[] | null> {
    if (!Array.isArray(raw)) return null;
    const out: (MediaEdit | null)[] = [];
    let any = false;
    for (let i = 0; i < count; i++) {
        const e: any = raw[i];
        if (!e || typeof e !== 'object') { out.push(null); continue; }
        const overlays = cleanOverlays(e.overlays);
        let voice: VoiceOver | null = null;
        if (e.voice && typeof e.voice === 'object') {
            let url = '';
            if (typeof e.voice.data === 'string' && e.voice.data) {
                const file = decodeVoice(e.voice.data);
                url = (await saveUpload({ folder: ['posts', creatorId], namePrefix: `voice_${i}`, file, visibility: 'public' })).url;
            } else if (typeof e.voice.url === 'string' && e.voice.url.length <= 2048 && storagePathOf(e.voice.url)) {
                url = e.voice.url;
            } else {
                throw new UploadError('Invalid voice-over');
            }
            voice = {
                url,
                volume: clamp(e.voice.volume, 0, 1, 1),
                originalVolume: clamp(e.voice.originalVolume, 0, 1, 0.3),
                duration: clamp(e.voice.duration, 0, 600, 0),
            };
        }
        // width / height of the picture the text was placed on (to line it up when cropped)
        const aspect = e.aspect === undefined || e.aspect === null ? null : clamp(e.aspect, 0.2, 5, 1);
        const filter = (FILTERS as readonly string[]).includes(e.filter) ? e.filter as string : null;
        if (overlays.length || voice || filter) {
            any = true;
            out.push({ overlays, voice, aspect, ...(filter ? { filter } : {}) });
        } else out.push(null);
    }
    return any ? out : null;
}
