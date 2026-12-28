import React, { useCallback, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import MediaTextEditor from '../components/MediaTextEditor';
import VoiceOverSheet from '../components/VoiceOverSheet';
import { PickedMedia } from '../utils/pickMedia';
import { hasEdits, MediaEdit } from '../utils/mediaEdits';

const aspectOf = (m: PickedMedia) => (m.width && m.height ? m.width / m.height : m.type === 'video' ? 9 / 16 : 1);

/**
 * "Aa" (text) and voice-over for photos and videos about to be posted.
 *
 *   const creative = useCreativeTools(setItems);
 *   creative.openText(item) / creative.openVoice(item)
 *   {creative.modals}
 *   mediaEdits: await buildMediaEdits(items)
 */
export function useCreativeTools(update: (fn: (items: PickedMedia[]) => PickedMedia[]) => void) {
    const [session, setSession] = useState<{ kind: 'text' | 'voice'; item: PickedMedia } | null>(null);

    const save = useCallback((id: string, patch: Partial<MediaEdit>) => {
        update(items => items.map(m => m.id === id ? { ...m, creative: { ...(m.creative || {}), ...patch } } : m));
        setSession(null);
    }, [update]);

    const item = session?.item;
    const mediaUri = item ? (item.type === 'video' ? item.uri : item.uri) : '';
    const modals = item ? (
        session!.kind === 'text' ? (
            <MediaTextEditor
                visible
                type={item.type}
                uri={mediaUri}
                aspect={aspectOf(item)}
                start={item.edits?.start || 0}
                initial={item.creative?.overlays}
                onCancel={() => setSession(null)}
                onDone={overlays => save(item.id, { overlays })}
            />
        ) : (
            <VoiceOverSheet
                visible
                type={item.type}
                uri={mediaUri}
                aspect={aspectOf(item)}
                start={item.edits?.start || 0}
                end={item.edits?.end ?? item.duration ?? null}
                initial={item.creative?.voice || null}
                onCancel={() => setSession(null)}
                onDone={voice => save(item.id, { voice })}
            />
        )
    ) : null;

    return {
        openText: (m: PickedMedia) => setSession({ kind: 'text', item: m }),
        openVoice: (m: PickedMedia) => setSession({ kind: 'voice', item: m }),
        modals,
    };
}

/** The `mediaEdits` to send with a new post (voice recordings read in as base64), or undefined. */
export async function buildMediaEdits(items: PickedMedia[]) {
    if (!items.some(m => hasEdits(m.creative))) return undefined;
    const out: any[] = [];
    for (const m of items) {
        const c = m.creative;
        if (!hasEdits(c)) { out.push(null); continue; }
        let voice: any = null;
        if (c!.voice?.uri) {
            const b64 = await FileSystem.readAsStringAsync(c!.voice.uri, { encoding: FileSystem.EncodingType.Base64 });
            voice = { data: `data:audio/mp4;base64,${b64}`, volume: c!.voice.volume, originalVolume: c!.voice.originalVolume, duration: c!.voice.duration };
        }
        out.push({ overlays: c!.overlays || [], voice, aspect: aspectOf(m) });
    }
    return out;
}
