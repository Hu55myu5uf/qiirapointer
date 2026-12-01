import React, { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import MediaEditor, { AspectChoice } from '../components/MediaEditor';
import { PickedMedia, PickKinds, pickFromLibrary, captureWithCamera } from '../utils/pickMedia';

export interface ComposeOptions {
    kinds?: PickKinds;
    max?: number;
    fixedAspect?: number;
    defaultAspect?: AspectChoice;
    wantDataUri?: boolean;
    title?: string;
    doneLabel?: string;
    /** Open the camera instead of the photo picker */
    camera?: boolean;
}

/**
 * The upload flow used across Pointer: system photo picker (or camera) → MediaEditor → the
 * finished items. Render `editor` somewhere in the screen.
 *
 *   const media = useMediaComposer();
 *   const items = await media.pick({ kinds: 'both', max: 10 });   // null when cancelled
 *   ...
 *   {media.editor}
 */
export function useMediaComposer() {
    const [session, setSession] = useState<{ items: PickedMedia[]; opts: ComposeOptions } | null>(null);
    const resolver = useRef<((v: PickedMedia[] | null) => void) | null>(null);

    const openEditor = useCallback((items: PickedMedia[], opts: ComposeOptions) => new Promise<PickedMedia[] | null>(resolve => {
        resolver.current = resolve;
        setSession({ items, opts });
    }), []);

    /** Pick (or shoot), then edit. Resolves with the edited items, or null if cancelled. */
    const pick = useCallback(async (opts: ComposeOptions = {}) => {
        const picked = opts.camera
            ? await captureWithCamera({ kinds: opts.kinds })
            : await pickFromLibrary({ kinds: opts.kinds, max: opts.max });
        if (!picked.length) return null;
        return openEditor(picked, opts);
    }, [openEditor]);

    /** Re-open the editor on items already chosen (to re-crop, reorder or trim). */
    const edit = useCallback((items: PickedMedia[], opts: ComposeOptions = {}) => openEditor(items, opts), [openEditor]);

    /**
     * One photo with a fixed shape (profile photo 1:1, banner 3:1, …): asks Camera or Gallery,
     * then crops. Calls onPicked with the edited file.
     */
    const choosePhoto = useCallback((title: string, fixedAspect: number, onPicked: (uri: string, item: PickedMedia) => void, extra: Partial<ComposeOptions> = {}) => {
        const go = async (camera: boolean) => {
            const res = await pick({ kinds: 'images', max: 1, fixedAspect, camera, doneLabel: 'Done', ...extra });
            if (res?.[0]) onPicked(res[0].dataUri || res[0].uri, res[0]);
        };
        Alert.alert(title, 'Choose image source:', [
            { text: 'Snap with Camera', onPress: () => go(true) },
            { text: 'Choose from Gallery', onPress: () => go(false) },
            { text: 'Cancel', style: 'cancel' },
        ]);
    }, [pick]);

    const close = (value: PickedMedia[] | null) => {
        resolver.current?.(value);
        resolver.current = null;
        setSession(null);
    };

    const editor = session ? (
        <MediaEditor
            visible
            items={session.items}
            fixedAspect={session.opts.fixedAspect}
            defaultAspect={session.opts.defaultAspect}
            maxItems={session.opts.max || 1}
            wantDataUri={session.opts.wantDataUri}
            title={session.opts.title}
            doneLabel={session.opts.doneLabel}
            onAddMore={(session.opts.max || 1) > 1 ? (room) => pickFromLibrary({ kinds: session.opts.kinds, max: room }) : undefined}
            onCancel={() => close(null)}
            onDone={(items) => close(items)}
        />
    ) : null;

    return { pick, edit, choosePhoto, editor };
}
