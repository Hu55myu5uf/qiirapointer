import React, { useState } from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet, ScrollView, Platform, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Canvas, ColorMatrix, Image as SkiaImage, useImage, SkImage } from '@shopify/react-native-skia';
import { Image } from './CachedImage';
import FilterTint from './FilterTint';
import { FILTERS, FilterKey, filterMatrix, filterStyle } from '../utils/filters';

/**
 * Choose a filter for a photo or video: big preview on top, the filters as small previews below.
 * Photos are previewed with Skia (exactly what gets baked in); videos with the same filter the
 * feed uses while playing.
 */

// Video filters need Android 12 or newer to show
const VIDEO_FILTERS_SHOW = Platform.OS === 'android' && Number(Platform.Version) >= 31;

function PhotoPreview({ image, filter, w, h }: { image: SkImage | null; filter: FilterKey; w: number; h: number }) {
    if (!image) return <View style={{ width: w, height: h, backgroundColor: '#111' }} />;
    return (
        <Canvas style={{ width: w, height: h }}>
            <SkiaImage image={image} x={0} y={0} width={w} height={h} fit="cover">
                <ColorMatrix matrix={filterMatrix(filter)} />
            </SkiaImage>
        </Canvas>
    );
}

export default function FilterSheet({
    visible, type, uri, coverUri, aspect, start = 0, initial, onCancel, onDone,
}: {
    visible: boolean;
    type: 'image' | 'video';
    uri: string;
    /** Videos: the cover picture, for the small previews */
    coverUri?: string;
    aspect: number;
    start?: number;
    initial?: FilterKey | null;
    onCancel: () => void;
    onDone: (filter: FilterKey | null) => void;
}) {
    const insets = useSafeAreaInsets();
    const { width: winW, height: winH } = useWindowDimensions();
    const [filter, setFilter] = useState<FilterKey>(initial || 'original');
    const image = useImage(type === 'image' ? uri : null);
    const player = useVideoPlayer(type === 'video' ? uri : null, p => {
        p.loop = true;
        p.muted = true;
        if (start > 0) p.currentTime = start;
        p.play();
    });

    const frame = (() => {
        const maxW = Math.min(winW, 640), maxH = winH - insets.top - insets.bottom - 230;
        let w = maxW, h = maxW / aspect;
        if (h > maxH) { h = maxH; w = maxH * aspect; }
        return { w: Math.round(w), h: Math.round(h) };
    })();
    const thumbW = 66, thumbH = 88;

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onCancel} statusBarTranslucent>
            <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + 10 }]}>
                <View style={styles.top}>
                    <TouchableOpacity onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={10}>
                        <Ionicons name="close" size={26} color="#fff" />
                    </TouchableOpacity>
                    <Text style={styles.title}>Filters</Text>
                    <TouchableOpacity onPress={() => onDone(filter === 'original' ? null : filter)} accessibilityRole="button">
                        <Text style={styles.done}>Done</Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.stage}>
                    {type === 'image' ? (
                        <PhotoPreview image={image} filter={filter} w={frame.w} h={frame.h} />
                    ) : (
                        <View style={{ width: frame.w, height: frame.h, overflow: 'hidden', backgroundColor: '#111' }}>
                            <View style={[StyleSheet.absoluteFill, { filter: filterStyle(filter) } as any]}>
                                <VideoView
                                    player={player}
                                    style={StyleSheet.absoluteFill}
                                    contentFit="cover"
                                    nativeControls={false}
                                    surfaceType="textureView"
                                />
                            </View>
                            <FilterTint filter={filter} />
                        </View>
                    )}
                </View>

                {type === 'video' && !VIDEO_FILTERS_SHOW ? (
                    <Text style={styles.note}>Video filters show on Android 12 and newer. On older phones the video plays without the filter.</Text>
                ) : null}

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
                    {FILTERS.map(f => {
                        const on = f.key === filter;
                        return (
                            <TouchableOpacity
                                key={f.key}
                                onPress={() => setFilter(f.key)}
                                style={styles.item}
                                accessibilityRole="button"
                                accessibilityState={{ selected: on }}
                                accessibilityLabel={`${f.label} filter`}
                            >
                                <View style={[styles.thumb, on && styles.thumbOn]}>
                                    {type === 'image' ? (
                                        <PhotoPreview image={image} filter={f.key} w={thumbW} h={thumbH} />
                                    ) : coverUri ? (
                                        <View style={{ width: thumbW, height: thumbH }}>
                                            <View style={[StyleSheet.absoluteFill, { filter: filterStyle(f.key) } as any]}>
                                                <Image source={{ uri: coverUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                                            </View>
                                            <FilterTint filter={f.key} />
                                        </View>
                                    ) : (
                                        <View style={{ width: thumbW, height: thumbH, backgroundColor: '#222' }} />
                                    )}
                                </View>
                                <Text style={[styles.label, on && styles.labelOn]}>{f.label}</Text>
                            </TouchableOpacity>
                        );
                    })}
                </ScrollView>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#000' },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, height: 52 },
    title: { color: '#fff', fontWeight: '800', fontSize: 16 },
    done: { color: '#E2B96B', fontWeight: '900', fontSize: 16 },
    stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    note: { color: 'rgba(255,255,255,0.7)', fontSize: 12, textAlign: 'center', paddingHorizontal: 24, marginTop: 8 },
    strip: { paddingHorizontal: 12, paddingTop: 14, gap: 10 },
    item: { alignItems: 'center', gap: 6 },
    thumb: { width: 70, height: 92, borderRadius: 10, overflow: 'hidden', borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
    thumbOn: { borderColor: '#E2B96B' },
    label: { color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: '600' },
    labelOn: { color: '#fff', fontWeight: '800' },
});
