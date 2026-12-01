import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Modal, StyleSheet, Text, TouchableWithoutFeedback, View, AccessibilityInfo } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useToastStore } from '../store/toastStore';

const SUCCESS = '#10B981';
const ERROR = '#EF4444';

/**
 * The small ✓ / ✕ shown in the middle of the screen after an action.
 * It sits in its own see-through layer so it also shows above open sheets and pop-ups;
 * a tap anywhere closes it early.
 */
export default function ToastHost() {
    const current = useToastStore(s => s.current);
    const hide = useToastStore(s => s.hide);
    const fade = useRef(new Animated.Value(0)).current;
    const pop = useRef(new Animated.Value(0.6)).current;

    useEffect(() => {
        if (!current) return;
        fade.setValue(0);
        pop.setValue(0.6);
        Animated.parallel([
            Animated.timing(fade, { toValue: 1, duration: 140, useNativeDriver: true }),
            Animated.spring(pop, { toValue: 1, friction: 5, tension: 140, useNativeDriver: true }),
        ]).start();

        const label = current.text || (current.kind === 'success' ? 'Done' : 'Something went wrong');
        AccessibilityInfo.announceForAccessibility?.(label);

        // Errors stay a little longer, and longer again when there is more to read
        const base = current.kind === 'success' ? 1200 : 1800;
        const ms = Math.min(4000, base + (current.text?.length || 0) * 25);
        const id = current.id;
        const timer = setTimeout(() => close(id), ms);
        return () => clearTimeout(timer);
    }, [current?.id]);

    const close = (id: number) => {
        Animated.timing(fade, { toValue: 0, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(() => {
            if (useToastStore.getState().current?.id === id) hide();
        });
    };

    if (!current) return null;
    const ok = current.kind === 'success';

    return (
        <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={() => close(current.id)}>
            <TouchableWithoutFeedback onPress={() => close(current.id)} accessibilityRole="alert">
                <View style={styles.center}>
                    <Animated.View style={[styles.box, { opacity: fade, transform: [{ scale: pop }] }]}>
                        <View style={[styles.circle, { backgroundColor: ok ? SUCCESS : ERROR }]}>
                            <Ionicons name={ok ? 'checkmark' : 'close'} size={30} color="#FFFFFF" />
                        </View>
                        {current.text ? (
                            <Text style={styles.text} numberOfLines={3}>{current.text}</Text>
                        ) : null}
                    </Animated.View>
                </View>
            </TouchableWithoutFeedback>
        </Modal>
    );
}

const styles = StyleSheet.create({
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40 },
    box: {
        minWidth: 96,
        maxWidth: 260,
        paddingVertical: 16,
        paddingHorizontal: 18,
        borderRadius: 20,
        alignItems: 'center',
        gap: 10,
        backgroundColor: 'rgba(20, 22, 28, 0.92)',
        elevation: 12,
        shadowColor: '#000',
        shadowOpacity: 0.25,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
    },
    circle: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
    text: { color: '#FFFFFF', fontSize: 13, fontWeight: '600', textAlign: 'center', lineHeight: 18 },
});
