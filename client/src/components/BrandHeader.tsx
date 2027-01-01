import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    Animated,
    LayoutChangeEvent,
    NativeScrollEvent,
    NativeSyntheticEvent,
    StyleProp,
    ViewStyle,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { useNotificationStore } from '../store/notificationStore';

/** Loaded in App (useFonts); until then the system font's heaviest weight is used. */
export const WORDMARK_FONT = 'Montserrat_900Black';

/**
 * The POINTER wordmark, drawn the way the logo is: heavy capitals with the "O" as a gold ring and
 * dot. Drawn rather than an image so it follows light / dark mode.
 */
export function PointerWordmark({ size = 22 }: { size?: number }) {
    const { colors } = useTheme();
    const letter = { fontFamily: WORDMARK_FONT, fontSize: size, color: colors.textPrimary, letterSpacing: size * 0.02, includeFontPadding: false } as const;
    const ring = Math.round(size * 0.74);
    const border = Math.max(2, Math.round(size * 0.15));
    const dot = Math.round(ring * 0.32);
    return (
        <View style={styles.wordmark} accessible accessibilityRole="header" accessibilityLabel="Pointer">
            <Text style={letter}>P</Text>
            <View
                style={{
                    width: ring,
                    height: ring,
                    borderRadius: ring / 2,
                    borderWidth: border,
                    borderColor: colors.primary,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginHorizontal: size * 0.04,
                }}
            >
                <View style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: colors.primary }} />
            </View>
            <Text style={letter}>INTER</Text>
        </View>
    );
}

/** Round icon button for the brand bar (same size everywhere, 44pt touch target). */
export function HeaderIconButton({
    icon,
    onPress,
    label,
    badge,
    filled,
}: {
    icon: string;
    onPress: () => void;
    label: string;
    badge?: number;
    filled?: boolean;
}) {
    const { colors } = useTheme();
    return (
        <TouchableOpacity
            onPress={onPress}
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel={badge ? `${label}, ${badge} new` : label}
            hitSlop={4}
        >
            <View style={[styles.iconCircle, filled && { backgroundColor: colors.primary }]}>
                <Ionicons name={icon as any} size={22} color={filled ? colors.textInverse : colors.textPrimary} />
            </View>
            {badge ? (
                <View style={[styles.badge, { backgroundColor: colors.error, borderColor: colors.surface }]}>
                    <Text style={styles.badgeText}>{badge > 9 ? '9+' : badge}</Text>
                </View>
            ) : null}
        </TouchableOpacity>
    );
}

/**
 * Map / List switch. An icon alone (the old folded-map outline) was easy to miss, so this is a
 * small pill with a location pin and the word "Map"; while the map is showing it turns brand
 * coloured and reads "List", which says both where you are and how to get back.
 */
export function MapToggleButton({ mapOn, onPress, style }: { mapOn: boolean; onPress: () => void; style?: any }) {
    const { colors } = useTheme();
    const fg = mapOn ? colors.textInverse : colors.textPrimary;
    return (
        <TouchableOpacity
            onPress={onPress}
            style={[styles.mapToggleHit, style]}
            accessibilityRole="button"
            accessibilityLabel={mapOn ? 'Show list' : 'Show map'}
            hitSlop={4}
        >
            <View style={[
                styles.mapToggle,
                mapOn
                    ? { backgroundColor: colors.primary, borderColor: colors.primary }
                    : { backgroundColor: colors.surfaceLight, borderColor: colors.border },
            ]}>
                <Ionicons name={mapOn ? 'list' : 'location'} size={15} color={mapOn ? fg : colors.primary} />
                <Text style={[styles.mapToggleText, { color: fg }]}>{mapOn ? 'List' : 'Map'}</Text>
            </View>
        </TouchableOpacity>
    );
}

/**
 * The top bar of the main tabs: Pointer wordmark on the left; the screen's own buttons and the
 * notifications bell on the right. Covers the status bar area itself.
 */
export default function BrandHeader({
    navigation,
    actions,
    showNotifications = true,
    children,
    style,
}: {
    navigation?: any;
    actions?: React.ReactNode;
    showNotifications?: boolean;
    /** Rows under the bar (search, tabs, chips) that collapse together with it */
    children?: React.ReactNode;
    style?: StyleProp<ViewStyle>;
}) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const unread = useNotificationStore(s => s.unreadCount);
    return (
        <View style={[{ backgroundColor: colors.surface, paddingTop: insets.top, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }, style]}>
            <View style={styles.bar}>
                <PointerWordmark />
                <View style={styles.actions}>
                    {actions}
                    {showNotifications && navigation ? (
                        <HeaderIconButton
                            icon={unread > 0 ? 'notifications' : 'notifications-outline'}
                            label="Notifications"
                            badge={unread}
                            onPress={() => navigation.navigate('Notifications')}
                        />
                    ) : null}
                </View>
            </View>
            {children}
        </View>
    );
}

/**
 * Collapsing top area (search, switches, filters), the same on every list:
 *  - swipe up through the list (reading on): it slides away
 *  - swipe down even a little: it comes straight back
 *  - at the very top of the list it is always shown
 * 'paged' (full-screen Showcase) sits over the videos; call setHidden as you move between them.
 *
 * Usage: put the header in <Animated.View style={collapsible.style} onLayout={collapsible.onLayout}>,
 * give the list `onScroll={collapsible.onScroll}` and `contentContainerStyle={{ paddingTop: collapsible.height }}`.
 * `belowHeader`: the screen already has a navigation title bar above (e.g. Homes, Events), so the
 * whole area slides away and the status bar needs no cover.
 *
 * One animated value, always moved by the native driver, so switching between the feed and the
 * Showcase can never leave the header stuck. Call reset() when the list changes (e.g. tab switch).
 */
export function useCollapsibleHeader(enabled = true, mode: 'scroll' | 'paged' = 'scroll', opts: { belowHeader?: boolean } = {}) {
    const insets = useSafeAreaInsets();
    const top = opts.belowHeader ? 0 : insets.top;
    const [height, setHeight] = useState(0);
    const [hidden, setHiddenState] = useState(false);
    const shift = useRef(new Animated.Value(0)).current; // 0 shown, 1 hidden
    const hiddenRef = useRef(false);
    const lastY = useRef(0);
    const travel = Math.max(0, height - top);

    const translateY = useMemo(
        () => (enabled && travel > 0 ? shift.interpolate({ inputRange: [0, 1], outputRange: [0, -travel], extrapolate: 'clamp' }) : 0),
        [enabled, travel, shift],
    );

    const setHidden = useCallback((h: boolean) => {
        if (hiddenRef.current === h) return;
        hiddenRef.current = h;
        setHiddenState(h);
        Animated.timing(shift, { toValue: h ? 1 : 0, duration: 200, useNativeDriver: true }).start();
    }, [shift]);

    const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
        const y = contentOffset.y;
        const dy = y - lastY.current;
        lastY.current = y;
        // Near the top: always shown
        if (y <= Math.max(24, travel * 0.6)) { setHidden(false); return; }
        // Ignore the bounce at the very end of the list
        if (y + layoutMeasurement.height >= contentSize.height - 4) return;
        if (dy > 6) setHidden(true);
        else if (dy < -6) setHidden(false);
    }, [setHidden, travel]);

    const onLayout = useCallback((e: LayoutChangeEvent) => {
        const h = Math.round(e.nativeEvent.layout.height);
        setHeight(prev => (Math.abs(prev - h) > 1 ? h : prev));
    }, []);

    const style: StyleProp<ViewStyle> = enabled
        ? { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, elevation: 4, transform: [{ translateY: translateY as any }] }
        : null;

    /** Keeps the status bar area covered while the header is slid away */
    const statusBarCover = enabled && !opts.belowHeader ? (
        <StatusBarCover />
    ) : null;

    const reset = () => { lastY.current = 0; hiddenRef.current = false; shift.setValue(0); setHiddenState(false); };

    return {
        // Space lists leave at the top; the paged Showcase runs underneath the header instead
        height: enabled && mode === 'scroll' ? height : 0,
        /** How far down the header reaches right now (for content drawn under it) */
        overlap: enabled ? (hidden ? top : height) : 0,
        hidden,
        onScroll, onLayout, style, statusBarCover, setHidden, reset,
    };
}

function StatusBarCover() {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    if (!insets.top) return null;
    return <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: colors.surface, zIndex: 20, elevation: 5 }} />;
}

const styles = StyleSheet.create({
    bar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingLeft: 16,
        paddingRight: 8,
        minHeight: 52,
    },
    wordmark: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    actions: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    iconButton: {
        width: 44,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
    },
    mapToggleHit: {
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 2,
    },
    mapToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        height: 32,
        paddingHorizontal: 10,
        borderRadius: 16,
        borderWidth: 1,
    },
    mapToggleText: {
        fontSize: 13,
        fontWeight: '700',
    },
    iconCircle: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    badge: {
        position: 'absolute',
        top: 4,
        right: 3,
        minWidth: 18,
        height: 18,
        borderRadius: 9,
        paddingHorizontal: 4,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 2,
    },
    badgeText: {
        color: '#FFFFFF',
        fontSize: 10,
        fontWeight: '800',
    },
});
