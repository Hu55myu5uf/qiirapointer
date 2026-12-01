import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from './CachedImage';
import { useTheme } from '../context/ThemeContext';
import { useUploadStore } from '../store/uploadStore';

/** The small "Posting… 45%" bar at the top of the app while a post uploads in the background. */
export default function UploadBanner() {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const job = useUploadStore(s => s.jobs[s.jobs.length - 1]);
    const count = useUploadStore(s => s.jobs.length);
    const retry = useUploadStore(s => s.retry);
    const dismiss = useUploadStore(s => s.dismiss);
    if (!job) return null;
    const failed = job.status === 'failed';

    return (
        <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + 6 }]}>
            <View style={[styles.card, { backgroundColor: colors.surface, borderColor: failed ? colors.error : colors.border }]} accessibilityLiveRegion="polite">
                {job.thumbUri ? <Image source={{ uri: job.thumbUri }} style={styles.thumb} /> : <View style={[styles.thumb, { backgroundColor: colors.surfaceLight }]} />}
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
                        {failed ? "Couldn't post" : job.label}{count > 1 ? ` (+${count - 1} more)` : ''}
                    </Text>
                    <Text style={[styles.sub, { color: failed ? colors.error : colors.textSecondary }]} numberOfLines={1}>
                        {failed ? job.error : `${job.stage}${job.progress > 0 ? ` · ${Math.round(job.progress * 100)}%` : ''}`}
                    </Text>
                    {!failed ? (
                        <View style={[styles.track, { backgroundColor: colors.surfaceLight }]}>
                            <View style={[styles.fill, { width: `${Math.max(4, Math.round(job.progress * 100))}%`, backgroundColor: colors.primary }]} />
                        </View>
                    ) : null}
                </View>
                {failed ? (
                    <>
                        <TouchableOpacity onPress={() => retry(job.id)} style={styles.btn} accessibilityRole="button">
                            <Text style={[styles.btnText, { color: colors.primary }]}>Retry</Text>
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => dismiss(job.id)} accessibilityRole="button" accessibilityLabel="Discard post" hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                            <Ionicons name="close" size={18} color={colors.textSecondary} />
                        </TouchableOpacity>
                    </>
                ) : null}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: 12, zIndex: 1000, elevation: 20 },
    card: {
        width: '100%', maxWidth: 520, flexDirection: 'row', alignItems: 'center', gap: 10,
        padding: 8, borderRadius: 14, borderWidth: 1,
        shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 8,
    },
    thumb: { width: 40, height: 40, borderRadius: 8 },
    title: { fontSize: 13, fontWeight: '800' },
    sub: { fontSize: 12, marginTop: 1 },
    track: { height: 4, borderRadius: 2, marginTop: 5, overflow: 'hidden' },
    fill: { height: 4, borderRadius: 2 },
    btn: { paddingHorizontal: 8, minHeight: 36, justifyContent: 'center' },
    btnText: { fontSize: 13, fontWeight: '800' },
});
