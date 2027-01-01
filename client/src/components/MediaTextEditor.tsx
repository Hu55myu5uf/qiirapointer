import React, { useMemo, useRef, useState } from 'react';
import {
    Modal,
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    PanResponder,
    TextInput,
    useWindowDimensions,
    Platform,
    ScrollView,
} from 'react-native';
import { KeyboardAvoidingView } from './Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Image } from './CachedImage';
import { OverlayText } from './TextOverlays';
import {
    TextOverlay, OVERLAY_COLORS, OVERLAY_FONTS, MAX_OVERLAYS, MAX_OVERLAY_TEXT, fontStyle,
} from '../utils/mediaEdits';

/**
 * Write on a photo or video: add text, drag it where you want, pinch to make it bigger or
 * smaller, choose colour, style and a box behind it. Returns the text pieces (positions as
 * fractions of the picture).
 */

const newId = () => `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

function LoopingVideo({ uri, start }: { uri: string; start: number }) {
    const player = useVideoPlayer(uri, p => { p.loop = true; p.muted = true; if (start > 0) p.currentTime = start; p.play(); });
    return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />;
}

export default function MediaTextEditor({
    visible, type, uri, aspect, start = 0, initial, onCancel, onDone,
}: {
    visible: boolean;
    type: 'image' | 'video';
    uri: string;
    /** width / height of the picture */
    aspect: number;
    start?: number;
    initial?: TextOverlay[];
    onCancel: () => void;
    onDone: (overlays: TextOverlay[]) => void;
}) {
    const insets = useSafeAreaInsets();
    const { width: winW, height: winH } = useWindowDimensions();
    const [items, setItems] = useState<TextOverlay[]>(() => (initial || []).map(o => ({ ...o, id: o.id || newId() })));
    const [selected, setSelected] = useState<string | null>(null);
    const [typing, setTyping] = useState<{ id: string | null; text: string } | null>(null);
    const [style, setStyle] = useState<{ color: string; font: TextOverlay['font']; bg: boolean }>({ color: '#FFFFFF', font: 'bold', bg: false });

    // The picture at its own shape, as large as fits
    const frame = useMemo(() => {
        const maxW = Math.min(winW, 640);
        const maxH = winH - insets.top - insets.bottom - 230;
        let w = maxW, h = maxW / aspect;
        if (h > maxH) { h = maxH; w = maxH * aspect; }
        return { w: Math.round(w), h: Math.round(h) };
    }, [winW, winH, aspect, insets.top, insets.bottom]);

    const sel = items.find(i => i.id === selected) || null;

    // Which text is under a finger (roughly its box), topmost first
    const hit = (x: number, y: number, list: TextOverlay[]) => {
        for (let i = list.length - 1; i >= 0; i--) {
            const o = list[i];
            const fs = o.size * frame.w;
            const lines = Math.max(1, Math.ceil((o.text.length * fs * 0.55) / (frame.w * 0.9)));
            const bw = Math.min(frame.w * 0.9, o.text.length * fs * 0.6) + 24;
            const bh = lines * fs * 1.25 + 24;
            if (Math.abs(x - o.x * frame.w) <= bw / 2 && Math.abs(y - o.y * frame.h) <= bh / 2) return o;
        }
        return null;
    };

    const latest = useRef({ items, frame });
    latest.current = { items, frame };
    const gesture = useRef<{ id: string; sx: number; sy: number; ox: number; oy: number; size: number; dist: number | null; moved: boolean } | null>(null);

    const pan = useMemo(() => PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
            const { locationX, locationY } = e.nativeEvent;
            const o = hit(locationX, locationY, latest.current.items);
            if (!o) { gesture.current = null; setSelected(null); return; }
            setSelected(o.id!);
            gesture.current = { id: o.id!, sx: locationX, sy: locationY, ox: o.x, oy: o.y, size: o.size, dist: null, moved: false };
        },
        onPanResponderMove: (e, g) => {
            const gs = gesture.current;
            if (!gs) return;
            const { w, h } = latest.current.frame;
            const t = e.nativeEvent.touches;
            if (t.length >= 2) {
                const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
                if (!gs.dist) gs.dist = d;
                const size = Math.min(0.2, Math.max(0.03, gs.size * (d / gs.dist)));
                gs.moved = true;
                setItems(prev => prev.map(o => o.id === gs.id ? { ...o, size } : o));
                return;
            }
            if (Math.abs(g.dx) + Math.abs(g.dy) > 4) gs.moved = true;
            const x = Math.min(0.97, Math.max(0.03, gs.ox + g.dx / w));
            const y = Math.min(0.97, Math.max(0.03, gs.oy + g.dy / h));
            setItems(prev => prev.map(o => o.id === gs.id ? { ...o, x, y } : o));
        },
        onPanResponderRelease: () => {
            const gs = gesture.current;
            gesture.current = null;
            // A tap on text: edit its words
            if (gs && !gs.moved) {
                const o = latest.current.items.find(i => i.id === gs.id);
                if (o) setTyping({ id: o.id!, text: o.text });
            }
        },
        onPanResponderTerminate: () => { gesture.current = null; },
    }), [frame.w, frame.h]);

    const startNew = () => {
        if (items.length >= MAX_OVERLAYS) return;
        setSelected(null);
        setTyping({ id: null, text: '' });
    };

    const commitTyping = () => {
        if (!typing) return;
        const text = typing.text.trim().slice(0, MAX_OVERLAY_TEXT);
        if (typing.id) {
            setItems(prev => text ? prev.map(o => o.id === typing.id ? { ...o, text } : o) : prev.filter(o => o.id !== typing.id));
        } else if (text) {
            const id = newId();
            setItems(prev => [...prev, { id, text, x: 0.5, y: 0.45, size: 0.075, color: style.color, font: style.font, bg: style.bg }]);
            setSelected(id);
        }
        setTyping(null);
    };

    // Style buttons change the selected text, or the next one
    const applyStyle = (patch: Partial<typeof style>) => {
        setStyle(s => ({ ...s, ...patch }));
        if (sel) setItems(prev => prev.map(o => o.id === sel.id ? { ...o, ...patch } : o));
    };
    const current = sel ? { color: sel.color, font: sel.font, bg: sel.bg } : style;

    if (!visible) return null;

    return (
        <Modal visible animationType="slide" onRequestClose={onCancel} statusBarTranslucent>
            <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
                <View style={styles.top}>
                    <TouchableOpacity onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={10}>
                        <Ionicons name="close" size={26} color="#fff" />
                    </TouchableOpacity>
                    <Text style={styles.title}>Text</Text>
                    <TouchableOpacity onPress={() => onDone(items.map(({ id, ...o }) => o))} accessibilityRole="button">
                        <Text style={styles.done}>Done</Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.stage}>
                    <View style={{ width: frame.w, height: frame.h, overflow: 'hidden', backgroundColor: '#111' }} {...pan.panHandlers}>
                        {type === 'video'
                            ? <LoopingVideo uri={uri} start={start} />
                            : <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />}
                        {items.map(o => (o.id === typing?.id ? null : <OverlayText key={o.id} o={o} width={frame.w} height={frame.h} selected={o.id === selected} />))}
                    </View>
                    <Text style={styles.hint}>
                        {items.length ? 'Drag to move · pinch to resize · tap to change the words' : 'Tap “Add text” to write on your picture'}
                    </Text>
                </View>

                {/* Style: colour, font, box; delete */}
                <View style={styles.toolsWrap}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.colors}>
                        {OVERLAY_COLORS.map(c => (
                            <TouchableOpacity key={c} onPress={() => applyStyle({ color: c })} accessibilityLabel={`Colour ${c}`}
                                style={[styles.swatch, { backgroundColor: c }, current.color === c && styles.swatchOn]} />
                        ))}
                    </ScrollView>
                    <View style={styles.row}>
                        {OVERLAY_FONTS.map(f => (
                            <TouchableOpacity key={f.key} onPress={() => applyStyle({ font: f.key })}
                                style={[styles.chip, current.font === f.key && styles.chipOn]} accessibilityRole="button">
                                <Text style={[styles.chipText, fontStyle(f.key), current.font === f.key && styles.chipTextOn]}>{f.label}</Text>
                            </TouchableOpacity>
                        ))}
                        <TouchableOpacity onPress={() => applyStyle({ bg: !current.bg })} style={[styles.chip, current.bg && styles.chipOn]}
                            accessibilityRole="button" accessibilityLabel="Box behind text">
                            <Ionicons name="square" size={14} color={current.bg ? '#000' : '#fff'} />
                        </TouchableOpacity>
                    </View>
                    <View style={styles.row}>
                        <TouchableOpacity style={[styles.addBtn, items.length >= MAX_OVERLAYS && { opacity: 0.4 }]} onPress={startNew} disabled={items.length >= MAX_OVERLAYS} accessibilityRole="button">
                            <Text style={styles.addBtnText}>Aa  Add text</Text>
                        </TouchableOpacity>
                        {sel ? (
                            <TouchableOpacity style={styles.delBtn} onPress={() => { setItems(prev => prev.filter(o => o.id !== sel.id)); setSelected(null); }} accessibilityRole="button" accessibilityLabel="Delete text">
                                <Ionicons name="trash-outline" size={18} color="#fff" />
                            </TouchableOpacity>
                        ) : null}
                    </View>
                </View>

                {/* Typing */}
                {typing ? (
                    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.typing}>
                        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={commitTyping} />
                        <TextInput
                            autoFocus
                            multiline
                            value={typing.text}
                            onChangeText={t => setTyping(v => v ? { ...v, text: t.slice(0, MAX_OVERLAY_TEXT) } : v)}
                            placeholder="Type something…"
                            placeholderTextColor="rgba(255,255,255,0.5)"
                            style={[styles.typingInput, fontStyle(current.font), { color: current.bg ? '#fff' : current.color }]}
                        />
                        <TouchableOpacity onPress={commitTyping} style={styles.typingDone} accessibilityRole="button">
                            <Text style={styles.done}>Done</Text>
                        </TouchableOpacity>
                    </KeyboardAvoidingView>
                ) : null}
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#000' },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, height: 52 },
    title: { color: '#fff', fontWeight: '800', fontSize: 16 },
    done: { color: '#E2B96B', fontWeight: '900', fontSize: 16 },
    stage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
    hint: { color: 'rgba(255,255,255,0.65)', fontSize: 12 },
    toolsWrap: { paddingHorizontal: 12, paddingBottom: 10, gap: 10 },
    colors: { gap: 10, paddingVertical: 2 },
    swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'rgba(255,255,255,0.35)' },
    swatchOn: { borderColor: '#fff', transform: [{ scale: 1.15 }] },
    row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    chip: { height: 34, paddingHorizontal: 12, borderRadius: 17, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', alignItems: 'center', justifyContent: 'center' },
    chipOn: { backgroundColor: '#fff', borderColor: '#fff' },
    chipText: { color: '#fff', fontSize: 13 },
    chipTextOn: { color: '#000' },
    addBtn: { flex: 1, height: 44, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
    addBtnText: { color: '#000', fontWeight: '900', fontSize: 15 },
    delBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center' },
    typing: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', padding: 24 },
    typingInput: { fontSize: 28, textAlign: 'center', minHeight: 60 },
    typingDone: { position: 'absolute', top: 60, right: 20 },
});
