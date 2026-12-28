import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, View, Text, StyleSheet, TouchableOpacity, ScrollView, AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from './CachedImage';
import { useTheme } from '../context/ThemeContext';
import { announcementAPI } from '../services/api';
import { SPACING, FONT_SIZES } from '../constants/theme';

/**
 * Messages from Pointer (New Year, Eid, Christmas, news …) that pop up once on this phone when the
 * app is opened or brought back. Which ones were shown is remembered on the phone, so each shows
 * once; several current ones show one after another. Waits while another screen (the Terms
 * agreement) needs to be dealt with first.
 */

const SEEN_KEY = 'pointer.announcements.seen';
const MAX_REMEMBERED = 100;

async function readSeen(): Promise<string[]> {
    try { return JSON.parse((await AsyncStorage.getItem(SEEN_KEY)) || '[]'); } catch { return []; }
}
async function markSeen(id: string) {
    const seen = await readSeen();
    if (!seen.includes(id)) await AsyncStorage.setItem(SEEN_KEY, JSON.stringify([...seen, id].slice(-MAX_REMEMBERED))).catch(() => {});
}

export default function AnnouncementGate({ enabled, userKey }: { enabled: boolean; userKey: string }) {
    const { colors } = useTheme();
    const styles = getStyles(colors);
    const [queue, setQueue] = useState<any[]>([]);
    const checking = useRef(false);

    const check = useCallback(async () => {
        if (!enabled || checking.current) return;
        checking.current = true;
        try {
            const [res, seen] = await Promise.all([announcementAPI.active(), readSeen()]);
            const fresh = (res.data?.announcements || []).filter((a: any) => !seen.includes(a.id));
            setQueue(q => (q.length ? q : fresh));
        } catch {
            // offline or server asleep: try again next time the app is opened
        } finally {
            checking.current = false;
        }
    }, [enabled]);

    useEffect(() => { check(); }, [check, userKey]);
    useEffect(() => {
        const sub = AppState.addEventListener('change', s => { if (s === 'active') check(); });
        return () => sub.remove();
    }, [check]);

    const current = enabled ? queue[0] : null;
    const close = () => {
        if (!current) return;
        markSeen(current.id);
        setQueue(q => q.slice(1));
    };

    return (
        <Modal visible={Boolean(current)} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
            <View style={styles.backdrop}>
                {current ? (
                    <View style={styles.card} accessibilityViewIsModal>
                        {current.imageUrl ? (
                            <Image source={{ uri: current.imageUrl }} style={styles.image} resizeMode="cover" />
                        ) : current.emoji ? (
                            <Text style={styles.emoji}>{current.emoji}</Text>
                        ) : null}
                        <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={styles.body}>
                            <Text style={styles.title} accessibilityRole="header">{current.title}</Text>
                            <Text style={styles.message}>{current.message}</Text>
                            <Text style={styles.from}>From the Pointer team</Text>
                        </ScrollView>
                        <TouchableOpacity style={styles.button} onPress={close} accessibilityRole="button">
                            <Text style={styles.buttonText}>{current.buttonText || 'OK'}</Text>
                        </TouchableOpacity>
                    </View>
                ) : null}
            </View>
        </Modal>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: SPACING.lg },
    card: { width: '100%', maxWidth: 420, borderRadius: 22, backgroundColor: colors.background, overflow: 'hidden', paddingBottom: SPACING.md },
    image: { width: '100%', aspectRatio: 16 / 9, backgroundColor: colors.surfaceLight },
    emoji: { fontSize: 56, textAlign: 'center', marginTop: SPACING.lg },
    body: { paddingHorizontal: SPACING.lg, paddingTop: SPACING.md, gap: 8 },
    title: { fontSize: FONT_SIZES.xl, fontWeight: '900', color: colors.textPrimary, textAlign: 'center' },
    message: { fontSize: 15, lineHeight: 22, color: colors.textPrimary, textAlign: 'center' },
    from: { fontSize: 12, color: colors.textSecondary, textAlign: 'center', marginTop: 4 },
    button: { marginHorizontal: SPACING.lg, marginTop: SPACING.md, minHeight: 48, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    buttonText: { color: '#fff', fontWeight: '900', fontSize: 16 },
});
