import React, { useEffect, useMemo, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    TouchableOpacity,
    TextInput,
    ActivityIndicator,
    Platform,
    Alert,
} from 'react-native';
import { KeyboardAvoidingView, KeyboardScroll } from '../components/Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Location from 'expo-location';
import DateTimePicker, { DateTimePickerAndroid } from '../components/DateTimePickerCompat';
import { Image } from '../components/CachedImage';
import { useTheme } from '../context/ThemeContext';
import { eventAPI } from '../services/api';
import { useAuthStore } from '../store/authStore';
import { toast } from '../store/toastStore';
import { uploadImageViaBackend } from '../utils/backendUpload';
import { useMediaComposer } from '../hooks/useMediaComposer';
import { SPACING, FONT_SIZES, CONTENT_MAX_WIDTH } from '../constants/theme';
import { NIGERIAN_STATES } from '../constants/listings';
import { EVENT_CATEGORIES, EVENT_MODES, TICKET_KINDS, localDateTimeLabel } from '../constants/events';
import { PromoteRequestToggle, sendPromotionRequest, NO_PROMOTION, PromoteChoice } from '../components/PromoteRequest';

type TicketDraft = { id?: string; kind: string; name: string; quantity: string; groupSize: string; conditions: string; sold?: number };
const newTicket = (): TicketDraft => ({ kind: 'free', name: 'Free registration', quantity: '100', groupSize: '', conditions: '' });
const SOCIALS = [
    { key: 'instagram', label: 'Instagram' }, { key: 'facebook', label: 'Facebook' },
    { key: 'x', label: 'X (Twitter)' }, { key: 'tiktok', label: 'TikTok' }, { key: 'website', label: 'Website' },
];

/** Create or edit an event. New events are checked by the Pointer team before they go live. */
export default function EventFormScreen({ navigation, route }: any) {
    const editingId: string | undefined = route?.params?.eventId;
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const user = useAuthStore(s => s.user);
    const isAdmin = useAuthStore(s => s.realRole === 'admin');
    const composer = useMediaComposer();
    const [promote, setPromote] = useState<PromoteChoice>(NO_PROMOTION);

    const inAWeek = new Date(Date.now() + 7 * 86400000); inAWeek.setHours(17, 0, 0, 0);
    const [banner, setBanner] = useState('');
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [category, setCategory] = useState('');
    const [mode, setMode] = useState<'physical' | 'virtual' | 'hybrid'>('physical');
    const [startAt, setStartAt] = useState<Date>(inAWeek);
    const [endAt, setEndAt] = useState<Date>(new Date(inAWeek.getTime() + 3 * 3600000));
    const [deadline, setDeadline] = useState<Date | null>(null);
    const [venueName, setVenueName] = useState('');
    const [address, setAddress] = useState('');
    const [state, setState] = useState('');
    const [city, setCity] = useState('');
    const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(null);
    const [virtualUrl, setVirtualUrl] = useState('');
    const [contactPhone, setContactPhone] = useState('');
    const [contactEmail, setContactEmail] = useState((user as any)?.email || '');
    const [socials, setSocials] = useState<Record<string, string>>({});
    const [tickets, setTickets] = useState<TicketDraft[]>([newTicket()]);
    const [saving, setSaving] = useState(false);
    const [progress, setProgress] = useState('');
    const [iosPicker, setIosPicker] = useState<{ which: 'start' | 'end' | 'deadline'; value: Date } | null>(null);

    useEffect(() => {
        navigation.setOptions({ title: editingId ? 'Edit event' : 'Create an event' });
        if (!editingId) return;
        eventAPI.get(editingId).then(res => {
            const e = res.data?.event;
            if (!e) return;
            setBanner(e.bannerUrl || ''); setTitle(e.title); setDescription(e.description); setCategory(e.category);
            setMode(e.mode); setStartAt(new Date(e.startAt)); setEndAt(new Date(e.endAt));
            setDeadline(e.registrationDeadline && e.registrationDeadline !== e.endAt ? new Date(e.registrationDeadline) : null);
            setVenueName(e.venueName || ''); setAddress(e.address || ''); setState(e.state || ''); setCity(e.city || '');
            setLocation(e.location || null); setVirtualUrl(e.virtualUrl || ''); setContactPhone(e.contactPhone || '');
            setContactEmail(e.contactEmail || ''); setSocials(e.socials || {});
            setTickets(e.ticketTypes.map((t: any) => ({ id: t.id, kind: t.kind, name: t.name, quantity: String(t.quantity ?? ''), groupSize: t.groupSize ? String(t.groupSize) : '', conditions: t.conditions || '', sold: t.sold || 0 })));
        }).catch(() => toast.error('Could not load the event'));
    }, [editingId]);

    // Date and time: Android shows a date dialog then a time dialog; iOS an inline picker
    const pick = (which: 'start' | 'end' | 'deadline') => {
        const current = which === 'start' ? startAt : which === 'end' ? endAt : (deadline || endAt);
        const apply = (d: Date) => {
            if (which === 'start') {
                const length = endAt.getTime() - startAt.getTime();
                setStartAt(d);
                if (endAt <= d) setEndAt(new Date(d.getTime() + Math.max(length, 3600000)));
            } else if (which === 'end') setEndAt(d);
            else setDeadline(d);
        };
        if (Platform.OS === 'android') {
            DateTimePickerAndroid.open({
                value: current, mode: 'date', minimumDate: new Date(),
                onChange: (ev, date) => {
                    if (ev.type !== 'set' || !date) return;
                    DateTimePickerAndroid.open({
                        value: date, mode: 'time', is24Hour: false,
                        onChange: (ev2, time) => {
                            if (ev2.type !== 'set' || !time) return;
                            const d = new Date(date); d.setHours(time.getHours(), time.getMinutes(), 0, 0);
                            apply(d);
                        },
                    });
                },
            });
        } else {
            setIosPicker({ which, value: current });
        }
    };

    const pickBanner = () => composer.choosePhoto('Event banner', 16 / 9, uri => setBanner(uri));

    const useMyLocation = async () => {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (!perm.granted) { toast.error('Location permission is off'); return; }
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null);
        if (pos) { setLocation({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }); toast.success('Venue pinned'); }
    };

    const setTicket = (i: number, patch: Partial<TicketDraft>) => setTickets(ts => ts.map((t, j) => j === i ? { ...t, ...patch } : t));

    const save = async () => {
        if (!banner) { toast.error('Add a banner or poster'); return; }
        if (!category) { toast.error('Choose a category'); return; }
        setSaving(true);
        try {
            let bannerUrl = banner;
            if (!/^https:\/\//.test(banner)) {
                setProgress('Uploading banner…');
                bannerUrl = await uploadImageViaBackend(banner, 'post', user?.uid);
                setBanner(bannerUrl);
            }
            setProgress(editingId ? 'Saving…' : 'Sending for review…');
            const body = {
                title, description, category, bannerUrl, mode,
                startAt: startAt.toISOString(), endAt: endAt.toISOString(),
                registrationDeadline: (deadline || endAt).toISOString(),
                venueName, address, state, city, location, virtualUrl: virtualUrl.trim(),
                contactPhone, contactEmail, socials: Object.fromEntries(Object.entries(socials).filter(([, v]) => v.trim())),
                ticketTypes: tickets.map(t => ({
                    id: t.id, kind: t.kind, name: t.name.trim(), price: 0,
                    quantity: Number(t.quantity), groupSize: t.kind === 'group' ? Number(t.groupSize) : undefined,
                    conditions: t.conditions.trim(),
                })),
            };
            const res = editingId ? await eventAPI.update(editingId, body) : await eventAPI.create(body);
            const ev = res.data?.event;
            if (!editingId && !isAdmin) await sendPromotionRequest('event', ev?.id, promote);
            if (!editingId && ev?.status === 'pending') {
                Alert.alert('Sent for review', 'The Pointer team checks new events, usually within a day. We will notify you when it is live.', [
                    { text: 'OK', onPress: () => navigation.replace('EventManage', { eventId: ev.id }) },
                ]);
            } else {
                toast.success(res.data?.message || 'Saved');
                navigation.goBack();
            }
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not save the event');
        } finally {
            setSaving(false);
            setProgress('');
        }
    };

    const chips = (options: Array<{ key: string; label: string }>, value: string, onPick: (k: string) => void) => (
        <View style={styles.chips}>
            {options.map(o => (
                <TouchableOpacity key={o.key} onPress={() => onPick(o.key)} style={[styles.chip, value === o.key && styles.chipOn]} accessibilityState={{ selected: value === o.key }}>
                    <Text style={[styles.chipText, value === o.key && styles.chipTextOn]}>{o.label}</Text>
                </TouchableOpacity>
            ))}
        </View>
    );
    const input = (label: string, value: string, onChange: (v: string) => void, extra: any = {}) => (
        <View style={{ gap: 4 }}>
            <Text style={styles.label}>{label}</Text>
            <TextInput style={[styles.input, extra.multiline && { minHeight: 110, textAlignVertical: 'top', paddingTop: 10 }]} value={value} onChangeText={onChange} placeholderTextColor={colors.textTertiary} {...extra} />
        </View>
    );
    const dateRow = (label: string, d: Date | null, which: 'start' | 'end' | 'deadline', placeholder?: string) => (
        <TouchableOpacity style={styles.dateRow} onPress={() => pick(which)} accessibilityRole="button" accessibilityLabel={label}>
            <Ionicons name="calendar-outline" size={18} color={colors.primary} />
            <View style={{ flex: 1 }}>
                <Text style={styles.label}>{label}</Text>
                <Text style={styles.dateValue}>{d ? localDateTimeLabel(d) : placeholder}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
        </TouchableOpacity>
    );

    return (
        <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <KeyboardScroll contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
                <TouchableOpacity style={styles.banner} onPress={pickBanner} accessibilityRole="button" accessibilityLabel="Add banner or poster">
                    {banner ? <Image source={{ uri: banner }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : (
                        <View style={{ alignItems: 'center', gap: 6 }}>
                            <Ionicons name="image-outline" size={32} color={colors.textSecondary} />
                            <Text style={styles.muted}>Add banner or poster (16:9)</Text>
                        </View>
                    )}
                </TouchableOpacity>

                {input('Event title *', title, setTitle, { placeholder: 'e.g. Lagos Startup Summit 2027', maxLength: 120 })}
                {input('Description *', description, setDescription, { placeholder: 'What happens, who it is for, the programme…', multiline: true, maxLength: 5000 })}

                <Text style={styles.label}>Category *</Text>
                {chips(EVENT_CATEGORIES.map(c => ({ key: c.key, label: c.short })), category, setCategory)}

                <Text style={styles.section}>When</Text>
                {dateRow('Starts *', startAt, 'start')}
                {dateRow('Ends *', endAt, 'end')}
                {dateRow('Registration closes', deadline, 'deadline', 'When the event ends')}

                <Text style={styles.section}>Where</Text>
                {chips(EVENT_MODES.map(m => ({ key: m.key, label: m.label })), mode, k => setMode(k as any))}
                {mode !== 'virtual' ? (
                    <>
                        {input('Venue name *', venueName, setVenueName, { placeholder: 'e.g. Eko Hotel, Main Hall' })}
                        {input('Address *', address, setAddress, { placeholder: 'Street and area' })}
                        <Text style={styles.label}>State *</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                            {NIGERIAN_STATES.map((st: string) => (
                                <TouchableOpacity key={st} onPress={() => setState(st)} style={[styles.chip, state === st && styles.chipOn]}>
                                    <Text style={[styles.chipText, state === st && styles.chipTextOn]}>{st}</Text>
                                </TouchableOpacity>
                            ))}
                        </ScrollView>
                        {input('City / area', city, setCity)}
                        <TouchableOpacity style={styles.ghost} onPress={useMyLocation} accessibilityRole="button">
                            <Ionicons name={location ? 'checkmark-circle' : 'navigate-outline'} size={16} color={colors.primary} />
                            <Text style={styles.ghostText}>{location ? 'Venue pinned on the map (tap to update)' : "I'm at the venue: pin it on the map"}</Text>
                        </TouchableOpacity>
                    </>
                ) : null}
                {mode !== 'physical' ? input('Online link * (Zoom, Meet, YouTube…)', virtualUrl, setVirtualUrl, { placeholder: 'https://', autoCapitalize: 'none', keyboardType: 'url' }) : null}

                <Text style={styles.section}>Tickets</Text>
                <Text style={styles.muted}>Every ticket is free for now. Paid tickets are coming soon.</Text>
                {tickets.map((t, i) => (
                    <View key={t.id || i} style={styles.ticketCard}>
                        <View style={styles.ticketHead}>
                            <Text style={styles.ticketTitle}>Ticket {i + 1}{t.sold ? ` · ${t.sold} registered` : ''}</Text>
                            {tickets.length > 1 && !t.sold ? (
                                <TouchableOpacity onPress={() => setTickets(ts => ts.filter((_, j) => j !== i))} accessibilityLabel="Remove ticket type">
                                    <Ionicons name="trash-outline" size={18} color={colors.error} />
                                </TouchableOpacity>
                            ) : null}
                        </View>
                        {chips(TICKET_KINDS.map(k => ({ key: k.key, label: k.label })), t.kind, k => setTicket(i, { kind: k, name: t.name && t.name !== TICKET_KINDS.find(x => x.key === t.kind)?.label ? t.name : TICKET_KINDS.find(x => x.key === k)!.label }))}
                        {input('Name *', t.name, v => setTicket(i, { name: v }), { maxLength: 40 })}
                        {input('How many *', t.quantity, v => setTicket(i, { quantity: v.replace(/\D/g, '') }), { keyboardType: 'number-pad' })}
                        {t.kind === 'group' ? input('People per group ticket *', t.groupSize, v => setTicket(i, { groupSize: v.replace(/\D/g, '') }), { keyboardType: 'number-pad' }) : null}
                        {input('Conditions (optional)', t.conditions, v => setTicket(i, { conditions: v }), { placeholder: 'e.g. Students only, bring your ID', maxLength: 200 })}
                    </View>
                ))}
                {tickets.length < 7 ? (
                    <TouchableOpacity style={styles.ghost} onPress={() => setTickets(ts => [...ts, { ...newTicket(), kind: 'regular', name: 'Regular' }])}>
                        <Ionicons name="add" size={18} color={colors.primary} />
                        <Text style={styles.ghostText}>Add a ticket type</Text>
                    </TouchableOpacity>
                ) : null}

                <Text style={styles.section}>Contact</Text>
                {input('Phone', contactPhone, setContactPhone, { keyboardType: 'phone-pad' })}
                {input('Email', contactEmail, setContactEmail, { keyboardType: 'email-address', autoCapitalize: 'none' })}
                {SOCIALS.map(sx => <View key={sx.key}>{input(`${sx.label} link`, socials[sx.key] || '', v => setSocials(o => ({ ...o, [sx.key]: v })), { placeholder: 'https://', autoCapitalize: 'none', keyboardType: 'url' })}</View>)}

                {!editingId && !isAdmin ? <PromoteRequestToggle type="event" value={promote} onChange={setPromote} /> : null}

                <TouchableOpacity style={[styles.primary, saving && { opacity: 0.6 }]} onPress={save} disabled={saving} accessibilityRole="button">
                    {saving ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.primaryText}>{editingId ? 'Save changes' : 'Send for review'}</Text>}
                </TouchableOpacity>
                {progress ? <Text style={[styles.muted, { textAlign: 'center' }]}>{progress}</Text> : null}
            </KeyboardScroll>

            {iosPicker ? (
                <View style={styles.iosPicker}>
                    <DateTimePicker
                        value={iosPicker.value}
                        mode="datetime"
                        display="inline"
                        minimumDate={new Date()}
                        onChange={(_, d) => d && setIosPicker(p => p ? { ...p, value: d } : p)}
                    />
                    <TouchableOpacity style={styles.primary} onPress={() => {
                        const { which, value } = iosPicker;
                        if (which === 'start') { setStartAt(value); if (endAt <= value) setEndAt(new Date(value.getTime() + 3 * 3600000)); }
                        else if (which === 'end') setEndAt(value); else setDeadline(value);
                        setIosPicker(null);
                    }}>
                        <Text style={styles.primaryText}>Done</Text>
                    </TouchableOpacity>
                </View>
            ) : null}
            {composer.editor}
        </KeyboardAvoidingView>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    content: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 80, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    banner: { width: '100%', aspectRatio: 16 / 9, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.surfaceLight, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed' },
    label: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
    muted: { fontSize: 13, color: colors.textSecondary },
    section: { fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary, marginTop: SPACING.md },
    input: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, color: colors.textPrimary, backgroundColor: colors.surface, fontSize: 15 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: { paddingHorizontal: 12, minHeight: 36, justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
    chipTextOn: { color: colors.textInverse },
    dateRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: SPACING.md, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    dateValue: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginTop: 2 },
    ghost: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 42, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignSelf: 'flex-start' },
    ghostText: { fontSize: 13, fontWeight: '700', color: colors.primary },
    ticketCard: { gap: SPACING.sm, padding: SPACING.md, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    ticketHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    ticketTitle: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
    primary: { minHeight: 50, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginTop: SPACING.md },
    primaryText: { color: colors.textInverse, fontWeight: '900', fontSize: 16 },
    iosPicker: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: SPACING.md, backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
});
