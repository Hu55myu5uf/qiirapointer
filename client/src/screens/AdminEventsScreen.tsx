import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, TextInput, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { Image } from '../components/CachedImage';
import { useTheme } from '../context/ThemeContext';
import { eventAPI } from '../services/api';
import { toast } from '../store/toastStore';
import { SPACING, FONT_SIZES, CONTENT_MAX_WIDTH } from '../constants/theme';
import { eventWhen, modeLabel } from '../constants/events';

/** Admin: new and edited events waiting for review. */
export default function AdminEventsScreen({ navigation }: any) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [events, setEvents] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [rejecting, setRejecting] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState<string | null>(null);

    const load = useCallback(async () => {
        try { setEvents((await eventAPI.pending()).data?.events || []); }
        catch (e: any) { toast.error(e?.response?.data?.error || 'Could not load'); }
        finally { setLoading(false); setRefreshing(false); }
    }, []);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    const decide = async (id: string, decision: 'approve' | 'reject') => {
        setBusy(id);
        try {
            await eventAPI.review(id, decision, decision === 'reject' ? reason.trim() : undefined);
            toast.success(decision === 'approve' ? 'Approved' : 'Rejected');
            setRejecting(null); setReason('');
            setEvents(list => list.filter(e => e.id !== id));
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not save');
        } finally { setBusy(null); }
    };

    if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;

    return (
        <ScrollView
            style={styles.container}
            contentContainerStyle={styles.content}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} colors={[colors.primary]} tintColor={colors.primary} />}
        >
            {!events.length ? (
                <View style={styles.empty}>
                    <Ionicons name="checkmark-done-outline" size={44} color={colors.textTertiary} />
                    <Text style={styles.muted}>No events waiting for review.</Text>
                </View>
            ) : null}
            {events.map(e => (
                <View key={e.id} style={styles.card}>
                    {e.bannerUrl ? <Image source={{ uri: e.bannerUrl }} style={styles.banner} resizeMode="cover" /> : null}
                    <View style={{ padding: SPACING.md, gap: 4 }}>
                        <Text style={styles.title}>{e.title}</Text>
                        <Text style={styles.muted}>{e.category} · {modeLabel(e.mode)}</Text>
                        <Text style={styles.muted}>{eventWhen(e.startAt, e.endAt)}</Text>
                        {e.mode !== 'virtual' ? <Text style={styles.muted}>{[e.venueName, e.address, e.state].filter(Boolean).join(', ')}</Text> : null}
                        <Text style={styles.muted}>By {e.organiser?.name}{e.organiser?.isVerified ? ' (ID verified)' : ''}</Text>
                        <Text style={styles.desc} numberOfLines={6}>{e.description}</Text>
                        <TouchableOpacity onPress={() => navigation.navigate('EventDetail', { eventId: e.id })}>
                            <Text style={styles.link}>Open full page</Text>
                        </TouchableOpacity>
                        {rejecting === e.id ? (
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
                        )}
                    </View>
                </View>
            ))}
        </ScrollView>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: SPACING.md, gap: SPACING.md, paddingBottom: 60, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
    empty: { alignItems: 'center', paddingTop: 60, gap: 8 },
    card: { borderRadius: 16, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    banner: { width: '100%', aspectRatio: 16 / 9, backgroundColor: colors.surfaceLight },
    title: { fontSize: FONT_SIZES.lg, fontWeight: '900', color: colors.textPrimary },
    muted: { fontSize: 13, color: colors.textSecondary },
    desc: { fontSize: 14, color: colors.textPrimary, marginTop: 4, lineHeight: 20 },
    link: { fontSize: 14, fontWeight: '800', color: colors.primary, marginTop: 4 },
    row: { flexDirection: 'row', gap: 8 },
    btn: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    btnText: { color: '#fff', fontWeight: '900' },
    ghost: { borderWidth: 1, borderColor: colors.border },
    ghostText: { fontWeight: '800', color: colors.textPrimary },
    input: { minHeight: 70, borderRadius: 10, borderWidth: 1, borderColor: colors.border, padding: 10, color: colors.textPrimary, textAlignVertical: 'top' },
});
