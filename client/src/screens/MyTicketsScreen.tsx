import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, RefreshControl, ScrollView, Alert, Modal } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from '../components/CachedImage';
import { useTheme } from '../context/ThemeContext';
import { eventAPI } from '../services/api';
import { toast } from '../store/toastStore';
import { SPACING, FONT_SIZES, BORDER_RADIUS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { eventWhen, dateBadge } from '../constants/events';

// Tickets are kept on the phone too, so they open at the door even without signal
const CACHE_KEY = 'pointer.myTickets.v1';

/** My Tickets: every event I registered for, each with its QR code. */
export default function MyTicketsScreen({ navigation, route }: any) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [tickets, setTickets] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [offline, setOffline] = useState(false);
    const [open, setOpen] = useState<any>(null);

    const load = useCallback(async () => {
        try {
            const res = await eventAPI.myTickets();
            const list = res.data?.tickets || [];
            setTickets(list);
            setOffline(false);
            AsyncStorage.setItem(CACHE_KEY, JSON.stringify(list)).catch(() => {});
            const focus = route?.params?.focusTicketId;
            if (focus) { const t = list.find((x: any) => x.id === focus); if (t) setOpen(t); navigation.setParams({ focusTicketId: undefined }); }
        } catch {
            const cached = await AsyncStorage.getItem(CACHE_KEY).catch(() => null);
            if (cached) { setTickets(JSON.parse(cached)); setOffline(true); }
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [route?.params?.focusTicketId]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    const now = Date.now();
    const upcoming = tickets.filter(t => new Date(t.event.endAt).getTime() > now && t.event.status !== 'cancelled');
    const past = tickets.filter(t => !upcoming.includes(t));

    const cancel = (t: any) => {
        Alert.alert('Cancel registration?', 'Your place will be given up and this ticket will stop working.', [
            { text: 'Keep it', style: 'cancel' },
            {
                text: 'Cancel registration', style: 'destructive', onPress: async () => {
                    try {
                        await eventAPI.cancelTicket(t.id);
                        setOpen(null);
                        toast.success('Registration cancelled');
                        load();
                    } catch (e: any) {
                        toast.error(e?.response?.data?.error || 'Could not cancel');
                    }
                },
            },
        ]);
    };

    const row = (t: any) => {
        const b = dateBadge(t.event.startAt);
        return (
            <TouchableOpacity key={t.id} style={styles.row} onPress={() => setOpen(t)} accessibilityRole="button" accessibilityLabel={`Ticket for ${t.event.title}`}>
                <View style={styles.dateBox}>
                    <Text style={styles.dateMonth}>{b.month}</Text>
                    <Text style={styles.dateDay}>{b.day}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.title} numberOfLines={2}>{t.event.title}</Text>
                    <Text style={styles.meta} numberOfLines={1}>{t.ticketName} · {eventWhen(t.event.startAt)}</Text>
                    {t.event.status === 'cancelled' ? <Text style={[styles.meta, { color: colors.error }]}>Cancelled by the organiser</Text> : null}
                    {t.checkedInAt ? <Text style={[styles.meta, { color: colors.success }]}>Checked in</Text> : null}
                </View>
                <Ionicons name="qr-code-outline" size={22} color={colors.primary} />
            </TouchableOpacity>
        );
    };

    if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;

    return (
        <View style={styles.container}>
            <ScrollView
                contentContainerStyle={{ padding: SPACING.md, gap: SPACING.sm, paddingBottom: 60 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} colors={[colors.primary]} tintColor={colors.primary} />}
            >
                {offline ? <Text style={styles.offline}>You're offline: showing your saved tickets.</Text> : null}
                {tickets.length === 0 ? (
                    <View style={styles.empty}>
                        <Ionicons name="ticket-outline" size={48} color={colors.textTertiary} />
                        <Text style={styles.emptyTitle}>No tickets yet</Text>
                        <Text style={styles.meta}>Register for an event and your ticket appears here.</Text>
                        <TouchableOpacity style={styles.browse} onPress={() => navigation.navigate('Events')}>
                            <Text style={styles.browseText}>Find events</Text>
                        </TouchableOpacity>
                    </View>
                ) : null}
                {upcoming.length ? <Text style={styles.section}>Upcoming</Text> : null}
                {upcoming.map(row)}
                {past.length ? <Text style={styles.section}>Past & cancelled</Text> : null}
                {past.map(row)}
            </ScrollView>

            <Modal visible={Boolean(open)} animationType="slide" onRequestClose={() => setOpen(null)}>
                {open ? (
                    <View style={[styles.ticketScreen, { paddingTop: insets.top + SPACING.sm, paddingBottom: insets.bottom + SPACING.md }]}>
                        <View style={styles.ticketTop}>
                            <TouchableOpacity onPress={() => setOpen(null)} accessibilityLabel="Close"><Ionicons name="close" size={26} color={colors.textPrimary} /></TouchableOpacity>
                            <Text style={styles.ticketHeading}>Ticket</Text>
                            <View style={{ width: 26 }} />
                        </View>
                        <ScrollView contentContainerStyle={{ alignItems: 'center', gap: SPACING.sm, padding: SPACING.md }}>
                            <Text style={styles.ticketTitle}>{open.event.title}</Text>
                            <Text style={styles.meta}>{eventWhen(open.event.startAt, open.event.endAt)}</Text>
                            {open.event.mode !== 'virtual' ? <Text style={styles.meta}>{[open.event.venueName, open.event.city || open.event.state].filter(Boolean).join(', ')}</Text> : null}
                            <View style={styles.qrCard}>
                                <Image source={{ uri: open.qr }} style={styles.qr} resizeMode="contain" accessibilityLabel="Ticket QR code" />
                                <Text style={styles.code} selectable>{open.code}</Text>
                                <Text style={styles.qrHint}>Show this at the entrance. If the code won't scan, staff can type the 8 letters above.</Text>
                            </View>
                            <Text style={styles.holder}>{open.holderName}</Text>
                            <Text style={styles.meta}>{open.ticketName}</Text>
                            {open.checkedInAt ? <Text style={[styles.meta, { color: colors.success, fontWeight: '800' }]}>Checked in</Text> : null}
                            {open.event.virtualUrl ? <Text style={styles.meta} selectable>Join online: {open.event.virtualUrl}</Text> : null}
                            <TouchableOpacity style={styles.linkBtn} onPress={() => { setOpen(null); navigation.navigate('EventDetail', { eventId: open.event.id }); }}>
                                <Text style={styles.link}>Event details</Text>
                            </TouchableOpacity>
                            {!open.checkedInAt && new Date(open.event.endAt).getTime() > Date.now() && open.event.status !== 'cancelled' ? (
                                <TouchableOpacity style={styles.linkBtn} onPress={() => cancel(open)}>
                                    <Text style={[styles.link, { color: colors.error }]}>Cancel registration</Text>
                                </TouchableOpacity>
                            ) : null}
                        </ScrollView>
                    </View>
                ) : null}
            </Modal>
        </View>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
    offline: { fontSize: 13, color: colors.textSecondary, textAlign: 'center' },
    section: { fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary, marginTop: SPACING.sm },
    row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, padding: SPACING.md, borderRadius: BORDER_RADIUS.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, maxWidth: CONTENT_MAX_WIDTH, width: '100%', alignSelf: 'center' },
    dateBox: { width: 50, alignItems: 'center', paddingVertical: 6, borderRadius: 10, backgroundColor: colors.surfaceLight },
    dateMonth: { fontSize: 11, fontWeight: '800', color: colors.primary },
    dateDay: { fontSize: 20, fontWeight: '900', color: colors.textPrimary },
    title: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary },
    meta: { fontSize: 13, color: colors.textSecondary, textAlign: 'center' },
    empty: { alignItems: 'center', paddingTop: 60, gap: SPACING.sm },
    emptyTitle: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary },
    browse: { marginTop: SPACING.sm, paddingHorizontal: 18, minHeight: 42, borderRadius: 21, justifyContent: 'center', backgroundColor: colors.primary },
    browseText: { color: colors.textInverse, fontWeight: '800' },
    ticketScreen: { flex: 1, backgroundColor: colors.background },
    ticketTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SPACING.md },
    ticketHeading: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary },
    ticketTitle: { fontSize: 22, fontWeight: '900', color: colors.textPrimary, textAlign: 'center' },
    qrCard: { alignItems: 'center', gap: 8, padding: SPACING.lg, borderRadius: 20, backgroundColor: '#FFFFFF', marginVertical: SPACING.sm, width: '100%', maxWidth: 360 },
    qr: { width: 260, height: 260 },
    code: { fontSize: 26, fontWeight: '900', letterSpacing: 4, color: '#111' },
    qrHint: { fontSize: 12, color: '#555', textAlign: 'center' },
    holder: { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
    linkBtn: { minHeight: 40, justifyContent: 'center' },
    link: { fontSize: 15, fontWeight: '800', color: colors.primary },
});
