import React, { useCallback, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import MediaTextEditor from '../components/MediaTextEditor';
import VoiceOverSheet from '../components/VoiceOverSheet';
import FilterSheet from '../components/FilterSheet';
import { hasFilter } from '../utils/filters';
import { bakeImageFilter } from '../utils/bakeFilter';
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
    const [session, setSession] = useState<{ kind: 'text' | 'voice' | 'filter'; item: PickedMedia } | null>(null);

    const save = useCallback((id: string, patch: Partial<MediaEdit>) => {
        update(items => items.map(m => m.id === id ? { ...m, creative: { ...(m.creative || {}), ...patch } } : m));
        setSession(null);
    }, [update]);

    const item = session?.item;
    const mediaUri = item ? (item.type === 'video' ? item.uri : item.uri) : '';
    const modals = item ? (
        session!.kind === 'filter' ? (
            <FilterSheet
                visible
                type={item.type}
                uri={mediaUri}
                coverUri={item.edits?.coverUri || undefined}
                aspect={aspectOf(item)}
                start={item.edits?.start || 0}
                initial={item.creative?.filter || null}
                onCancel={() => setSession(null)}
                onDone={filter => save(item.id, { filter })}
            />
        ) : session!.kind === 'text' ? (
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
        openFilter: (m: PickedMedia) => setSession({ kind: 'filter', item: m }),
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
        // Photos have their filter baked in (photoForUpload); videos keep it as a setting
        const filter = m.type === 'video' && hasFilter(c!.filter) ? c!.filter : null;
        if (!(c!.overlays?.length) && !voice && !filter) { out.push(null); continue; }
        out.push({ overlays: c!.overlays || [], voice, aspect: aspectOf(m), ...(filter ? { filter } : {}) });
    }
    return out.some(Boolean) ? out : undefined;
}

/** The photo to upload: with its filter baked in when one was chosen, otherwise as it is. */
export async function photoForUpload(m: PickedMedia): Promise<string> {
    const plain = m.dataUri || m.uri;
    if (m.type !== 'image' || !hasFilter(m.creative?.filter)) return plain;
    return (await bakeImageFilter(m.uri, m.creative!.filter)) || plain;
}
