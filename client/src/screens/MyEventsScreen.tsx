import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, RefreshControl, ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { Image } from '../components/CachedImage';
import { useTheme } from '../context/ThemeContext';
import { eventAPI } from '../services/api';
import { SPACING, FONT_SIZES, BORDER_RADIUS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { eventWhen } from '../constants/events';

const STATUS: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }> = {
    pending: { label: 'In review', tone: 'warn' },
    approved: { label: 'Live', tone: 'good' },
    rejected: { label: 'Not approved', tone: 'bad' },
    cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** My Events: events I organise (with status and numbers) and events I scan tickets for. */
export default function MyEventsScreen({ navigation }: any) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [events, setEvents] = useState<any[]>([]);
    const [staffing, setStaffing] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await eventAPI.mine();
            setEvents(res.data?.events || []);
            setStaffing(res.data?.staffing || []);
        } catch {} finally { setLoading(false); setRefreshing(false); }
    }, []);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    const tone = (t: string) => t === 'good' ? colors.success : t === 'warn' ? colors.warning : t === 'bad' ? colors.error : colors.textSecondary;

    const card = (e: any, staff = false) => {
        const st = e.isOver && e.status === 'approved' ? { label: 'Ended', tone: 'neutral' as const } : STATUS[e.status] || STATUS.pending;
        return (
            <TouchableOpacity key={e.id} style={styles.row} onPress={() => navigation.navigate('EventManage', { eventId: e.id })} accessibilityRole="button">
                {e.bannerUrl ? <Image source={{ uri: e.bannerUrl }} style={styles.thumb} resizeMode="cover" /> : <View style={styles.thumb} />}
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.title} numberOfLines={2}>{e.title}</Text>
                    <Text style={styles.meta} numberOfLines={1}>{eventWhen(e.startAt)}</Text>
                    {staff ? (
                        <Text style={styles.meta}>Door staff · tap to scan tickets</Text>
                    ) : (
                        <Text style={styles.meta}>
                            <Text style={{ color: tone(st.tone), fontWeight: '800' }}>{st.label}</Text>
                            {` · ${e.registeredCount || 0} registered${e.checkedInCount ? ` · ${e.checkedInCount} in` : ''}`}
                        </Text>
                    )}
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
            </TouchableOpacity>
        );
    };

    if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;

    return (
        <View style={styles.container}>
            <ScrollView
                contentContainerStyle={{ padding: SPACING.md, gap: SPACING.sm, paddingBottom: 110 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} colors={[colors.primary]} tintColor={colors.primary} />}
            >
                {!events.length && !staffing.length ? (
                    <View style={styles.empty}>
                        <Ionicons name="calendar-outline" size={48} color={colors.textTertiary} />
                        <Text style={styles.emptyTitle}>No events yet</Text>
                        <Text style={styles.meta}>Create an event: the Pointer team checks it, then people can register.</Text>
                    </View>
                ) : null}
                {events.length ? <Text style={styles.section}>Organised by you</Text> : null}
                {events.map(e => card(e))}
                {staffing.length ? <Text style={styles.section}>Door staff</Text> : null}
                {staffing.map(e => card(e, true))}
            </ScrollView>
            <TouchableOpacity style={styles.fab} onPress={() => navigation.navigate('EventForm')} accessibilityRole="button" accessibilityLabel="Create an event">
                <Ionicons name="add" size={22} color={colors.textInverse} />
                <Text style={styles.fabText}>Create event</Text>
            </TouchableOpacity>
        </View>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
    section: { fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary, marginTop: SPACING.sm },
    row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, padding: SPACING.sm, borderRadius: BORDER_RADIUS.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, maxWidth: CONTENT_MAX_WIDTH, width: '100%', alignSelf: 'center' },
    thumb: { width: 88, height: 50, borderRadius: 8, backgroundColor: colors.surfaceLight },
    title: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary },
    meta: { fontSize: 13, color: colors.textSecondary, marginTop: 1 },
    empty: { alignItems: 'center', paddingTop: 60, gap: SPACING.sm, paddingHorizontal: SPACING.lg },
    emptyTitle: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary },
    fab: { position: 'absolute', right: SPACING.md, bottom: SPACING.lg, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.primary, paddingHorizontal: 18, minHeight: 48, borderRadius: 24, elevation: 4 },
    fabText: { color: colors.textInverse, fontWeight: '800', fontSize: FONT_SIZES.sm },
});
