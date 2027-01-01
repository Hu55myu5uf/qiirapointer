import React, { useCallback, useMemo, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    TouchableOpacity,
    ActivityIndicator,
    Modal,
    TextInput,
    Share,
    Linking,
    Platform,
    Alert,
} from 'react-native';
import { KeyboardAvoidingView, KeyboardScroll } from '../components/Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from '../components/CachedImage';
import { useTheme } from '../context/ThemeContext';
import { eventAPI } from '../services/api';
import { useAuthStore } from '../store/authStore';
import { auth } from '../config/firebase';
import { toast } from '../store/toastStore';
import { showSignInPrompt } from '../store/alertStore';
import { VerificationBadgeInline } from '../components/VerificationBadge';
import ReportModal from '../components/ReportModal';
import { PLACEHOLDER_AVATARS } from '../assets';
import { openDirections } from '../utils/profileTiles';
import { SPACING, FONT_SIZES, BORDER_RADIUS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { NIGERIAN_STATES } from '../constants/listings';
import { eventWhen, modeLabel, ticketKindLabel, categoryIcon, GENDERS, AGE_BRACKETS } from '../constants/events';
import AdminPromoteButton from '../components/AdminPromoteButton';

/** One event: details, tickets and registration. Organisers get a Manage button. */
export default function EventDetailScreen({ navigation, route }: any) {
    const eventId: string = route?.params?.eventId;
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const { user, userRole } = useAuthStore();

    const [event, setEvent] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [registerFor, setRegisterFor] = useState<any>(null);
    const [reportOpen, setReportOpen] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await eventAPI.get(eventId);
            setEvent(res.data?.event || null);
        } catch (e: any) {
            setEvent(null);
        } finally {
            setLoading(false);
        }
    }, [eventId]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;
    if (!event) {
        return (
            <View style={styles.center}>
                <Ionicons name="calendar-outline" size={44} color={colors.textTertiary} />
                <Text style={styles.muted}>This event isn't available.</Text>
            </View>
        );
    }

    const share = () => Share.share({
        message: `${event.title}\n${eventWhen(event.startAt, event.endAt)}\n${event.mode === 'virtual' ? 'Online' : [event.venueName, event.city || event.state].filter(Boolean).join(', ')}\n\nRegister on the Pointer app.`,
    }).catch(() => {});

    const isOrganiser = event.isOrganiser || event.isStaff || userRole === 'admin';
    const statusNote = event.status === 'pending' ? 'Waiting for review: only you can see this event.'
        : event.status === 'rejected' ? `Not approved: ${event.rejectionReason || ''}`
        : event.status === 'cancelled' ? 'This event was cancelled.'
        : event.isOver ? 'This event has ended.' : null;

    const openTicket = () => navigation.navigate('MyTickets', { focusTicketId: event.myTicketId });

    return (
        <View style={styles.container}>
            <KeyboardScroll contentContainerStyle={{ paddingBottom: 120 }}>
                {event.bannerUrl ? <Image source={{ uri: event.bannerUrl }} style={styles.banner} resizeMode="cover" /> : <View style={styles.banner} />}
                <View style={styles.body}>
                    {statusNote ? (
                        <View style={styles.note}>
                            <Ionicons name="information-circle-outline" size={18} color={colors.textSecondary} />
                            <Text style={styles.noteText}>{statusNote}</Text>
                        </View>
                    ) : null}
                    <View style={styles.catRow}>
                        <Ionicons name={categoryIcon(event.category) as any} size={14} color={colors.primary} />
                        <Text style={styles.cat}>{event.category}</Text>
                    </View>
                    <Text style={styles.title}>{event.title}</Text>

                    <View style={styles.infoRow}>
                        <Ionicons name="time-outline" size={18} color={colors.textSecondary} />
                        <Text style={styles.info}>{eventWhen(event.startAt, event.endAt)}</Text>
                    </View>
                    {event.mode !== 'virtual' ? (
                        <TouchableOpacity style={styles.infoRow} onPress={() => openDirections(event.location, `${event.venueName}, ${event.address}`)} accessibilityRole="button" accessibilityLabel="Get directions">
                            <Ionicons name="location-outline" size={18} color={colors.textSecondary} />
                            <View style={{ flex: 1 }}>
                                <Text style={styles.info}>{event.venueName}</Text>
                                <Text style={styles.muted}>{[event.address, event.city, event.state].filter(Boolean).join(', ')}</Text>
                            </View>
                            <Text style={styles.link}>Directions</Text>
                        </TouchableOpacity>
                    ) : null}
                    {event.mode !== 'physical' ? (
                        <View style={styles.infoRow}>
                            <Ionicons name="videocam-outline" size={18} color={colors.textSecondary} />
                            {event.virtualUrl ? (
                                <TouchableOpacity onPress={() => Linking.openURL(event.virtualUrl).catch(() => {})} style={{ flex: 1 }}>
                                    <Text style={styles.link} numberOfLines={1}>Join online: {event.virtualUrl}</Text>
                                </TouchableOpacity>
                            ) : (
                                <Text style={styles.info}>{modeLabel(event.mode)}: the link appears here once you register</Text>
                            )}
                        </View>
                    ) : null}

                    {event.organiser ? (
                        <TouchableOpacity
                            style={styles.organiser}
                            onPress={() => event.organiser.role === 'vendor'
                                ? navigation.navigate('VendorDetails', { vendorId: event.organiser.uid })
                                : navigation.navigate('UserProfileView', { userId: event.organiser.uid, userName: event.organiser.name })}
                            accessibilityRole="button"
                        >
                            <Image source={event.organiser.avatar ? { uri: event.organiser.avatar } : PLACEHOLDER_AVATARS.client} style={styles.orgAvatar} />
                            <View style={{ flex: 1 }}>
                                <Text style={styles.muted}>Organised by</Text>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                    <Text style={styles.orgName} numberOfLines={1}>{event.organiser.name}</Text>
                                    <VerificationBadgeInline isVerified={event.organiser.isVerified} size={14} />
                                </View>
                            </View>
                            <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
                        </TouchableOpacity>
                    ) : null}

                    <Text style={styles.section}>About</Text>
                    <Text style={styles.desc}>{event.description}</Text>

                    <Text style={styles.section}>Tickets</Text>
                    {event.ticketTypes.map((t: any) => (
                        <View key={t.id} style={styles.ticket}>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.ticketName}>{t.name}</Text>
                                <Text style={styles.muted}>
                                    {ticketKindLabel(t.kind)}{t.groupSize ? ` · admits ${t.groupSize}` : ''} · {t.soldOut ? 'Sold out' : `${t.remaining} left`}
                                </Text>
                                {t.conditions ? <Text style={styles.muted}>{t.conditions}</Text> : null}
                            </View>
                            <Text style={styles.price}>{t.price ? `₦${Number(t.price).toLocaleString()}` : 'Free'}</Text>
                        </View>
                    ))}

                    {(event.contactPhone || event.contactEmail || Object.keys(event.socials || {}).length) ? (
                        <>
                            <Text style={styles.section}>Contact</Text>
                            {event.contactPhone ? <Text selectable style={styles.info}>📞 {event.contactPhone}</Text> : null}
                            {event.contactEmail ? <Text selectable style={styles.info}>✉️ {event.contactEmail}</Text> : null}
                            <View style={styles.socials}>
                                {Object.entries(event.socials || {}).map(([k, url]: any) => (
                                    <TouchableOpacity key={k} style={styles.social} onPress={() => Linking.openURL(url).catch(() => {})}>
                                        <Ionicons name={(k === 'website' ? 'globe-outline' : k === 'x' ? 'logo-twitter' : `logo-${k}`) as any} size={18} color={colors.textPrimary} />
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </>
                    ) : null}

                    <View style={styles.smallActions}>
                        <TouchableOpacity onPress={share} style={styles.smallBtn}><Ionicons name="share-social-outline" size={16} color={colors.textPrimary} /><Text style={styles.smallText}>Share</Text></TouchableOpacity>
                        {!event.isOrganiser ? (
                            <TouchableOpacity onPress={() => setReportOpen(true)} style={styles.smallBtn}><Ionicons name="flag-outline" size={16} color={colors.textPrimary} /><Text style={styles.smallText}>Report</Text></TouchableOpacity>
                        ) : null}
                    </View>
                </View>
                <AdminPromoteButton type="event" target={{ id: event.id, title: event.title, image: event.bannerUrl || null }} />
            </KeyboardScroll>

            {/* Bottom action */}
            <View style={[styles.bottom, { paddingBottom: SPACING.sm + insets.bottom }]}>
                {isOrganiser ? (
                    <TouchableOpacity style={styles.primary} onPress={() => navigation.navigate('EventManage', { eventId: event.id })} accessibilityRole="button">
                        <Ionicons name="settings-outline" size={18} color={colors.textInverse} />
                        <Text style={styles.primaryText}>{event.isStaff ? 'Scan tickets' : 'Manage event'}</Text>
                    </TouchableOpacity>
                ) : event.myTicketId ? (
                    <TouchableOpacity style={styles.primary} onPress={openTicket} accessibilityRole="button">
                        <Ionicons name="ticket-outline" size={18} color={colors.textInverse} />
                        <Text style={styles.primaryText}>View my ticket</Text>
                    </TouchableOpacity>
                ) : event.registrationOpen ? (
                    <TouchableOpacity
                        style={styles.primary}
                        onPress={() => {
                            if (!user) { showSignInPrompt(() => useAuthStore.getState().requestSignIn('Login')); return; }
                            const first = event.ticketTypes.find((t: any) => !t.soldOut);
                            if (!first) { Alert.alert('Sold out', 'Every ticket for this event is taken.'); return; }
                            setRegisterFor(first);
                        }}
                        accessibilityRole="button"
                    >
                        <Ionicons name="ticket-outline" size={18} color={colors.textInverse} />
                        <Text style={styles.primaryText}>Register</Text>
                    </TouchableOpacity>
                ) : (
                    <View style={[styles.primary, { opacity: 0.5 }]}><Text style={styles.primaryText}>Registration closed</Text></View>
                )}
            </View>

            {registerFor ? (
                <RegisterSheet
                    event={event}
                    initialType={registerFor}
                    onClose={() => setRegisterFor(null)}
                    onDone={() => { setRegisterFor(null); load(); navigation.navigate('MyTickets'); }}
                />
            ) : null}
            <ReportModal visible={reportOpen} onClose={() => setReportOpen(false)} targetType="event" targetId={event.id} targetUserId={event.organiser?.uid} targetTitle={event.title} />
        </View>
    );
}

function RegisterSheet({ event, initialType, onClose, onDone }: { event: any; initialType: any; onClose: () => void; onDone: () => void }) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const storeUser: any = useAuthStore(s => s.user);
    const [typeId, setTypeId] = useState(initialType.id);
    const [form, setForm] = useState({
        fullName: storeUser?.fullName || storeUser?.displayName || auth.currentUser?.displayName || '',
        phone: storeUser?.phoneNumber || '',
        email: storeUser?.email || auth.currentUser?.email || '',
        gender: '', ageBracket: '', state: '', city: '', organisation: '',
    });
    const [consent, setConsent] = useState(false);
    const [saving, setSaving] = useState(false);
    const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

    const submit = async () => {
        if (!consent) { toast.error('Please agree to share your details with the organiser'); return; }
        setSaving(true);
        try {
            await eventAPI.register(event.id, {
                ticketTypeId: typeId,
                holder: { ...form, gender: form.gender || undefined, ageBracket: form.ageBracket || undefined },
                consent: true,
            });
            toast.success("You're registered");
            onDone();
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not register');
        } finally {
            setSaving(false);
        }
    };

    // Plain functions (not components), so the inputs keep focus while typing
    const field = (k: string, label: string, rest: any = {}) => (
        <View style={{ gap: 4 }}>
            <Text style={styles.label}>{label}</Text>
            <TextInput style={styles.input} value={(form as any)[k]} onChangeText={v => set(k, v)} placeholderTextColor={colors.textTertiary} {...rest} />
        </View>
    );
    const choice = (options: Array<{ key: string; label: string }>, value: string, onPick: (k: string) => void) => (
        <View style={styles.choiceRow}>
            {options.map(o => (
                <TouchableOpacity key={o.key} onPress={() => onPick(value === o.key ? '' : o.key)} style={[styles.choice, value === o.key && styles.choiceOn]}>
                    <Text style={[styles.choiceText, value === o.key && styles.choiceTextOn]}>{o.label}</Text>
                </TouchableOpacity>
            ))}
        </View>
    );

    return (
        <Modal visible transparent animationType="slide" onRequestClose={onClose}>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={styles.backdrop}>
                    <View style={[styles.sheet, { paddingBottom: SPACING.md + insets.bottom }]}>
                        <View style={styles.sheetHead}>
                            <Text style={styles.sheetTitle}>Register</Text>
                            <TouchableOpacity onPress={onClose} accessibilityLabel="Close"><Ionicons name="close" size={24} color={colors.textPrimary} /></TouchableOpacity>
                        </View>
                        <KeyboardScroll contentContainerStyle={{ gap: SPACING.sm, paddingBottom: SPACING.md }} keyboardShouldPersistTaps="handled">
                            <Text style={styles.label}>Ticket</Text>
                            {choice(event.ticketTypes.filter((t: any) => !t.soldOut).map((t: any) => ({ key: t.id, label: `${t.name}${t.price ? '' : ' · Free'}` })), typeId, k => { if (k) setTypeId(k); })}
                            {field('fullName', 'Full name *', {placeholder: "As on your ID"})}
                            {field('phone', 'Phone number *', {keyboardType: "phone-pad", placeholder: "080…"})}
                            {field('email', 'Email *', {keyboardType: "email-address", autoCapitalize: "none"})}
                            <Text style={styles.label}>State *</Text>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                                {NIGERIAN_STATES.map((st: string) => (
                                    <TouchableOpacity key={st} onPress={() => set('state', st)} style={[styles.choice, form.state === st && styles.choiceOn]}>
                                        <Text style={[styles.choiceText, form.state === st && styles.choiceTextOn]}>{st}</Text>
                                    </TouchableOpacity>
                                ))}
                            </ScrollView>
                            {field('city', 'City / area (optional)', {})}
                            <Text style={styles.label}>Gender (optional)</Text>
                            {choice(GENDERS, form.gender, k => set('gender', k))}
                            <Text style={styles.label}>Age bracket (optional)</Text>
                            {choice(AGE_BRACKETS.map(a => ({ key: a, label: a })), form.ageBracket, k => set('ageBracket', k))}
                            {field('organisation', 'Organisation or company (optional)', {})}
                            <TouchableOpacity style={styles.consent} onPress={() => setConsent(c => !c)} accessibilityRole="checkbox" accessibilityState={{ checked: consent }}>
                                <Ionicons name={consent ? 'checkbox' : 'square-outline'} size={22} color={consent ? colors.primary : colors.textSecondary} />
                                <Text style={styles.consentText}>
                                    I agree to share these details with {event.organiser?.name || 'the organiser'} so they can manage this event. Pointer keeps them safe and doesn't sell them.
                                </Text>
                            </TouchableOpacity>
                        </KeyboardScroll>
                        <TouchableOpacity style={[styles.primary, (saving || !consent) && { opacity: 0.6 }]} onPress={submit} disabled={saving} accessibilityRole="button">
                            {saving ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.primaryText}>Get my ticket</Text>}
                        </TouchableOpacity>
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.background },
    banner: { width: '100%', aspectRatio: 16 / 9, backgroundColor: colors.surfaceLight },
    body: { padding: SPACING.md, gap: SPACING.sm, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    note: { flexDirection: 'row', gap: 8, padding: SPACING.sm, borderRadius: 10, backgroundColor: colors.surfaceLight },
    noteText: { flex: 1, fontSize: 13, color: colors.textSecondary },
    catRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    cat: { fontSize: 12, fontWeight: '700', color: colors.primary },
    title: { fontSize: 24, fontWeight: '900', color: colors.textPrimary },
    infoRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
    info: { flexShrink: 1, fontSize: 15, color: colors.textPrimary, fontWeight: '600' },
    muted: { fontSize: 13, color: colors.textSecondary },
    link: { fontSize: 14, fontWeight: '700', color: colors.primary },
    organiser: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: SPACING.sm, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, marginTop: SPACING.xs },
    orgAvatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surfaceLight },
    orgName: { flexShrink: 1, fontSize: 15, fontWeight: '800', color: colors.textPrimary },
    section: { fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary, marginTop: SPACING.md },
    desc: { fontSize: 15, lineHeight: 22, color: colors.textPrimary },
    ticket: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, padding: SPACING.md, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    ticketName: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
    price: { fontSize: 15, fontWeight: '900', color: colors.textPrimary },
    socials: { flexDirection: 'row', gap: 8, marginTop: 4 },
    social: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceLight },
    smallActions: { flexDirection: 'row', gap: 8, marginTop: SPACING.md },
    smallBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, minHeight: 38, borderRadius: 19, borderWidth: 1, borderColor: colors.border },
    smallText: { fontWeight: '700', color: colors.textPrimary, fontSize: 13 },
    bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: SPACING.md, paddingTop: SPACING.sm, backgroundColor: colors.background, borderTopWidth: 1, borderTopColor: colors.border },
    primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 50, borderRadius: 14, backgroundColor: colors.primary, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    primaryText: { color: colors.textInverse, fontWeight: '900', fontSize: 16 },
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
    sheet: { maxHeight: '92%', backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: SPACING.md, width: '100%', maxWidth: 640, alignSelf: 'center' },
    sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: SPACING.sm },
    sheetTitle: { fontSize: FONT_SIZES.lg, fontWeight: '900', color: colors.textPrimary },
    label: { fontSize: 13, fontWeight: '700', color: colors.textSecondary, marginTop: 4 },
    input: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, color: colors.textPrimary, backgroundColor: colors.background, fontSize: 15 },
    choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    choice: { paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
    choiceOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    choiceText: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
    choiceTextOn: { color: colors.textInverse },
    consent: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: SPACING.sm, borderRadius: 10, backgroundColor: colors.surfaceLight, marginTop: SPACING.sm },
    consentText: { flex: 1, fontSize: 13, lineHeight: 19, color: colors.textPrimary },
});
