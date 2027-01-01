import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, TextInput, RefreshControl } from 'react-native';
import { KeyboardScroll } from '../components/Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { Image } from '../components/CachedImage';
import { useTheme } from '../context/ThemeContext';
import { eventAPI } from '../services/api';
import { toast } from '../store/toastStore';
import { SPACING, FONT_SIZES, CONTENT_MAX_WIDTH } from '../constants/theme';
import { eventWhen, modeLabel } from '../constants/events';

type Tab = 'review' | 'live' | 'past' | 'cancelled' | 'rejected';
const TABS: { key: Tab; label: string; icon: string; empty: string }[] = [
    { key: 'review', label: 'To review', icon: 'hourglass-outline', empty: 'No events waiting for review.' },
    { key: 'live', label: 'Live', icon: 'radio-outline', empty: 'No upcoming or running events.' },
    { key: 'past', label: 'Past', icon: 'time-outline', empty: 'No past events yet.' },
    { key: 'cancelled', label: 'Cancelled', icon: 'close-circle-outline', empty: 'No cancelled events.' },
    { key: 'rejected', label: 'Rejected', icon: 'ban-outline', empty: 'No rejected events.' },
];
const isTab = (v: any): v is Tab => TABS.some(t => t.key === v);

/**
 * Admin: every event on Pointer, by state. To review: approve or reject (with a reason the
 * organiser sees). Live: feature or unfeature. Every event opens its page, and "Manage"
 * opens the organiser tools (registrations, door staff, announcements, cancel, delete),
 * which admins can use on any event.
 */
export default function AdminEventsScreen({ navigation, route }: any) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [tab, setTab] = useState<Tab>(isTab(route?.params?.tab) ? route.params.tab : 'review');
    const [events, setEvents] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [rejecting, setRejecting] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState<string | null>(null);

    // Opened from a notification: jump to the tab it names
    useEffect(() => {
        if (isTab(route?.params?.tab)) setTab(route.params.tab);
    }, [route?.params?.tab]);

    const load = useCallback(async (which: Tab) => {
        try { setEvents((await eventAPI.adminList(which)).data?.events || []); }
        catch (e: any) { toast.error(e?.response?.data?.error || 'Could not load'); }
        finally { setLoading(false); setRefreshing(false); }
    }, []);
    useFocusEffect(useCallback(() => { setLoading(true); load(tab); }, [load, tab]));

    const decide = async (id: string, decision: 'approve' | 'reject') => {
        setBusy(id);
        try {
            await eventAPI.review(id, decision, decision === 'reject' ? reason.trim() : undefined);
            toast.success(decision === 'approve' ? 'Approved: it is live now' : 'Rejected: the organiser was told');
            setRejecting(null); setReason('');
            setEvents(list => list.filter(e => e.id !== id));
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not save');
        } finally { setBusy(null); }
    };

    const toggleFeatured = async (e: any) => {
        setBusy(e.id);
        try {
            await eventAPI.feature(e.id, !e.featured);
            setEvents(list => list.map(x => x.id === e.id ? { ...x, featured: !e.featured } : x));
            toast.success(e.featured ? 'No longer featured' : 'Featured at the top of Events');
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not save');
        } finally { setBusy(null); }
    };

    const current = TABS.find(t => t.key === tab)!;

    const card = (e: any) => (
        <View key={e.id} style={styles.card}>
            <TouchableOpacity activeOpacity={0.85} onPress={() => navigation.navigate('EventDetail', { eventId: e.id })} accessibilityRole="button" accessibilityLabel={`Open ${e.title}`}>
                {e.bannerUrl ? <Image source={{ uri: e.bannerUrl }} style={styles.banner} resizeMode="cover" /> : null}
                {e.featured ? (
                    <View style={styles.featuredTag}><Ionicons name="star" size={12} color="#fff" /><Text style={styles.featuredText}>Featured</Text></View>
                ) : null}
            </TouchableOpacity>
            <View style={{ padding: SPACING.md, gap: 4 }}>
                <Text style={styles.title}>{e.title}</Text>
                <Text style={styles.muted}>{e.category} · {modeLabel(e.mode)}</Text>
                <Text style={styles.muted}>{eventWhen(e.startAt, e.endAt)}</Text>
                {e.mode !== 'virtual' ? <Text style={styles.muted}>{[e.venueName, e.address, e.state].filter(Boolean).join(', ')}</Text> : null}
                <Text style={styles.muted}>By {e.organiser?.name}{e.organiser?.isVerified ? ' (ID verified)' : ''}</Text>
                {tab !== 'review' ? (
                    <Text style={styles.muted}>{e.registeredCount || 0} registered{e.checkedInCount ? ` · ${e.checkedInCount} checked in` : ''}</Text>
                ) : null}
                {tab === 'rejected' && e.rejectionReason ? <Text style={[styles.muted, { color: colors.error }]}>Reason: {e.rejectionReason}</Text> : null}
                {tab === 'cancelled' && e.cancelReason ? <Text style={[styles.muted, { color: colors.error }]}>Reason: {e.cancelReason}</Text> : null}
                {tab === 'review' ? <Text style={styles.desc} numberOfLines={6}>{e.description}</Text> : null}

                {tab === 'review' ? (
                    rejecting === e.id ? (
                        <View style={{ gap: 8, marginTop: 8 }}>
                            <TextInput style={styles.input} placeholder="Reason the organiser will see" placeholderTextColor={colors.textTertiary} value={reason} onChangeText={setReason} multiline maxLength={300} />
                            <View style={styles.row}>
                                <TouchableOpacity style={[styles.btn, styles.ghost]} onPress={() => { setRejecting(null); setReason(''); }}><Text style={styles.ghostText}>Back</Text></TouchableOpacity>
                                <TouchableOpacity style={[styles.btn, { backgroundColor: colors.error }, !reason.trim() && { opacity: 0.5 }]} disabled={!reason.trim() || busy === e.id} onPress={() => decide(e.id, 'reject')}>
                                    <Text style={styles.btnText}>Reject</Text>
                                </TouchableOpacity>
                            </View>
                        </View>
                    ) : (
                        <View style={[styles.row, { marginTop: 8 }]}>
                            <TouchableOpacity style={[styles.btn, styles.ghost]} onPress={() => setRejecting(e.id)}><Text style={[styles.ghostText, { color: colors.error }]}>Reject</Text></TouchableOpacity>
                            <TouchableOpacity style={[styles.btn, { backgroundColor: colors.success }]} disabled={busy === e.id} onPress={() => decide(e.id, 'approve')}>
                                {busy === e.id ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Approve</Text>}
                            </TouchableOpacity>
                        </View>
                    )
                ) : (
                    <View style={[styles.row, { marginTop: 8 }]}>
                        {tab === 'live' ? (
                            <TouchableOpacity style={[styles.btn, e.featured ? styles.ghost : { backgroundColor: colors.warning }]} disabled={busy === e.id} onPress={() => toggleFeatured(e)} accessibilityRole="button">
                                {busy === e.id ? <ActivityIndicator color={colors.primary} /> : (
                                    <View style={styles.btnInner}>
                                        <Ionicons name={e.featured ? 'star-outline' : 'star'} size={16} color={e.featured ? colors.textPrimary : '#fff'} />
                                        <Text style={e.featured ? styles.ghostText : styles.btnText}>{e.featured ? 'Unfeature' : 'Feature'}</Text>
                                    </View>
                                )}
                            </TouchableOpacity>
                        ) : null}
                        <TouchableOpacity style={[styles.btn, { backgroundColor: colors.primary }]} onPress={() => navigation.navigate('EventManage', { eventId: e.id })} accessibilityRole="button">
                            <View style={styles.btnInner}>
                                <Ionicons name="settings-outline" size={16} color={colors.textInverse} />
                                <Text style={[styles.btnText, { color: colors.textInverse }]}>Manage</Text>
                            </View>
                        </TouchableOpacity>
                    </View>
                )}
            </View>
        </View>
    );

    return (
        <View style={styles.container}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabsBar} contentContainerStyle={styles.tabs}>
                {TABS.map(t => (
                    <TouchableOpacity key={t.key} style={[styles.tab, tab === t.key && styles.tabOn]} onPress={() => { setRejecting(null); setTab(t.key); }}
                        accessibilityRole="tab" accessibilityState={{ selected: tab === t.key }}>
                        <Ionicons name={t.icon as any} size={15} color={tab === t.key ? colors.textInverse : colors.textSecondary} />
                        <Text style={[styles.tabText, tab === t.key && styles.tabTextOn]}>{t.label}</Text>
                    </TouchableOpacity>
                ))}
            </ScrollView>
            {loading ? (
                <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
            ) : (
                <KeyboardScroll
                    style={{ flex: 1 }}
                    contentContainerStyle={styles.content}
                    keyboardShouldPersistTaps="handled"
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(tab); }} colors={[colors.primary]} tintColor={colors.primary} />}
                >
                    {!events.length ? (
                        <View style={styles.empty}>
                            <Ionicons name={tab === 'review' ? 'checkmark-done-outline' : 'calendar-outline'} size={44} color={colors.textTertiary} />
                            <Text style={styles.muted}>{current.empty}</Text>
                        </View>
                    ) : null}
                    {events.map(card)}
                </KeyboardScroll>
            )}
        </View>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    tabsBar: { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
    tabs: { paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm, gap: 8 },
    tab: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 36, borderRadius: 18, backgroundColor: colors.surfaceLight, borderWidth: 1, borderColor: colors.border },
    tabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    tabText: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
    tabTextOn: { color: colors.textInverse },
    content: { padding: SPACING.md, gap: SPACING.md, paddingBottom: 60, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
    empty: { alignItems: 'center', paddingTop: 60, gap: 8 },
    card: { borderRadius: 16, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    banner: { width: '100%', aspectRatio: 16 / 9, backgroundColor: colors.surfaceLight },
    featuredTag: { position: 'absolute', top: 10, left: 10, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.6)' },
    featuredText: { color: '#fff', fontSize: 12, fontWeight: '800' },
    title: { fontSize: FONT_SIZES.lg, fontWeight: '900', color: colors.textPrimary },
    muted: { fontSize: 13, color: colors.textSecondary },
    desc: { fontSize: 14, color: colors.textPrimary, marginTop: 4, lineHeight: 20 },
    row: { flexDirection: 'row', gap: 8 },
    btn: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    btnInner: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    btnText: { color: '#fff', fontWeight: '900' },
    ghost: { borderWidth: 1, borderColor: colors.border },
    ghostText: { fontWeight: '800', color: colors.textPrimary },
    input: { minHeight: 70, borderRadius: 10, borderWidth: 1, borderColor: colors.border, padding: 10, color: colors.textPrimary, textAlignVertical: 'top' },
});
