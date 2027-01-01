import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, RefreshControl, ScrollView, Alert, Modal } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from '../components/CachedImage';
import { useTheme } from '../context/ThemeContext';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { eventAPI, API_URL } from '../services/api';
import { auth } from '../config/firebase';
import { toast } from '../store/toastStore';
import { SPACING, FONT_SIZES, BORDER_RADIUS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { eventWhen, dateBadge } from '../constants/events';

const KIND_LABEL: Record<string, string> = {
    free: 'Free', regular: 'Regular', vip: 'VIP', vvip: 'VVIP', early_bird: 'Early bird', group: 'Group', special: 'Special',
};
const timeOf = (iso: string) => {
    try { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { return ''; }
};
const dayOf = (iso: string) => {
    try { return new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; }
};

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
    const [downloading, setDownloading] = useState(false);

    /** Saves the ticket as a PDF (made by the server) and opens the share sheet, so it can go to Files, Drive, WhatsApp … */
    const downloadPdf = async (t: any) => {
        if (downloading) return;
        setDownloading(true);
        try {
            const user = auth.currentUser;
            if (!user) throw new Error('signin');
            const token = await user.getIdToken();
            const safeCode = String(t.code || 'ticket').replace(/[^A-Za-z0-9]/g, '');
            const target = `${FileSystem.cacheDirectory}pointer-ticket-${safeCode}.pdf`;
            const res = await FileSystem.downloadAsync(`${API_URL}/events/tickets/${encodeURIComponent(t.id)}/pdf`, target, {
                headers: { Authorization: `Bearer ${token}` },
            });
            if (res.status !== 200) {
                FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
                throw new Error(res.status === 400 ? 'inactive' : 'failed');
            }
            if (await Sharing.isAvailableAsync()) {
                await Sharing.shareAsync(res.uri, { mimeType: 'application/pdf', dialogTitle: 'Save your ticket', UTI: 'com.adobe.pdf' });
            } else {
                toast.error('Sharing is not available on this device');
            }
        } catch (e: any) {
            toast.error(e?.message === 'inactive' ? 'This ticket is no longer active'
                : e?.message === 'signin' ? 'Please sign in again'
                : 'Could not download the ticket. Check your connection and try again.');
        } finally {
            setDownloading(false);
        }
    };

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
                            <View style={styles.ticket}>
                                {open.event.bannerUrl ? (
                                    <Image source={{ uri: open.event.bannerUrl }} style={styles.banner} resizeMode="cover" accessibilityLabel="Event banner" />
                                ) : (
                                    <View style={[styles.banner, styles.bannerFallback]}>
                                        <Ionicons name="ticket" size={34} color="#FFFFFF" />
                                        <Text style={styles.bannerBrand}>Pointer Events</Text>
                                    </View>
                                )}
                                <View style={styles.ticketBody}>
                                    <Text style={styles.ticketTitle}>{open.event.title}</Text>
                                    {open.event.organiser?.name ? <Text style={styles.by}>By {open.event.organiser.name}</Text> : null}
                                    <View style={styles.grid}>
                                        <View style={styles.cell}>
                                            <Text style={styles.label}>Date</Text>
                                            <Text style={styles.value}>{dayOf(open.event.startAt)}</Text>
                                        </View>
                                        <View style={styles.cell}>
                                            <Text style={styles.label}>Time</Text>
                                            <Text style={styles.value}>{timeOf(open.event.startAt)}{open.event.endAt ? ` – ${timeOf(open.event.endAt)}` : ''}</Text>
                                        </View>
                                        <View style={styles.cell}>
                                            <Text style={styles.label}>{open.event.mode === 'virtual' ? 'Where' : 'Venue'}</Text>
                                            <Text style={styles.value} numberOfLines={3}>
                                                {open.event.mode === 'virtual' ? 'Online' : [open.event.venueName, open.event.city || open.event.state].filter(Boolean).join(', ') || '—'}
                                            </Text>
                                        </View>
                                        <View style={styles.cell}>
                                            <Text style={styles.label}>Ticket</Text>
                                            <Text style={styles.value}>{open.ticketName}{open.ticketKind && KIND_LABEL[open.ticketKind] && KIND_LABEL[open.ticketKind] !== open.ticketName ? ` · ${KIND_LABEL[open.ticketKind]}` : ''}</Text>
                                        </View>
                                    </View>
                                    <View style={styles.holderRow}>
                                        {open.holderAvatar ? (
                                            <Image source={{ uri: open.holderAvatar }} style={styles.avatar} />
                                        ) : (
                                            <View style={[styles.avatar, styles.avatarFallback]}>
                                                <Text style={styles.avatarLetter}>{String(open.holderName || '?').trim().charAt(0).toUpperCase()}</Text>
                                            </View>
                                        )}
                                        <View style={{ flex: 1, minWidth: 0 }}>
                                            <Text style={styles.label}>Attendee</Text>
                                            <Text style={styles.holder} numberOfLines={1}>{open.holderName}</Text>
                                        </View>
                                        {open.checkedInAt ? (
                                            <View style={styles.checkedPill}><Ionicons name="checkmark-circle" size={14} color="#1B7F3B" /><Text style={styles.checkedText}>Checked in</Text></View>
                                        ) : null}
                                    </View>
                                </View>
                                <View style={styles.tear}>
                                    <View style={[styles.notch, styles.notchLeft]} />
                                    <View style={styles.dash} />
                                    <View style={[styles.notch, styles.notchRight]} />
                                </View>
                                <View style={styles.stub}>
                                    <Image source={{ uri: open.qr }} style={styles.qr} resizeMode="contain" accessibilityLabel="Ticket QR code" />
                                    <Text style={styles.code} selectable>{open.code}</Text>
                                    <Text style={styles.qrHint}>Show this at the entrance. If the code won't scan, staff can type the 8 letters above.</Text>
                                </View>
                            </View>
                            {open.event.status === 'cancelled' ? <Text style={[styles.meta, { color: colors.error, fontWeight: '800' }]}>This event was cancelled by the organiser</Text> : null}
                            {open.event.virtualUrl ? <Text style={styles.meta} selectable>Join online: {open.event.virtualUrl}</Text> : null}
                            {open.event.status !== 'cancelled' && !offline ? (
                                <TouchableOpacity style={styles.downloadBtn} onPress={() => downloadPdf(open)} disabled={downloading} accessibilityRole="button" accessibilityLabel="Download ticket as PDF">
                                    {downloading ? <ActivityIndicator color={colors.textInverse} /> : <Ionicons name="download-outline" size={18} color={colors.textInverse} />}
                                    <Text style={styles.downloadText}>{downloading ? 'Preparing PDF…' : 'Download PDF'}</Text>
                                </TouchableOpacity>
                            ) : null}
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
    ticket: { width: '100%', maxWidth: 380, borderRadius: 22, backgroundColor: '#FFFFFF', overflow: 'hidden', borderWidth: 1, borderColor: colors.border, elevation: 3, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
    banner: { width: '100%', aspectRatio: 16 / 7, backgroundColor: '#EEE' },
    bannerFallback: { backgroundColor: '#B28A45', alignItems: 'center', justifyContent: 'center', gap: 4 },
    bannerBrand: { color: '#FFFFFF', fontWeight: '900', fontSize: 16, letterSpacing: 0.5 },
    ticketBody: { padding: SPACING.md, gap: 6 },
    ticketTitle: { fontSize: 20, fontWeight: '900', color: '#111' },
    by: { fontSize: 13, color: '#666' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 6, rowGap: 10 },
    cell: { width: '50%', paddingRight: 8 },
    label: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: '#B28A45' },
    value: { fontSize: 14, fontWeight: '700', color: '#222', marginTop: 2 },
    holderRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEE' },
    avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#EEE' },
    avatarFallback: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#F3EBDD' },
    avatarLetter: { fontSize: 18, fontWeight: '900', color: '#B28A45' },
    holder: { fontSize: 16, fontWeight: '800', color: '#111' },
    checkedPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, backgroundColor: '#E5F5EA' },
    checkedText: { fontSize: 11, fontWeight: '800', color: '#1B7F3B' },
    tear: { flexDirection: 'row', alignItems: 'center', height: 24 },
    notch: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
    notchLeft: { marginLeft: -12 },
    notchRight: { marginRight: -12 },
    dash: { flex: 1, height: 0, borderTopWidth: 2, borderStyle: 'dashed', borderColor: '#D6D6D6', marginHorizontal: 6 },
    stub: { alignItems: 'center', gap: 6, paddingHorizontal: SPACING.md, paddingBottom: SPACING.lg, paddingTop: 4 },
    qr: { width: 230, height: 230 },
    code: { fontSize: 24, fontWeight: '900', letterSpacing: 4, color: '#111' },
    qrHint: { fontSize: 12, color: '#555', textAlign: 'center' },
    downloadBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, paddingHorizontal: 22, borderRadius: 23, backgroundColor: colors.primary, marginTop: SPACING.xs },
    downloadText: { color: colors.textInverse, fontWeight: '800', fontSize: 15 },
    linkBtn: { minHeight: 40, justifyContent: 'center' },
    link: { fontSize: 15, fontWeight: '800', color: colors.primary },
});
