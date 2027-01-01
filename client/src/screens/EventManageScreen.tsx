import React, { useCallback, useMemo, useState } from 'react';
import {
    View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Modal, TextInput,
    Alert, FlatList,
} from 'react-native';
import { KeyboardAvoidingView, KeyboardScroll } from '../components/Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useTheme } from '../context/ThemeContext';
import { eventAPI } from '../services/api';
import { useAuthStore } from '../store/authStore';
import { toast } from '../store/toastStore';
import { SPACING, FONT_SIZES, CONTENT_MAX_WIDTH } from '../constants/theme';
import { eventWhen } from '../constants/events';

/** Organiser dashboard for one event: numbers, attendees, export, announcements, door staff. */
export default function EventManageScreen({ navigation, route }: any) {
    const eventId: string = route?.params?.eventId;
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const isAdmin = useAuthStore(s => s.userRole === 'admin');

    const [event, setEvent] = useState<any>(null);
    const [regs, setRegs] = useState<any[]>([]);
    const [stats, setStats] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [panel, setPanel] = useState<'people' | 'announce' | 'staff' | null>(null);
    const [search, setSearch] = useState('');
    const [message, setMessage] = useState('');
    const [staff, setStaff] = useState<any[]>([]);
    const [staffName, setStaffName] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await eventAPI.get(eventId);
            const e = res.data?.event;
            setEvent(e);
            if (e && (e.isOrganiser || isAdmin)) {
                const r = await eventAPI.registrations(eventId);
                setRegs(r.data?.registrations || []);
                setStats(r.data?.stats || null);
            }
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not load the event');
        } finally { setLoading(false); }
    }, [eventId, isAdmin]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;
    if (!event) return <View style={styles.center}><Text style={styles.muted}>Event not found.</Text></View>;
    const organiser = event.isOrganiser || isAdmin;

    const exportCsv = async () => {
        setBusy(true);
        try {
            const res = await eventAPI.registrationsCsv(eventId);
            const name = `${event.title.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}-participants.csv`;
            const uri = `${FileSystem.cacheDirectory}${name}`;
            await FileSystem.writeAsStringAsync(uri, String(res.data), { encoding: FileSystem.EncodingType.UTF8 });
            if (await Sharing.isAvailableAsync()) {
                await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'Participant list', UTI: 'public.comma-separated-values-text' });
            } else {
                toast.error('Sharing is not available on this device');
            }
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not export the list');
        } finally { setBusy(false); }
    };

    const sendAnnouncement = async () => {
        setBusy(true);
        try {
            const res = await eventAPI.announce(eventId, message.trim());
            toast.success(res.data?.message || 'Sent');
            setMessage(''); setPanel(null);
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not send');
        } finally { setBusy(false); }
    };

    const openStaff = async () => {
        setPanel('staff');
        try { setStaff((await eventAPI.staff(eventId)).data?.staff || []); } catch {}
    };
    const addStaff = async () => {
        const u = staffName.trim().replace(/^@/, '');
        if (!u) return;
        setBusy(true);
        try {
            await eventAPI.addStaff(eventId, u);
            setStaffName('');
            setStaff((await eventAPI.staff(eventId)).data?.staff || []);
            toast.success('Added');
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not add');
        } finally { setBusy(false); }
    };
    const removeStaff = async (uid: string) => {
        try {
            await eventAPI.removeStaff(eventId, uid);
            setStaff(s => s.filter(x => x.uid !== uid));
        } catch (e: any) { toast.error(e?.response?.data?.error || 'Could not remove'); }
    };

    const cancelEvent = () => {
        Alert.alert('Cancel this event?', 'Everyone registered will be told. This cannot be undone.', [
            { text: 'Keep event', style: 'cancel' },
            {
                text: 'Cancel event', style: 'destructive', onPress: async () => {
                    try {
                        const res = await eventAPI.cancel(eventId);
                        toast.success(`Cancelled${res.data?.notified ? ` · ${res.data.notified} told` : ''}`);
                        load();
                    } catch (e: any) { toast.error(e?.response?.data?.error || 'Could not cancel'); }
                },
            },
        ]);
    };
    const deleteEvent = () => {
        Alert.alert('Delete this event?', 'It will be removed for good.', [
            { text: 'Keep', style: 'cancel' },
            {
                text: 'Delete', style: 'destructive', onPress: async () => {
                    try { await eventAPI.remove(eventId); toast.success('Deleted'); navigation.goBack(); }
                    catch (e: any) { toast.error(e?.response?.data?.error || 'Could not delete'); }
                },
            },
        ]);
    };

    const canChange = event.status !== 'cancelled' && !event.isOver;
    const action = (icon: string, label: string, onPress: () => void, opts: { danger?: boolean; hide?: boolean } = {}) => opts.hide ? null : (
        <TouchableOpacity key={label} style={styles.action} onPress={onPress} accessibilityRole="button">
            <Ionicons name={icon as any} size={22} color={opts.danger ? colors.error : colors.primary} />
            <Text style={[styles.actionText, opts.danger && { color: colors.error }]}>{label}</Text>
        </TouchableOpacity>
    );

    const filtered = regs.filter(r => !search.trim()
        || `${r.holder?.fullName} ${r.holder?.email} ${r.holder?.phone} ${r.code}`.toLowerCase().includes(search.trim().toLowerCase()));

    return (
        <View style={styles.container}>
            <KeyboardScroll contentContainerStyle={styles.content}>
                <Text style={styles.title}>{event.title}</Text>
                <Text style={styles.muted}>{eventWhen(event.startAt, event.endAt)}</Text>
                {event.status === 'pending' ? <Text style={styles.note}>In review: the Pointer team checks new events, usually within a day.</Text> : null}
                {event.status === 'rejected' ? <Text style={[styles.note, { color: colors.error }]}>Not approved: {event.rejectionReason}. Edit the event to send it again.</Text> : null}
                {event.status === 'cancelled' ? <Text style={styles.note}>This event was cancelled.</Text> : null}

                {organiser && stats ? (
                    <>
                        <View style={styles.statsRow}>
                            <View style={styles.stat}><Text style={styles.statNum}>{stats.registered}</Text><Text style={styles.muted}>Registered</Text></View>
                            <View style={styles.stat}><Text style={styles.statNum}>{stats.checkedIn}</Text><Text style={styles.muted}>Checked in</Text></View>
                            <View style={styles.stat}><Text style={styles.statNum}>{stats.cancelled}</Text><Text style={styles.muted}>Cancelled</Text></View>
                        </View>
                        {stats.byType.map((t: any) => (
                            <View key={t.id} style={{ gap: 4 }}>
                                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                                    <Text style={styles.typeName}>{t.name}</Text>
                                    <Text style={styles.muted}>{t.sold} / {t.quantity}</Text>
                                </View>
                                <View style={styles.track}><View style={[styles.fill, { width: `${Math.min(100, Math.round((t.sold / Math.max(1, t.quantity)) * 100))}%` }]} /></View>
                            </View>
                        ))}
                    </>
                ) : null}

                <View style={styles.actions}>
                    {action('qr-code-outline', 'Scan tickets', () => navigation.navigate('ScanTicket', { eventId, title: event.title }), { hide: event.status !== 'approved' })}
                    {action('people-outline', 'Participants', () => setPanel('people'), { hide: !organiser })}
                    {action('download-outline', busy ? 'Exporting…' : 'Export CSV', exportCsv, { hide: !organiser })}
                    {action('megaphone-outline', 'Announce', () => setPanel('announce'), { hide: !organiser || event.status !== 'approved' })}
                    {action('id-card-outline', 'Door staff', openStaff, { hide: !organiser || !canChange })}
                    {action('create-outline', 'Edit', () => navigation.navigate('EventForm', { eventId }), { hide: !organiser || !canChange })}
                    {action('eye-outline', 'Public page', () => navigation.navigate('EventDetail', { eventId }))}
                    {action(event.featured ? 'star' : 'star-outline', event.featured ? 'Unfeature' : 'Feature', async () => {
                        try { await eventAPI.feature(eventId, !event.featured); toast.success(event.featured ? 'No longer featured' : 'Featured'); load(); }
                        catch (e: any) { toast.error(e?.response?.data?.error || 'Could not change'); }
                    }, { hide: !isAdmin || event.status !== 'approved' })}
                    {action('close-circle-outline', 'Cancel event', cancelEvent, { danger: true, hide: !organiser || !canChange || event.status === 'pending' })}
                    {action('trash-outline', 'Delete', deleteEvent, { danger: true, hide: !organiser || (!isAdmin && (stats?.registered || 0) > 0) })}
                </View>
            </KeyboardScroll>

            <Modal visible={Boolean(panel)} animationType="slide" transparent onRequestClose={() => setPanel(null)}>
                <KeyboardAvoidingView style={{ flex: 1 }}>
                <View style={styles.backdrop}>
                    <View style={[styles.sheet, { paddingBottom: SPACING.md + insets.bottom }]}>
                        <View style={styles.sheetHead}>
                            <Text style={styles.sheetTitle}>{panel === 'people' ? `Participants (${regs.length})` : panel === 'announce' ? 'Send an announcement' : 'Door staff'}</Text>
                            <TouchableOpacity onPress={() => setPanel(null)} accessibilityLabel="Close"><Ionicons name="close" size={24} color={colors.textPrimary} /></TouchableOpacity>
                        </View>

                        {panel === 'people' ? (
                            <>
                                <TextInput style={styles.input} placeholder="Search name, email, phone or code" placeholderTextColor={colors.textTertiary} value={search} onChangeText={setSearch} />
                                <FlatList
                                    data={filtered}
                                    keyExtractor={r => r.id}
                                    style={{ marginTop: SPACING.sm }}
                                    ListEmptyComponent={<Text style={styles.muted}>Nobody yet.</Text>}
                                    renderItem={({ item: r }) => (
                                        <View style={styles.person}>
                                            <View style={{ flex: 1 }}>
                                                <Text style={styles.personName}>{r.holder?.fullName} {r.status === 'cancelled' ? '(cancelled)' : ''}</Text>
                                                <Text style={styles.muted} selectable>{r.holder?.phone} · {r.holder?.email}</Text>
                                                <Text style={styles.muted}>{r.ticketName} · {r.code}{r.holder?.state ? ` · ${r.holder.state}` : ''}</Text>
                                            </View>
                                            {r.checkedInAt ? <Ionicons name="checkmark-circle" size={22} color={colors.success} /> : null}
                                        </View>
                                    )}
                                />
                            </>
                        ) : null}

                        {panel === 'announce' ? (
                            <>
                                <Text style={styles.muted}>Everyone registered gets it as a notification. Up to 3 a day.</Text>
                                <TextInput style={[styles.input, { minHeight: 110, textAlignVertical: 'top', paddingTop: 10 }]} multiline maxLength={500} placeholder="e.g. Doors open at 4pm. Bring your ticket." placeholderTextColor={colors.textTertiary} value={message} onChangeText={setMessage} />
                                <TouchableOpacity style={[styles.primary, (busy || message.trim().length < 5) && { opacity: 0.5 }]} disabled={busy || message.trim().length < 5} onPress={sendAnnouncement}>
                                    {busy ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.primaryText}>Send</Text>}
                                </TouchableOpacity>
                            </>
                        ) : null}

                        {panel === 'staff' ? (
                            <>
                                <Text style={styles.muted}>Door staff can scan tickets for this event. They don't see the participant list.</Text>
                                <View style={{ flexDirection: 'row', gap: 8, marginTop: SPACING.sm }}>
                                    <TextInput style={[styles.input, { flex: 1 }]} placeholder="@username" autoCapitalize="none" placeholderTextColor={colors.textTertiary} value={staffName} onChangeText={setStaffName} />
                                    <TouchableOpacity style={[styles.primary, { marginTop: 0, paddingHorizontal: 18 }]} onPress={addStaff} disabled={busy}>
                                        <Text style={styles.primaryText}>Add</Text>
                                    </TouchableOpacity>
                                </View>
                                {staff.map(s => (
                                    <View key={s.uid} style={styles.person}>
                                        <Text style={[styles.personName, { flex: 1 }]}>{s.name}{s.username ? ` · @${s.username}` : ''}</Text>
                                        <TouchableOpacity onPress={() => removeStaff(s.uid)} accessibilityLabel={`Remove ${s.name}`}>
                                            <Ionicons name="close-circle-outline" size={22} color={colors.error} />
                                        </TouchableOpacity>
                                    </View>
                                ))}
                            </>
                        ) : null}
                    </View>
                </View>
                </KeyboardAvoidingView>
            </Modal>
        </View>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
    content: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 60, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    title: { fontSize: 22, fontWeight: '900', color: colors.textPrimary },
    muted: { fontSize: 13, color: colors.textSecondary },
    note: { fontSize: 13, color: colors.textSecondary, padding: SPACING.sm, borderRadius: 10, backgroundColor: colors.surfaceLight },
    statsRow: { flexDirection: 'row', gap: SPACING.sm, marginVertical: SPACING.sm },
    stat: { flex: 1, alignItems: 'center', paddingVertical: SPACING.md, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    statNum: { fontSize: 26, fontWeight: '900', color: colors.textPrimary },
    typeName: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
    track: { height: 6, borderRadius: 3, backgroundColor: colors.surfaceLight, overflow: 'hidden' },
    fill: { height: 6, backgroundColor: colors.primary },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm, marginTop: SPACING.md },
    action: { width: '31%', minHeight: 84, alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: 8 },
    actionText: { fontSize: 12, fontWeight: '800', color: colors.textPrimary, textAlign: 'center' },
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
    sheet: { maxHeight: '88%', minHeight: '45%', backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: SPACING.md, width: '100%', maxWidth: 640, alignSelf: 'center', gap: SPACING.sm },
    sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    sheetTitle: { fontSize: FONT_SIZES.lg, fontWeight: '900', color: colors.textPrimary },
    input: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, color: colors.textPrimary, backgroundColor: colors.background, fontSize: 15 },
    person: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
    personName: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
    primary: { minHeight: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginTop: SPACING.sm },
    primaryText: { color: colors.textInverse, fontWeight: '900', fontSize: 15 },
});
