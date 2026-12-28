import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { TextOverlay, fontStyle, contrastOn } from '../utils/mediaEdits';

/** One piece of text drawn at its place on a picture of the given size. */
export function OverlayText({ o, width, height, selected }: { o: TextOverlay; width: number; height: number; selected?: boolean }) {
    const fontSize = Math.max(10, o.size * width);
    const boxColor = o.bg ? o.color : 'transparent';
    const color = o.bg ? contrastOn(o.color) : o.color;
    return (
        <View
            pointerEvents="none"
            style={{
                position: 'absolute',
                left: 0,
                top: o.y * height - fontSize * 0.75,
                width,
                alignItems: 'center',
                transform: [{ translateX: (o.x - 0.5) * width }],
            }}
        >
            <Text
                style={[
                    {
                        fontSize,
                        lineHeight: fontSize * 1.2,
                        color,
                        textAlign: 'center',
                        maxWidth: width * 0.9,
                        paddingHorizontal: o.bg ? fontSize * 0.35 : 0,
                        paddingVertical: o.bg ? fontSize * 0.1 : 0,
                        backgroundColor: boxColor,
                        borderRadius: fontSize * 0.3,
                        overflow: 'hidden',
                    },
                    !o.bg && styles.shadow,
                    fontStyle(o.font),
                    selected && styles.selected,
                ]}
            >
                {o.text}
            </Text>
        </View>
    );
}

/**
 * All the text of one photo or video, laid over it (fills its parent). When the picture is
 * shown cropped ('cover') or with bands ('contain'), pass its aspect so the text lands on the
 * same spot of the picture.
 */
export default function TextOverlays({ overlays, aspect, fit = 'cover' }: { overlays?: TextOverlay[] | null; aspect?: number | null; fit?: 'cover' | 'contain' }) {
    const [size, setSize] = useState({ w: 0, h: 0 });
    if (!overlays || !overlays.length) return null;
    let box = { x: 0, y: 0, w: size.w, h: size.h };
    if (aspect && size.w && size.h) {
        const boxAspect = size.w / size.h;
        const wider = aspect > boxAspect;
        const useWidth = fit === 'cover' ? !wider : wider;
        const w = useWidth ? size.w : size.h * aspect;
        const h = useWidth ? size.w / aspect : size.h;
        box = { x: (size.w - w) / 2, y: (size.h - h) / 2, w, h };
    }
    return (
        <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}
            onLayout={e => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        >
            {size.w > 0 ? (
                <View style={{ position: 'absolute', left: box.x, top: box.y, width: box.w, height: box.h }}>
                    {overlays.map((o, i) => <OverlayText key={o.id || i} o={o} width={box.w} height={box.h} />)}
                </View>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    shadow: { textShadowColor: 'rgba(0,0,0,0.65)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
    selected: { borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', borderStyle: 'dashed' },
});
