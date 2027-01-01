import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, TextInput, RefreshControl, Platform,
} from 'react-native';
import { KeyboardScroll } from '../components/Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import DateTimePicker, { DateTimePickerAndroid } from '../components/DateTimePickerCompat';
import { Image } from '../components/CachedImage';
import { useTheme } from '../context/ThemeContext';
import { announcementAPI } from '../services/api';
import { useAuthStore } from '../store/authStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../utils/alert';
import { uploadImageViaBackend } from '../utils/backendUpload';
import { useMediaComposer } from '../hooks/useMediaComposer';
import { SPACING, FONT_SIZES, CONTENT_MAX_WIDTH } from '../constants/theme';

/**
 * Admin: announcements that pop up once on everyone's phone when they open the app (New Year,
 * Eid, Christmas, Independence Day, news). Pick a template or write your own.
 */

const TEMPLATES = [
    { emoji: '🎆', title: 'Happy New Year!', message: 'Thank you for being part of Pointer. We wish you a prosperous new year, full of good business and great finds.', buttonText: 'Thank you' },
    { emoji: '🎄', title: 'Merry Christmas!', message: 'Wishing you and your family a joyful Christmas from all of us at Pointer.', buttonText: 'Thank you' },
    { emoji: '🌙', title: 'Eid Mubarak!', message: 'May this Eid bring peace, joy and blessings to you and your loved ones. From all of us at Pointer.', buttonText: 'Thank you' },
    { emoji: '🇳🇬', title: 'Happy Independence Day!', message: 'Celebrating Nigeria with you today. Support a local business near you on Pointer.', buttonText: 'Thank you' },
    { emoji: '❤️', title: "Happy Valentine's Day!", message: 'Find something special for someone special from businesses on Pointer.', buttonText: 'OK' },
    { emoji: '📣', title: 'News from Pointer', message: '', buttonText: 'OK' },
];
const EMOJIS = ['🎆', '🎄', '🌙', '🕌', '🇳🇬', '❤️', '🎉', '📣', '🙏', '🛍️'];
const AUDIENCES = [
    { key: 'all', label: 'Everyone' },
    { key: 'clients', label: 'Customers only' },
    { key: 'vendors', label: 'Vendors only' },
];
const DURATIONS = [1, 2, 3, 7];
const DAY = 24 * 60 * 60 * 1000;
const STATE_LABEL: Record<string, string> = { showing: 'Showing now', scheduled: 'Scheduled', ended: 'Ended' };

const when = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export default function AdminAnnouncementsScreen() {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const user = useAuthStore(s => s.user);
    const composer = useMediaComposer();

    const [list, setList] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const [emoji, setEmoji] = useState('🎆');
    const [title, setTitle] = useState('');
    const [message, setMessage] = useState('');
    const [buttonText, setButtonText] = useState('OK');
    const [imageUri, setImageUri] = useState('');
    const [audience, setAudience] = useState('all');
    const [start, setStart] = useState(new Date());
    const [days, setDays] = useState(2);
    const [iosPicker, setIosPicker] = useState(false);
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        try { setList((await announcementAPI.list()).data?.announcements || []); }
        catch (e: any) { toast.error(e?.response?.data?.error || 'Could not load'); }
        finally { setLoading(false); setRefreshing(false); }
    }, []);
    useEffect(() => { load(); }, [load]);

    const applyTemplate = (t: typeof TEMPLATES[number]) => {
        setEmoji(t.emoji); setTitle(t.title); setMessage(t.message); setButtonText(t.buttonText);
    };

    const pickStart = () => {
        if (Platform.OS === 'android') {
            DateTimePickerAndroid.open({
                value: start, mode: 'date', minimumDate: new Date(),
                onChange: (ev, date) => {
                    if (ev.type !== 'set' || !date) return;
                    DateTimePickerAndroid.open({
                        value: date, mode: 'time', is24Hour: false,
                        onChange: (ev2, time) => {
                            if (ev2.type !== 'set' || !time) return;
                            const d = new Date(date); d.setHours(time.getHours(), time.getMinutes(), 0, 0);
                            setStart(d);
                        },
                    });
                },
            });
        } else setIosPicker(true);
    };

    const end = new Date(start.getTime() + days * DAY);
    const ready = title.trim().length >= 2 && message.trim().length >= 2;

    const publish = () => confirmAction(
        'Publish announcement?',
        `It will pop up once for ${AUDIENCES.find(a => a.key === audience)?.label.toLowerCase()} who open the app between ${when(start.toISOString())} and ${when(end.toISOString())}.`,
        async () => {
            setSaving(true);
            try {
                const imageUrl = imageUri ? await uploadImageViaBackend(imageUri, 'banner', user?.uid) : undefined;
                await announcementAPI.create({
                    emoji, title: title.trim(), message: message.trim(), buttonText: buttonText.trim() || 'OK',
                    imageUrl, audience, startAt: start.toISOString(), endAt: end.toISOString(),
                });
                toast.success('Announcement published');
                setTitle(''); setMessage(''); setImageUri(''); setButtonText('OK'); setStart(new Date());
                load();
            } catch (e: any) {
                toast.error(e?.response?.data?.error || e?.message || 'Could not publish');
            } finally { setSaving(false); }
        },
        'Publish',
    );

    const endNow = (a: any) => confirmAction('Stop showing it?', 'People who have not seen it yet will no longer see it.', async () => {
        try { await announcementAPI.end(a.id); toast.success('Ended'); load(); }
        catch (e: any) { toast.error(e?.response?.data?.error || 'Could not end'); }
    }, 'Stop');

    if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;

    return (
        <KeyboardScroll
            style={styles.container}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} colors={[colors.primary]} tintColor={colors.primary} />}
        >
            <Text style={styles.intro}>Pops up once on each phone when the app is opened, like the Terms agreement, but people just tap the button to close it.</Text>

            <Text style={styles.label}>Start from a template</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {TEMPLATES.map(t => (
                    <TouchableOpacity key={t.title} style={styles.chip} onPress={() => applyTemplate(t)}>
                        <Text style={styles.chipText}>{t.emoji} {t.title.replace('!', '')}</Text>
                    </TouchableOpacity>
                ))}
            </ScrollView>

            <Text style={styles.label}>Picture</Text>
            <View style={styles.row}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ flex: 1 }}>
                    {EMOJIS.map(e => (
                        <TouchableOpacity key={e} style={[styles.emojiBtn, !imageUri && emoji === e && styles.emojiOn]} onPress={() => { setEmoji(e); setImageUri(''); }}>
                            <Text style={{ fontSize: 22 }}>{e}</Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>
            </View>
            <TouchableOpacity onPress={() => composer.choosePhoto('Announcement picture', 16 / 9, uri => setImageUri(uri))}>
                <Text style={styles.link}>{imageUri ? 'Change photo' : 'Or use a photo instead (16:9)'}</Text>
            </TouchableOpacity>
            {imageUri ? <TouchableOpacity onPress={() => setImageUri('')}><Text style={[styles.link, { color: colors.error }]}>Remove photo</Text></TouchableOpacity> : null}

            <Text style={styles.label}>Title</Text>
            <TextInput style={styles.input} value={title} onChangeText={setTitle} maxLength={80} placeholder="e.g. Happy New Year!" placeholderTextColor={colors.textTertiary} />
            <Text style={styles.label}>Message</Text>
            <TextInput style={[styles.input, { minHeight: 100, textAlignVertical: 'top' }]} value={message} onChangeText={setMessage} maxLength={600} multiline
                placeholder="Your message to everyone" placeholderTextColor={colors.textTertiary} />
            <Text style={styles.muted}>{message.length}/600</Text>
            <Text style={styles.label}>Button text</Text>
            <TextInput style={styles.input} value={buttonText} onChangeText={setButtonText} maxLength={30} placeholder="OK" placeholderTextColor={colors.textTertiary} />

            <Text style={styles.label}>Who sees it?</Text>
            <View style={styles.wrap}>
                {AUDIENCES.map(a => (
                    <TouchableOpacity key={a.key} style={[styles.chip, audience === a.key && styles.chipOn]} onPress={() => setAudience(a.key)}>
                        <Text style={[styles.chipText, audience === a.key && styles.chipTextOn]}>{a.label}</Text>
                    </TouchableOpacity>
                ))}
            </View>

            <Text style={styles.label}>When</Text>
            <View style={styles.wrap}>
                <TouchableOpacity style={styles.chip} onPress={pickStart}>
                    <Ionicons name="calendar-outline" size={14} color={colors.textPrimary} />
                    <Text style={styles.chipText}> From {when(start.toISOString())}</Text>
                </TouchableOpacity>
                {DURATIONS.map(d => (
                    <TouchableOpacity key={d} style={[styles.chip, days === d && styles.chipOn]} onPress={() => setDays(d)}>
                        <Text style={[styles.chipText, days === d && styles.chipTextOn]}>{d} day{d > 1 ? 's' : ''}</Text>
                    </TouchableOpacity>
                ))}
            </View>
            <Text style={styles.muted}>Shows until {when(end.toISOString())}. Someone who opens the app in that time sees it once.</Text>
            {iosPicker ? (
                <DateTimePicker value={start} mode="datetime" display="inline" minimumDate={new Date()}
                    onChange={(_e, d) => { setIosPicker(false); if (d) setStart(d); }} />
            ) : null}

            <Text style={styles.label}>Preview</Text>
            <View style={styles.preview}>
                {imageUri ? <Image source={{ uri: imageUri }} style={styles.previewImg} resizeMode="cover" />
                    : emoji ? <Text style={styles.previewEmoji}>{emoji}</Text> : null}
                <View style={{ padding: SPACING.md, gap: 6 }}>
                    <Text style={styles.previewTitle}>{title || 'Title'}</Text>
                    <Text style={styles.previewMsg}>{message || 'Your message'}</Text>
                    <Text style={styles.from}>From the Pointer team</Text>
                    <View style={styles.previewBtn}><Text style={styles.btnText}>{buttonText || 'OK'}</Text></View>
                </View>
            </View>

            <TouchableOpacity style={[styles.publish, (!ready || saving) && { opacity: 0.5 }]} disabled={!ready || saving} onPress={publish}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Publish</Text>}
            </TouchableOpacity>

            <Text style={[styles.label, { marginTop: SPACING.lg }]}>Announcements</Text>
            {!list.length ? <Text style={styles.muted}>None yet.</Text> : null}
            {list.map(a => (
                <View key={a.id} style={styles.card}>
                    <View style={styles.rowBetween}>
                        <Text style={styles.cardTitle} numberOfLines={1}>{a.emoji} {a.title}</Text>
                        <Text style={[styles.pill, { color: a.state === 'showing' ? colors.success : a.state === 'scheduled' ? colors.info : colors.textTertiary }]}>{STATE_LABEL[a.state]}</Text>
                    </View>
                    <Text style={styles.muted} numberOfLines={2}>{a.message}</Text>
                    <Text style={styles.muted}>{AUDIENCES.find(x => x.key === a.audience)?.label} · {when(a.startAt)} – {when(a.endedAt || a.endAt)}</Text>
                    {a.state !== 'ended' ? (
                        <TouchableOpacity onPress={() => endNow(a)}><Text style={[styles.link, { color: colors.error }]}>Stop showing it</Text></TouchableOpacity>
                    ) : null}
                </View>
            ))}
            {composer.editor}
        </KeyboardScroll>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 60, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
    intro: { fontSize: 13, color: colors.textSecondary, lineHeight: 19 },
    label: { fontSize: 13, fontWeight: '900', color: colors.textPrimary, marginTop: SPACING.sm },
    muted: { fontSize: 12, color: colors.textSecondary },
    link: { fontSize: 13, fontWeight: '800', color: colors.primary },
    input: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 10, color: colors.textPrimary, backgroundColor: colors.surface },
    row: { flexDirection: 'row', alignItems: 'center' },
    rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
    chipTextOn: { color: '#fff' },
    emojiBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    emojiOn: { borderColor: colors.primary, borderWidth: 2 },
    preview: { borderRadius: 18, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    previewImg: { width: '100%', aspectRatio: 16 / 9 },
    previewEmoji: { fontSize: 48, textAlign: 'center', marginTop: SPACING.md },
    previewTitle: { fontSize: FONT_SIZES.lg, fontWeight: '900', color: colors.textPrimary, textAlign: 'center' },
    previewMsg: { fontSize: 14, color: colors.textPrimary, textAlign: 'center', lineHeight: 20 },
    from: { fontSize: 12, color: colors.textSecondary, textAlign: 'center' },
    previewBtn: { marginTop: 6, minHeight: 42, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    publish: { minHeight: 50, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginTop: SPACING.md },
    btnText: { color: '#fff', fontWeight: '900', fontSize: 15 },
    card: { borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: SPACING.sm, gap: 4 },
    cardTitle: { flex: 1, fontSize: 15, fontWeight: '800', color: colors.textPrimary },
    pill: { fontSize: 11, fontWeight: '900' },
});
