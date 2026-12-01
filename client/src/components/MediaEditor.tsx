import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    View, Text, TouchableOpacity, StyleSheet, Modal, ScrollView, PanResponder,
    ActivityIndicator, useWindowDimensions, Alert,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Image } from './CachedImage';
import VideoEditSheet, { VideoEdits } from './VideoEditSheet';
import { PickedMedia } from '../utils/pickMedia';
import { videoFrame } from '../utils/videoUpload';

/**
 * Instagram-style editing step between picking and the caption screen:
 *  - crop photos to Portrait 4:5, Square 1:1 or Original (drag to position, pinch to zoom)
 *  - reorder, remove, add more
 *  - videos: trim, choose a cover, turn the sound off (VideoEditSheet)
 * Photos are cropped and compressed once, on "Next".
 */

export type AspectChoice = 'portrait' | 'square' | 'original';
const ASPECTS: Record<Exclude<AspectChoice, 'original'>, number> = { portrait: 4 / 5, square: 1 };
const ASPECT_LABEL: Record<AspectChoice, string> = { portrait: '4:5', square: '1:1', original: 'Original' };
// "Original" stays within what a feed can show well (like Instagram: 4:5 tall … 1.91:1 wide)
const clampAspect = (a: number) => Math.min(1.91, Math.max(0.8, a || 1));

const NO_EDITS: VideoEdits = { start: 0, end: null, muted: false, coverTime: 0, coverUri: null };
const MAX_SIDE = 1440;

type Crop = { x: number; y: number; zoom: number };

export interface MediaEditorProps {
    visible: boolean;
    items: PickedMedia[];
    /** Fixed shape (e.g. 1 for a profile photo, 3 for a banner): hides the shape choice */
    fixedAspect?: number;
    defaultAspect?: AspectChoice;
    maxItems?: number;
    /** Return the photos as data URIs as well (for screens that send them inline) */
    wantDataUri?: boolean;
    title?: string;
    doneLabel?: string;
    onAddMore?: (room: number) => Promise<PickedMedia[]>;
    onCancel: () => void;
    onDone: (items: PickedMedia[]) => void;
}

function VideoPreview({ uri, muted }: { uri: string; muted: boolean }) {
    const player = useVideoPlayer(uri, p => { p.loop = true; p.muted = true; p.play(); });
    useEffect(() => { try { player.muted = muted; } catch {} }, [player, muted]);
    return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls={false} />;
}

export default function MediaEditor({
    visible, items: initialItems, fixedAspect, defaultAspect = 'portrait', maxItems = 10, wantDataUri = false,
    title = 'Edit', doneLabel = 'Next', onAddMore, onCancel, onDone,
}: MediaEditorProps) {
    const insets = useSafeAreaInsets();
    const { width: winW, height: winH } = useWindowDimensions();
    const [items, setItems] = useState<PickedMedia[]>(initialItems);
    const [index, setIndex] = useState(0);
    const [aspectChoice, setAspectChoice] = useState<AspectChoice>(defaultAspect);
    const [crops, setCrops] = useState<Record<string, Crop>>({});
    const [busy, setBusy] = useState(false);
    const [editingVideo, setEditingVideo] = useState<PickedMedia | null>(null);

    useEffect(() => { setItems(initialItems); setIndex(0); setCrops({}); }, [initialItems]);

    // New videos get their first frame as the default cover
    useEffect(() => {
        items.forEach(m => {
            if (m.type === 'video' && !m.edits) {
                setItems(prev => prev.map(x => x.id === m.id ? { ...x, edits: { ...NO_EDITS } } : x));
                videoFrame(m.uri, 0).then(frame => {
                    if (frame) setItems(prev => prev.map(x => x.id === m.id ? { ...x, edits: { ...(x.edits || NO_EDITS), coverUri: x.edits?.coverUri || frame } } : x));
                });
            }
        });
    }, [items.length]);

    const current = items[Math.min(index, items.length - 1)];
    const firstImage = items.find(m => m.type === 'image');
    const aspect = fixedAspect
        || (aspectChoice === 'original'
            ? clampAspect(firstImage && firstImage.height ? firstImage.width / firstImage.height : 1)
            : ASPECTS[aspectChoice]);

    // The crop frame: full width, but never taller than about half the screen
    const frame = useMemo(() => {
        const maxW = Math.min(winW, 640);
        const maxH = Math.round(winH * 0.52);
        let w = maxW, h = Math.round(maxW / aspect);
        if (h > maxH) { h = maxH; w = Math.round(maxH * aspect); }
        return { w, h };
    }, [winW, winH, aspect]);

    const baseScale = (m: PickedMedia) => Math.max(frame.w / (m.width || frame.w), frame.h / (m.height || frame.h));
    const clampCrop = (m: PickedMedia, c: Crop): Crop => {
        const s = baseScale(m) * c.zoom;
        const dw = (m.width || frame.w) * s, dh = (m.height || frame.h) * s;
        return {
            zoom: c.zoom,
            x: Math.min(0, Math.max(frame.w - dw, c.x)),
            y: Math.min(0, Math.max(frame.h - dh, c.y)),
        };
    };
    const centered = (m: PickedMedia): Crop => {
        const s = baseScale(m);
        return { zoom: 1, x: (frame.w - (m.width || frame.w) * s) / 2, y: (frame.h - (m.height || frame.h) * s) / 2 };
    };
    const cropOf = (m: PickedMedia) => crops[m.id] || centered(m);

    // A new shape starts every photo centred again
    useEffect(() => { setCrops({}); }, [aspect, frame.w, frame.h]);

    // Drag to position, pinch to zoom
    const gesture = useRef<{ start: Crop; dist: number | null } | null>(null);
    const latest = useRef({ current, crops, frame });
    latest.current = { current, crops, frame };
    const pan = useMemo(() => PanResponder.create({
        onStartShouldSetPanResponder: () => latest.current.current?.type === 'image',
        onMoveShouldSetPanResponder: () => latest.current.current?.type === 'image',
        onPanResponderGrant: () => {
            const m = latest.current.current;
            if (!m) return;
            gesture.current = { start: latest.current.crops[m.id] || centered(m), dist: null };
        },
        onPanResponderMove: (e, g) => {
            const m = latest.current.current;
            const gs = gesture.current;
            if (!m || !gs) return;
            const t = e.nativeEvent.touches;
            let next: Crop;
            if (t.length >= 2) {
                const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
                if (!gs.dist) gs.dist = d;
                const zoom = Math.min(4, Math.max(1, gs.start.zoom * (d / gs.dist)));
                const cx = latest.current.frame.w / 2, cy = latest.current.frame.h / 2;
                const k = zoom / gs.start.zoom;
                next = { zoom, x: cx - (cx - gs.start.x) * k, y: cy - (cy - gs.start.y) * k };
            } else {
                gs.dist = null;
                next = { zoom: gs.start.zoom, x: gs.start.x + g.dx, y: gs.start.y + g.dy };
            }
            setCrops(prev => ({ ...prev, [m.id]: clampCrop(m, next) }));
        },
        onPanResponderRelease: () => { gesture.current = null; },
        onPanResponderTerminate: () => { gesture.current = null; },
    }), [frame.w, frame.h]);

    const move = (dir: -1 | 1) => {
        const to = index + dir;
        if (to < 0 || to >= items.length) return;
        setItems(prev => {
            const next = [...prev];
            [next[index], next[to]] = [next[to], next[index]];
            return next;
        });
        setIndex(to);
    };

    const remove = () => {
        if (!current) return;
        const next = items.filter(m => m.id !== current.id);
        if (!next.length) { onCancel(); return; }
        setItems(next);
        setIndex(i => Math.max(0, Math.min(i, next.length - 1)));
    };

    const addMore = async () => {
        if (!onAddMore) return;
        const more = await onAddMore(maxItems - items.length);
        if (more.length) {
            setItems(prev => [...prev, ...more].slice(0, maxItems));
            setIndex(items.length);
        }
    };

    const finish = async () => {
        setBusy(true);
        try {
            const out: PickedMedia[] = [];
            for (const m of items) {
                if (m.type !== 'image') { out.push(m); continue; }
                const c = cropOf(m);
                const s = baseScale(m) * c.zoom;
                const W = m.width || 0, H = m.height || 0;
                const actions: any[] = [];
                if (W && H) {
                    const cw = Math.min(W, Math.round(frame.w / s));
                    const ch = Math.min(H, Math.round(frame.h / s));
                    const ox = Math.max(0, Math.min(W - cw, Math.round(-c.x / s)));
                    const oy = Math.max(0, Math.min(H - ch, Math.round(-c.y / s)));
                    actions.push({ crop: { originX: ox, originY: oy, width: cw, height: ch } });
                    if (Math.max(cw, ch) > MAX_SIDE) {
                        actions.push({ resize: cw >= ch ? { width: MAX_SIDE } : { height: MAX_SIDE } });
                    }
                }
                const r = await manipulateAsync(m.uri, actions, { compress: 0.82, format: SaveFormat.JPEG, base64: wantDataUri });
                out.push({
                    ...m,
                    uri: r.uri,
                    width: r.width,
                    height: r.height,
                    mime: 'image/jpeg',
                    dataUri: r.base64 ? `data:image/jpeg;base64,${r.base64}` : undefined,
                });
            }
            onDone(out);
        } catch (e) {
            console.error('Edit media error:', e);
            Alert.alert('Error', 'Could not prepare your photos. Please try again.');
        } finally {
            setBusy(false);
        }
    };

    if (!visible) return null;
    const c = current && current.type === 'image' ? cropOf(current) : null;
    const s = current && c ? baseScale(current) * c.zoom : 1;

    return (
        <Modal visible animationType="slide" onRequestClose={onCancel} statusBarTranslucent>
            <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
                {/* Top bar */}
                <View style={styles.top}>
                    <TouchableOpacity onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                        <Ionicons name="close" size={26} color="#fff" />
                    </TouchableOpacity>
                    <Text style={styles.title}>{title}{items.length > 1 ? ` · ${index + 1}/${items.length}` : ''}</Text>
                    <TouchableOpacity onPress={finish} disabled={busy || !items.length} accessibilityRole="button">
                        <Text style={[styles.next, (busy || !items.length) && { opacity: 0.5 }]}>{doneLabel}</Text>
                    </TouchableOpacity>
                </View>

                {/* Preview / crop frame */}
                <View style={styles.stage}>
                    {current ? (
                        <View style={[styles.frame, { width: frame.w, height: frame.h }]} {...(current.type === 'image' ? pan.panHandlers : {})}>
                            {current.type === 'image' && c ? (
                                <>
                                    <Image
                                        source={{ uri: current.uri }}
                                        style={{ position: 'absolute', left: c.x, top: c.y, width: (current.width || frame.w) * s, height: (current.height || frame.h) * s }}
                                        resizeMode="cover"
                                    />
                                    {/* Rule-of-thirds guide */}
                                    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                                        <View style={[styles.gridV, { left: '33.33%' }]} />
                                        <View style={[styles.gridV, { left: '66.66%' }]} />
                                        <View style={[styles.gridH, { top: '33.33%' }]} />
                                        <View style={[styles.gridH, { top: '66.66%' }]} />
                                    </View>
                                </>
                            ) : (
                                <VideoPreview key={current.id} uri={current.uri} muted={Boolean(current.edits?.muted)} />
                            )}
                        </View>
                    ) : null}
                    {current?.type === 'image' ? <Text style={styles.hint}>Drag to position · pinch to zoom</Text> : null}
                    {current?.type === 'video' ? (
                        <TouchableOpacity style={styles.videoBtn} onPress={() => setEditingVideo(current)} accessibilityRole="button">
                            <Ionicons name="cut-outline" size={16} color="#000" />
                            <Text style={styles.videoBtnText}>Trim, cover & sound</Text>
                        </TouchableOpacity>
                    ) : null}
                </View>

                {/* Shape */}
                {!fixedAspect && firstImage ? (
                    <View style={styles.aspectRow}>
                        {(['portrait', 'square', 'original'] as AspectChoice[]).map(a => (
                            <TouchableOpacity
                                key={a}
                                onPress={() => setAspectChoice(a)}
                                style={[styles.aspectChip, aspectChoice === a && styles.aspectChipOn]}
                                accessibilityRole="button"
                                accessibilityState={{ selected: aspectChoice === a }}
                            >
                                <Text style={[styles.aspectText, aspectChoice === a && styles.aspectTextOn]}>{ASPECT_LABEL[a]}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                ) : null}

                {/* Order, remove, add */}
                {items.length > 1 || onAddMore ? (
                    <View>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
                            {items.map((m, i) => (
                                <TouchableOpacity key={m.id} onPress={() => setIndex(i)} style={[styles.thumb, i === index && styles.thumbOn]} accessibilityLabel={`Item ${i + 1}`}>
                                    <Image source={{ uri: m.type === 'video' ? (m.edits?.coverUri || m.uri) : m.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                                    {m.type === 'video' ? <Ionicons name="videocam" size={14} color="#fff" style={styles.thumbIcon} /> : null}
                                </TouchableOpacity>
                            ))}
                            {onAddMore && items.length < maxItems ? (
                                <TouchableOpacity onPress={addMore} style={[styles.thumb, styles.addThumb]} accessibilityRole="button" accessibilityLabel="Add more">
                                    <Ionicons name="add" size={26} color="#fff" />
                                </TouchableOpacity>
                            ) : null}
                        </ScrollView>
                        <View style={styles.tools}>
                            <TouchableOpacity onPress={() => move(-1)} disabled={index === 0} style={[styles.tool, index === 0 && { opacity: 0.35 }]} accessibilityRole="button" accessibilityLabel="Move earlier">
                                <Ionicons name="chevron-back" size={18} color="#fff" />
                                <Text style={styles.toolText}>Earlier</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={remove} style={styles.tool} accessibilityRole="button" accessibilityLabel="Remove">
                                <Ionicons name="trash-outline" size={18} color="#fff" />
                                <Text style={styles.toolText}>Remove</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={() => move(1)} disabled={index >= items.length - 1} style={[styles.tool, index >= items.length - 1 && { opacity: 0.35 }]} accessibilityRole="button" accessibilityLabel="Move later">
                                <Text style={styles.toolText}>Later</Text>
                                <Ionicons name="chevron-forward" size={18} color="#fff" />
                            </TouchableOpacity>
                        </View>
                    </View>
                ) : null}

                {busy ? (
                    <View style={styles.busy}>
                        <ActivityIndicator color="#fff" />
                        <Text style={styles.busyText}>Preparing…</Text>
                    </View>
                ) : null}

                {editingVideo ? (
                    <VideoEditSheet
                        key={editingVideo.id}
                        visible
                        uri={editingVideo.uri}
                        durationSeconds={editingVideo.duration || 0}
                        initial={editingVideo.edits || NO_EDITS}
                        onCancel={() => setEditingVideo(null)}
                        onDone={(edits) => {
                            setItems(prev => prev.map(x => x.id === editingVideo.id ? { ...x, edits } : x));
                            setEditingVideo(null);
                        }}
                    />
                ) : null}
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#000' },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, minHeight: 52 },
    title: { color: '#fff', fontSize: 16, fontWeight: '800' },
    next: { color: '#4DA3FF', fontSize: 16, fontWeight: '800' },
    stage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
    frame: { overflow: 'hidden', backgroundColor: '#111' },
    gridV: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.35)' },
    gridH: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.35)' },
    hint: { color: 'rgba(255,255,255,0.6)', fontSize: 12 },
    videoBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff', paddingHorizontal: 14, minHeight: 38, borderRadius: 19 },
    videoBtnText: { color: '#000', fontWeight: '800', fontSize: 13 },
    aspectRow: { flexDirection: 'row', justifyContent: 'center', gap: 8, paddingVertical: 10 },
    aspectChip: { paddingHorizontal: 16, minHeight: 34, borderRadius: 17, justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)' },
    aspectChipOn: { backgroundColor: '#fff', borderColor: '#fff' },
    aspectText: { color: '#fff', fontWeight: '700', fontSize: 13 },
    aspectTextOn: { color: '#000' },
    strip: { gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
    thumb: { width: 56, height: 56, borderRadius: 8, overflow: 'hidden', backgroundColor: '#222', borderWidth: 2, borderColor: 'transparent' },
    thumbOn: { borderColor: '#fff' },
    thumbIcon: { position: 'absolute', right: 3, bottom: 3 },
    addThumb: { alignItems: 'center', justifyContent: 'center', borderColor: 'rgba(255,255,255,0.35)', borderStyle: 'dashed' },
    tools: { flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 8 },
    tool: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 40, paddingHorizontal: 10 },
    toolText: { color: '#fff', fontSize: 13, fontWeight: '700' },
    busy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', gap: 8 },
    busyText: { color: '#fff', fontWeight: '700' },
});
