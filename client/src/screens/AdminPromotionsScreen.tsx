import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    TouchableOpacity,
    ActivityIndicator,
    TextInput,
    RefreshControl,
    Modal,
    Platform,
    Share,
} from 'react-native';
import { KeyboardAvoidingView, KeyboardScroll } from '../components/Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import DateTimePicker, { DateTimePickerAndroid } from '../components/DateTimePickerCompat';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from '../components/CachedImage';
import CategoryPickerModal from '../components/CategoryPickerModal';
import { useTheme } from '../context/ThemeContext';
import { promotionAPI, vendorAPI, postAPI, eventAPI, listingAPI, communityAPI } from '../services/api';
import { useAuthStore } from '../store/authStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../utils/alert';
import { uploadImageViaBackend } from '../utils/backendUpload';
import { useMediaComposer } from '../hooks/useMediaComposer';
import { SPACING, FONT_SIZES, CONTENT_MAX_WIDTH } from '../constants/theme';

/**
 * Admin: paid promotions (sponsored posts and videos, top of Explore, featured vendors and events,
 * banners). Create one, confirm the payment (bank transfer or complimentary) and it runs between its
 * dates. Payments only ever go to Pointer.
 */

type State = 'live' | 'scheduled' | 'awaiting_payment' | 'paused' | 'ended' | 'cancelled' | 'all';
const FILTERS: { key: State; label: string }[] = [
    { key: 'live', label: 'Live' },
    { key: 'scheduled', label: 'Scheduled' },
    { key: 'awaiting_payment', label: 'Awaiting payment' },
    { key: 'paused', label: 'Paused' },
    { key: 'ended', label: 'Ended' },
    { key: 'cancelled', label: 'Cancelled' },
    { key: 'all', label: 'All' },
];
const STATE_LABEL: Record<string, string> = {
    live: 'Live', scheduled: 'Scheduled', awaiting_payment: 'Awaiting payment', paused: 'Paused', ended: 'Ended', cancelled: 'Cancelled',
};

export type PromoType = 'post' | 'showcase' | 'vendor' | 'banner' | 'event' | 'listing' | 'community';
const TYPES: { key: PromoType; label: string; icon: any }[] = [
    { key: 'post', label: 'Post', icon: 'images-outline' },
    { key: 'showcase', label: 'Showcase video', icon: 'play-circle-outline' },
    { key: 'vendor', label: 'Vendor', icon: 'storefront-outline' },
    { key: 'banner', label: 'Banner', icon: 'image-outline' },
    { key: 'event', label: 'Event', icon: 'calendar-outline' },
    { key: 'listing', label: 'Home', icon: 'home-outline' },
    { key: 'community', label: 'Community', icon: 'people-circle-outline' },
];
const TYPE_LABEL: Record<string, string> = Object.fromEntries(TYPES.map(t => [t.key, t.label]));
const DURATIONS = [7, 14, 30];
const DAY = 24 * 60 * 60 * 1000;

const naira = (n: number) => `₦${Math.round(Number(n) || 0).toLocaleString('en-NG')}`;
const shortDate = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
/** A short report to send to the vendor (WhatsApp, email, …). */
function reportText(p: any) {
    const seen = Number(p.impressions) || 0, taps = Number(p.taps) || 0;
    const rate = seen ? `${((taps / seen) * 100).toFixed(1)}%` : '0%';
    const days = Object.entries(p.daily || {}).sort(([a], [b]) => a.localeCompare(b))
        .map(([d, v]: any) => `${d}: ${v.seen || 0} views, ${v.taps || 0} taps`);
    return [
        `Pointer promotion report`,
        `${p.placementLabel}${p.category ? ` (${p.category})` : ''}`,
        p.target?.title ? `Promoted: ${p.target.title}` : null,
        p.vendorName ? `For: ${p.vendorName}` : null,
        `Dates: ${shortDate(p.startAt)} – ${shortDate(p.endAt)}`,
        ``,
        `Views: ${seen.toLocaleString('en-NG')}`,
        `Taps: ${taps.toLocaleString('en-NG')}`,
        `Tap rate: ${rate}`,
        ...(days.length ? ['', 'By day:', ...days] : []),
        ``,
        `Views and taps are counted once per person per app visit.`,
    ].filter(x => x !== null).join('\n');
}

const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

/** Rate-card price for a number of days (7-day and 30-day prices, in between pro rata). */
function suggestedPrice(prices: { days7: number; days30: number } | undefined, days: number) {
    if (!prices) return 0;
    if (days <= 7) return prices.days7;
    if (days === 30) return prices.days30;
    return Math.round((prices.days30 / 30) * days / 100) * 100;
}

export default function AdminPromotionsScreen({ navigation, route }: any) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [filter, setFilter] = useState<State>('live');
    const [items, setItems] = useState<any[]>([]);
    const [all, setAll] = useState<any[]>([]);
    const [meta, setMeta] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [paying, setPaying] = useState<any | null>(null);
    const [cancelling, setCancelling] = useState<any | null>(null);
    const [openLog, setOpenLog] = useState<string | null>(null);
    const [section, setSection] = useState<'promotions' | 'requests' | 'push'>('promotions');
    // Opened from a "New promotion request" notification: show the Requests tab
    useEffect(() => {
        const t = route?.params?.tab;
        if (t === 'requests' || t === 'promotions' || t === 'push') setSection(t);
    }, [route?.params?.tab]);

    const load = useCallback(async () => {
        try {
            const [m, list] = await Promise.all([promotionAPI.meta(), promotionAPI.list('all')]);
            setMeta(m.data);
            setAll(list.data?.promotions || []);
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not load promotions');
        } finally { setLoading(false); setRefreshing(false); }
    }, []);
    useFocusEffect(useCallback(() => { load(); }, [load]));
    useEffect(() => { setItems(filter === 'all' ? all : all.filter(p => p.state === filter)); }, [all, filter]);

    useEffect(() => {
        navigation?.setOptions?.({
            headerRight: () => (
                <TouchableOpacity onPress={() => setCreating(true)} style={{ paddingHorizontal: 12 }} accessibilityRole="button" accessibilityLabel="New promotion">
                    <Ionicons name="add-circle-outline" size={26} color="#fff" />
                </TouchableOpacity>
            ),
        });
    }, [navigation]);

    const counts = useMemo(() => {
        const c: Record<string, number> = {};
        for (const p of all) c[p.state] = (c[p.state] || 0) + 1;
        return c;
    }, [all]);

    /** Places in use right now, per placement (live ones), against the limit. */
    const slots = useMemo(() => (meta?.placements || []).map((pl: any) => {
        const live = all.filter(p => p.placement === pl.key && p.state === 'live');
        const scheduled = all.filter(p => p.placement === pl.key && p.state === 'scheduled').length;
        return { ...pl, used: live.length, scheduled };
    }), [meta, all]);

    const act = async (id: string, fn: () => Promise<any>, done: string) => {
        setBusy(id);
        try { await fn(); toast.success(done); await load(); }
        catch (e: any) { toast.error(e?.response?.data?.error || 'Could not save'); }
        finally { setBusy(null); }
    };

    const extend = (p: any, days: number) => act(p.id, () => promotionAPI.update(p.id, { endAt: new Date(new Date(p.endAt).getTime() + days * DAY).toISOString() }), `Extended by ${days} days`);

    if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;

    const sectionSwitch = (
        <View style={styles.segment}>
            {([['promotions', 'Promotions'], ['requests', 'Requests'], ['push', 'Push campaigns']] as const).map(([key, label]) => (
                <TouchableOpacity key={key} style={[styles.segmentBtn, section === key && styles.segmentOn]} onPress={() => setSection(key)} accessibilityRole="tab">
                    <Text style={[styles.chipText, section === key && styles.chipTextOn]}>{label}</Text>
                </TouchableOpacity>
            ))}
        </View>
    );

    if (section === 'requests') {
        return (
            <View style={styles.container}>
                <PromotionRequests header={sectionSwitch} onAccepted={(promo) => { setSection('promotions'); setFilter('awaiting_payment'); load(); if (promo) setPaying(promo); }} />
            </View>
        );
    }

    if (section === 'push') {
        return (
            <View style={styles.container}>
                <PushCampaigns header={sectionSwitch} />
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <KeyboardScroll
                contentContainerStyle={styles.content}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} colors={[colors.primary]} tintColor={colors.primary} />}
            >
                {sectionSwitch}
                {meta && !meta.enabled ? (
                    <View style={styles.notice}>
                        <Ionicons name="eye-off-outline" size={18} color={colors.textPrimary} />
                        <Text style={styles.noticeText}>
                            Promotions are switched off, so users don't see them yet. You can set them up now; they show once switched on.
                        </Text>
                    </View>
                ) : null}

                <TouchableOpacity style={styles.newBtn} onPress={() => setCreating(true)} accessibilityRole="button">
                    <Ionicons name="add" size={20} color="#fff" />
                    <Text style={styles.btnText}>New promotion</Text>
                </TouchableOpacity>

                <Text style={styles.section}>Places in use now</Text>
                <View style={styles.slotGrid}>
                    {slots.map((s: any) => (
                        <View key={s.key} style={styles.slot}>
                            <Text style={styles.slotLabel} numberOfLines={2}>{s.label}</Text>
                            <Text style={[styles.slotCount, s.used >= s.limit && { color: colors.error }]}>
                                {s.used} / {s.limit}{s.perCategory ? ' per category' : ''}
                            </Text>
                            {s.scheduled ? <Text style={styles.muted}>{s.scheduled} scheduled</Text> : null}
                        </View>
                    ))}
                </View>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
                    {FILTERS.map(f => (
                        <TouchableOpacity key={f.key} style={[styles.chip, filter === f.key && styles.chipOn]} onPress={() => setFilter(f.key)}>
                            <Text style={[styles.chipText, filter === f.key && styles.chipTextOn]}>
                                {f.label}{f.key !== 'all' && counts[f.key] ? ` (${counts[f.key]})` : ''}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>

                {!items.length ? (
                    <View style={styles.empty}>
                        <Ionicons name="megaphone-outline" size={44} color={colors.textTertiary} />
                        <Text style={styles.muted}>Nothing here.</Text>
                    </View>
                ) : null}

                {items.map(p => (
                    <View key={p.id} style={styles.card}>
                        <View style={styles.cardRow}>
                            {p.target?.image ? <Image source={{ uri: p.target.image }} style={styles.thumb} resizeMode="cover" />
                                : <View style={[styles.thumb, styles.thumbEmpty]}><Ionicons name="megaphone-outline" size={22} color={colors.textTertiary} /></View>}
                            <View style={{ flex: 1, gap: 2 }}>
                                <View style={styles.rowBetween}>
                                    <Text style={styles.placement} numberOfLines={1}>{p.placementLabel}{p.category ? ` · ${p.category}` : ''}</Text>
                                    <Text style={[styles.pill, pillStyle(p.state, colors)]}>{STATE_LABEL[p.state] || p.state}</Text>
                                </View>
                                <Text style={styles.title} numberOfLines={2}>
                                    {p.target ? (p.target.title || '(no caption)') : 'The promoted item was deleted'}
                                </Text>
                                {p.vendorName ? <Text style={styles.muted}>For {p.vendorName}</Text> : null}
                                <Text style={styles.muted}>{shortDate(p.startAt)} – {shortDate(p.endAt)}</Text>
                                <Text style={styles.muted}>
                                    {p.payment ? (p.payment.method === 'complimentary' ? 'Complimentary' : `Paid ${naira(p.payment.amountNaira)} · ${p.payment.reference || ''}`) : `Price ${naira(p.price)} · not paid yet`}
                                </Text>
                                {p.state !== 'awaiting_payment' && p.state !== 'cancelled' ? (
                                    <Text style={styles.stats}>
                                        {(Number(p.impressions) || 0).toLocaleString('en-NG')} views · {(Number(p.taps) || 0).toLocaleString('en-NG')} taps
                                        {p.impressions ? ` · ${((Number(p.taps) || 0) / Number(p.impressions) * 100).toFixed(1)}% tap rate` : ''}
                                    </Text>
                                ) : null}
                                {p.notes ? <Text style={styles.notes} numberOfLines={3}>{p.notes}</Text> : null}
                            </View>
                        </View>

                        <View style={styles.actions}>
                            {p.state === 'awaiting_payment' ? (
                                <>
                                    <Action label="Confirm payment" icon="checkmark-circle-outline" color={colors.success} onPress={() => setPaying(p)} styles={styles} />
                                    <Action label="Cancel" icon="close-circle-outline" color={colors.error} onPress={() => setCancelling(p)} styles={styles} />
                                </>
                            ) : null}
                            {p.state === 'live' || p.state === 'scheduled' ? (
                                <>
                                    <Action label="Pause" icon="pause-circle-outline" onPress={() => act(p.id, () => promotionAPI.pause(p.id), 'Paused')} styles={styles} busy={busy === p.id} />
                                    <Action label="+7 days" icon="time-outline" onPress={() => extend(p, 7)} styles={styles} />
                                    <Action label="End now" icon="stop-circle-outline" color={colors.error}
                                        onPress={() => confirmAction('End promotion', 'Stop showing this promotion now?', () => act(p.id, () => promotionAPI.end(p.id), 'Ended'), 'End now')} styles={styles} />
                                </>
                            ) : null}
                            {p.state === 'paused' ? (
                                <>
                                    <Action label="Resume" icon="play-circle-outline" color={colors.success} onPress={() => act(p.id, () => promotionAPI.resume(p.id), 'Resumed')} styles={styles} busy={busy === p.id} />
                                    <Action label="End now" icon="stop-circle-outline" color={colors.error} onPress={() => act(p.id, () => promotionAPI.end(p.id), 'Ended')} styles={styles} />
                                </>
                            ) : null}
                            {['live', 'paused', 'ended'].includes(p.state) ? (
                                <Action label="Share report" icon="share-outline" onPress={() => Share.share({ message: reportText(p) }).catch(() => {})} styles={styles} />
                            ) : null}
                            <Action label={openLog === p.id ? 'Hide history' : 'History'} icon="list-outline" onPress={() => setOpenLog(openLog === p.id ? null : p.id)} styles={styles} />
                        </View>

                        {openLog === p.id ? (
                            <View style={styles.log}>
                                {(p.log || []).slice().reverse().map((l: any, i: number) => (
                                    <Text key={i} style={styles.muted}>{shortDate(l.at)} · {l.action}{l.note ? ` (${l.note})` : ''}</Text>
                                ))}
                                {p.cancelReason ? <Text style={styles.muted}>Reason: {p.cancelReason}</Text> : null}
                            </View>
                        ) : null}
                    </View>
                ))}
            </KeyboardScroll>

            {creating && meta ? (
                <CreatePromotion meta={meta} onClose={() => setCreating(false)}
                    onCreated={(p) => { setCreating(false); setFilter('awaiting_payment'); load(); setPaying(p); }} />
            ) : null}
            {paying ? <ConfirmPayment promo={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); setFilter('all'); load(); }} /> : null}
            {cancelling ? <CancelPromotion promo={cancelling} onClose={() => setCancelling(null)} onDone={() => { setCancelling(null); load(); }} /> : null}
        </View>
    );
}

function Action({ label, icon, onPress, color, busy, styles }: any) {
    const { colors } = useTheme();
    return (
        <TouchableOpacity style={styles.action} onPress={onPress} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name={icon} size={16} color={color || colors.textPrimary} />}
            <Text style={[styles.actionText, color && { color }]}>{label}</Text>
        </TouchableOpacity>
    );
}

function pillStyle(state: string, colors: any) {
    const c = state === 'live' ? colors.success : state === 'awaiting_payment' ? colors.warning
        : state === 'scheduled' ? colors.info : state === 'cancelled' ? colors.error : colors.textTertiary;
    return { color: c, borderColor: c };
}

// ------------------------------------------------------------------ create

export interface PromoteTarget { id: string; title: string; image?: string | null }
export type PromoteType = PromoType;

function CreatePromotion({ meta, onClose, onCreated, initial }: {
    meta: any; onClose: () => void; onCreated: (p: any) => void;
    /** "Promote this" from an item: the kind and the item are fixed */
    initial?: { type: PromoType; target: PromoteTarget };
}) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const insets = useSafeAreaInsets();
    const user = useAuthStore(s => s.user);
    const composer = useMediaComposer();

    const [type, setType] = useState<PromoType>(initial?.type || 'post');
    const placements = (meta.placements || []).filter((pl: any) => pl.types.includes(type));
    const [placement, setPlacement] = useState<string>(placements[0]?.key || 'feed');
    const pl = (meta.placements || []).find((x: any) => x.key === placement);

    const [vendor, setVendor] = useState<any>(null);     // the vendor this is for (and the target for "vendor")
    const [target, setTarget] = useState<any>(initial?.target || null);     // post, event, home or community
    const [category, setCategory] = useState('');
    const [showCategories, setShowCategories] = useState(false);
    const [title, setTitle] = useState('');
    const [bannerUri, setBannerUri] = useState('');
    const [linkVendor, setLinkVendor] = useState(true);

    const [start, setStart] = useState(startOfDay(new Date()));
    const [days, setDays] = useState(7);
    const [iosPicker, setIosPicker] = useState(false);
    const [price, setPrice] = useState('');
    const [priceTouched, setPriceTouched] = useState(false);
    const [notes, setNotes] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => { setPlacement(placements[0]?.key || ''); if (!initial) setTarget(null); }, [type]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (!priceTouched) setPrice(String(suggestedPrice(pl?.prices, days))); }, [pl, days, priceTouched]);

    const end = new Date(start.getTime() + days * DAY);

    const pickStart = () => {
        if (Platform.OS === 'android') {
            DateTimePickerAndroid.open({
                value: start, mode: 'date', minimumDate: startOfDay(new Date()),
                onChange: (ev, d) => { if (ev.type === 'set' && d) setStart(startOfDay(d)); },
            });
        } else setIosPicker(true);
    };

    const ready = (() => {
        if (!placement || !start) return false;
        if (type === 'banner') return Boolean(title.trim() && bannerUri && (placement !== 'category_banner' || category));
        if (type === 'vendor') return Boolean(vendor);
        return Boolean(target);
    })();

    const save = async () => {
        setSaving(true);
        try {
            const body: any = {
                type, placement, category: category || undefined,
                startAt: start.toISOString(), endAt: end.toISOString(),
                price: Number(price) || 0, notes: notes.trim(),
            };
            if (type === 'vendor') body.targetId = vendor.id || vendor.uid;
            else if (type !== 'banner') body.targetId = target.id;
            if (type === 'banner') {
                body.title = title.trim();
                body.imageUrl = await uploadImageViaBackend(bannerUri, 'banner', user?.uid);
                if (vendor) body.vendorId = vendor.id || vendor.uid;
                body.link = vendor && linkVendor ? { kind: 'vendor', id: vendor.id || vendor.uid } : { kind: 'none' };
            }
            const res = await promotionAPI.create(body);
            toast.success('Promotion created');
            onCreated(res.data.promotion);
        } catch (e: any) {
            toast.error(e?.response?.data?.error || e?.message || 'Could not create');
        } finally { setSaving(false); }
    };

    return (
        <Modal visible animationType="slide" onRequestClose={onClose}>
            <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={[styles.modalHeader, { paddingTop: insets.top + 8 }]}>
                    <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={26} color={colors.textPrimary} /></TouchableOpacity>
                    <Text style={styles.modalTitle}>New promotion</Text>
                    <View style={{ width: 26 }} />
                </View>
                <KeyboardScroll contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled">
                    {initial ? (
                        <>
                            <Text style={styles.label}>Promoting this {TYPE_LABEL[initial.type]?.toLowerCase() || 'item'}</Text>
                            <View style={styles.picked}>
                                {initial.target.image ? <Image source={{ uri: initial.target.image }} style={styles.avatar} /> : <View style={[styles.avatar, styles.thumbEmpty]} />}
                                <Text style={[styles.title, { flex: 1 }]} numberOfLines={2}>{initial.target.title || '(no caption)'}</Text>
                            </View>
                        </>
                    ) : (
                        <>
                            <Text style={styles.label}>1. What is being promoted?</Text>
                            <View style={styles.wrap}>
                                {TYPES.map(t => (
                                    <TouchableOpacity key={t.key} style={[styles.chip, type === t.key && styles.chipOn]} onPress={() => setType(t.key)}>
                                        <Ionicons name={t.icon} size={14} color={type === t.key ? '#fff' : colors.textPrimary} />
                                        <Text style={[styles.chipText, type === t.key && styles.chipTextOn]}> {t.label}</Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </>
                    )}

                    {placements.length > 1 ? (
                        <>
                            <Text style={styles.label}>2. Where should it appear?</Text>
                            <View style={styles.wrap}>
                                {placements.map((x: any) => (
                                    <TouchableOpacity key={x.key} style={[styles.chip, placement === x.key && styles.chipOn]} onPress={() => setPlacement(x.key)}>
                                        <Text style={[styles.chipText, placement === x.key && styles.chipTextOn]}>{x.label}</Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </>
                    ) : <Text style={styles.muted}>Appears in: {pl?.label}</Text>}

                    {initial ? null : type === 'event' ? (
                        <EventPicker selected={target} onSelect={setTarget} />
                    ) : type === 'listing' ? (
                        <SearchPicker label="Home" placeholder="Search available homes" selected={target} onSelect={setTarget}
                            search={async q => ((await listingAPI.list({ q: q || undefined })).data?.listings || []).slice(0, 15)
                                .map((l: any) => ({ id: l.id, title: l.title, image: l.photos?.[0] || null, sub: [l.area, l.state].filter(Boolean).join(', ') }))} />
                    ) : type === 'community' ? (
                        <SearchPicker label="Community" placeholder="Search verified communities" selected={target} onSelect={setTarget}
                            search={async q => ((await communityAPI.list({ q: q || undefined })).data?.communities || [])
                                .filter((c: any) => c.isVerified).slice(0, 15)
                                .map((c: any) => ({ id: c.id, title: c.name, image: c.image || null, sub: `${c.category} · ${c.memberCount} members` }))} />
                    ) : (
                        <>
                            <Text style={styles.label}>{type === 'banner' ? 'Vendor this banner is for (optional)' : 'Vendor'}</Text>
                            <VendorPicker selected={vendor} onSelect={(v: any) => { setVendor(v); setTarget(null); }} />
                        </>
                    )}

                    {!initial && (type === 'post' || type === 'showcase') && vendor ? (
                        <PostPicker vendorId={vendor.id || vendor.uid} videosOnly={type === 'showcase'} selected={target} onSelect={setTarget} />
                    ) : null}

                    {type === 'banner' ? (
                        <>
                            <Text style={styles.label}>Banner picture</Text>
                            <TouchableOpacity style={styles.bannerBox} onPress={() => composer.choosePhoto('Banner', 2, uri => setBannerUri(uri))}>
                                {bannerUri ? <Image source={{ uri: bannerUri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                                    : <><Ionicons name="image-outline" size={28} color={colors.textTertiary} /><Text style={styles.muted}>Choose a picture (2:1)</Text></>}
                            </TouchableOpacity>
                            <Text style={styles.label}>Title</Text>
                            <TextInput style={styles.input} value={title} onChangeText={setTitle} maxLength={80} placeholder="e.g. 20% off this weekend" placeholderTextColor={colors.textTertiary} />
                            {vendor ? (
                                <TouchableOpacity style={styles.checkRow} onPress={() => setLinkVendor(!linkVendor)}>
                                    <Ionicons name={linkVendor ? 'checkbox' : 'square-outline'} size={20} color={colors.primary} />
                                    <Text style={styles.chipText}>Tapping the banner opens {vendor.businessName}</Text>
                                </TouchableOpacity>
                            ) : null}
                        </>
                    ) : null}

                    {pl?.perCategory ? (
                        <>
                            <Text style={styles.label}>Category{placement === 'category_banner' ? '' : ' (optional: leave empty for all of Explore)'}</Text>
                            <TouchableOpacity style={styles.input} onPress={() => setShowCategories(true)}>
                                <Text style={{ color: category ? colors.textPrimary : colors.textTertiary }}>{category || 'Choose a category'}</Text>
                            </TouchableOpacity>
                            {category && placement !== 'category_banner' ? <TouchableOpacity onPress={() => setCategory('')}><Text style={styles.link}>Clear category</Text></TouchableOpacity> : null}
                        </>
                    ) : null}

                    <Text style={styles.label}>Dates</Text>
                    <View style={styles.wrap}>
                        <TouchableOpacity style={styles.chip} onPress={pickStart}>
                            <Ionicons name="calendar-outline" size={14} color={colors.textPrimary} />
                            <Text style={styles.chipText}> Starts {shortDate(start.toISOString())}</Text>
                        </TouchableOpacity>
                        {DURATIONS.map(d => (
                            <TouchableOpacity key={d} style={[styles.chip, days === d && styles.chipOn]} onPress={() => setDays(d)}>
                                <Text style={[styles.chipText, days === d && styles.chipTextOn]}>{d} days</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                    <Text style={styles.muted}>Runs until {shortDate(end.toISOString())}</Text>
                    {iosPicker ? (
                        <DateTimePicker value={start} mode="date" display="inline" minimumDate={startOfDay(new Date())}
                            onChange={(_e, d) => { setIosPicker(false); if (d) setStart(startOfDay(d)); }} />
                    ) : null}

                    <Text style={styles.label}>Price (₦)</Text>
                    <TextInput style={styles.input} value={price} keyboardType="number-pad" maxLength={9}
                        onChangeText={t => { setPriceTouched(true); setPrice(t.replace(/[^0-9]/g, '')); }} />
                    <Text style={styles.muted}>Rate card: {naira(pl?.prices?.days7)} for 7 days, {naira(pl?.prices?.days30)} for 30 days</Text>

                    <Text style={styles.label}>Notes (only admins see these)</Text>
                    <TextInput style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]} value={notes} onChangeText={setNotes} multiline maxLength={1000}
                        placeholder="e.g. agreed by phone with the owner" placeholderTextColor={colors.textTertiary} />

                    <TouchableOpacity style={[styles.newBtn, (!ready || saving) && { opacity: 0.5 }]} disabled={!ready || saving} onPress={save}>
                        {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Create (then confirm payment)</Text>}
                    </TouchableOpacity>
                </KeyboardScroll>
                <CategoryPickerModal visible={showCategories} onClose={() => setShowCategories(false)} allowSubcategories={false}
                    title="Category" subtitle="Where this should show" selectedCategory={category}
                    onSelectCategory={(c) => { setCategory(c); setShowCategories(false); }} />
                {composer.editor}
            </KeyboardAvoidingView>
        </Modal>
    );
}

function VendorPicker({ selected, onSelect }: { selected: any; onSelect: (v: any) => void }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [q, setQ] = useState('');
    const [results, setResults] = useState<any[]>([]);
    const [searching, setSearching] = useState(false);

    useEffect(() => {
        if (selected || q.trim().length < 2) { setResults([]); return; }
        const t = setTimeout(async () => {
            setSearching(true);
            try { setResults((await vendorAPI.getAll({ search: q.trim(), limit: 10 })).data?.vendors || []); }
            catch { setResults([]); }
            finally { setSearching(false); }
        }, 350);
        return () => clearTimeout(t);
    }, [q, selected]);

    if (selected) {
        return (
            <View style={styles.picked}>
                {selected.businessImage ? <Image source={{ uri: selected.businessImage }} style={styles.avatar} /> : <View style={[styles.avatar, styles.thumbEmpty]} />}
                <Text style={[styles.title, { flex: 1 }]} numberOfLines={1}>{selected.businessName}</Text>
                <TouchableOpacity onPress={() => onSelect(null)}><Text style={styles.link}>Change</Text></TouchableOpacity>
            </View>
        );
    }
    return (
        <View style={{ gap: 6 }}>
            <TextInput style={styles.input} value={q} onChangeText={setQ} placeholder="Search vendors by name" placeholderTextColor={colors.textTertiary} />
            {searching ? <ActivityIndicator color={colors.primary} /> : null}
            {results.map(v => (
                <TouchableOpacity key={v.id} style={styles.picked} onPress={() => onSelect(v)}>
                    {v.businessImage ? <Image source={{ uri: v.businessImage }} style={styles.avatar} /> : <View style={[styles.avatar, styles.thumbEmpty]} />}
                    <View style={{ flex: 1 }}>
                        <Text style={styles.title} numberOfLines={1}>{v.businessName}</Text>
                        <Text style={styles.muted} numberOfLines={1}>{v.category}</Text>
                    </View>
                </TouchableOpacity>
            ))}
        </View>
    );
}

function PostPicker({ vendorId, videosOnly, selected, onSelect }: { vendorId: string; videosOnly: boolean; selected: any; onSelect: (p: any) => void }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [posts, setPosts] = useState<any[] | null>(null);
    useEffect(() => {
        let live = true;
        postAPI.getVendorPosts(vendorId).then(res => {
            if (!live) return;
            const list = (res.data?.posts || []).filter((p: any) => p.type !== 'community' && p.type !== 'repost' &&
                (videosOnly ? (p.type === 'reel' || p.type === 'showcase') : true));
            setPosts(list);
        }).catch(() => live && setPosts([]));
        return () => { live = false; };
    }, [vendorId, videosOnly]);

    return (
        <View style={{ gap: 6 }}>
            <Text style={styles.label}>{videosOnly ? 'Which video?' : 'Which post?'}</Text>
            {posts === null ? <ActivityIndicator color={colors.primary} /> : null}
            {posts && !posts.length ? <Text style={styles.muted}>This vendor has no {videosOnly ? 'Showcase videos' : 'posts'} yet.</Text> : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {(posts || []).map(p => (
                    <TouchableOpacity key={p.id} onPress={() => onSelect(p)} style={[styles.postTile, selected?.id === p.id && { borderColor: colors.primary, borderWidth: 3 }]}>
                        {p.thumbnailUrl ? <Image source={{ uri: p.thumbnailUrl }} style={{ width: '100%', height: 90 }} resizeMode="cover" /> : <View style={[{ height: 90 }, styles.thumbEmpty]} />}
                        <Text style={[styles.muted, { padding: 4 }]} numberOfLines={2}>{p.caption || '(no caption)'}</Text>
                    </TouchableOpacity>
                ))}
            </ScrollView>
        </View>
    );
}

function EventPicker({ selected, onSelect }: { selected: any; onSelect: (e: any) => void }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [q, setQ] = useState('');
    const [results, setResults] = useState<any[]>([]);
    useEffect(() => {
        if (selected) return;
        const t = setTimeout(async () => {
            try { setResults((await eventAPI.list({ q: q.trim() || undefined, limit: 15 })).data?.events || []); }
            catch { setResults([]); }
        }, 350);
        return () => clearTimeout(t);
    }, [q, selected]);

    return (
        <View style={{ gap: 6 }}>
            <Text style={styles.label}>Event</Text>
            {selected ? (
                <View style={styles.picked}>
                    <Text style={[styles.title, { flex: 1 }]} numberOfLines={2}>{selected.title}</Text>
                    <TouchableOpacity onPress={() => onSelect(null)}><Text style={styles.link}>Change</Text></TouchableOpacity>
                </View>
            ) : (
                <>
                    <TextInput style={styles.input} value={q} onChangeText={setQ} placeholder="Search approved events" placeholderTextColor={colors.textTertiary} />
                    {results.map(e => (
                        <TouchableOpacity key={e.id} style={styles.picked} onPress={() => onSelect(e)}>
                            {e.bannerUrl ? <Image source={{ uri: e.bannerUrl }} style={styles.avatar} /> : <View style={[styles.avatar, styles.thumbEmpty]} />}
                            <View style={{ flex: 1 }}>
                                <Text style={styles.title} numberOfLines={1}>{e.title}</Text>
                                <Text style={styles.muted} numberOfLines={1}>{shortDate(e.startAt)}</Text>
                            </View>
                        </TouchableOpacity>
                    ))}
                </>
            )}
        </View>
    );
}

/** Pick a home or community by searching for it. */
function SearchPicker({ label, placeholder, search, selected, onSelect }: {
    label: string; placeholder: string; selected: any; onSelect: (x: any) => void;
    search: (q: string) => Promise<{ id: string; title: string; image?: string | null; sub?: string }[]>;
}) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [q, setQ] = useState('');
    const [results, setResults] = useState<any[]>([]);
    const searchRef = React.useRef(search);
    searchRef.current = search;
    useEffect(() => {
        if (selected) return;
        const t = setTimeout(async () => {
            try { setResults(await searchRef.current(q.trim())); } catch { setResults([]); }
        }, 350);
        return () => clearTimeout(t);
    }, [q, selected]);

    return (
        <View style={{ gap: 6 }}>
            <Text style={styles.label}>{label}</Text>
            {selected ? (
                <View style={styles.picked}>
                    <Text style={[styles.title, { flex: 1 }]} numberOfLines={2}>{selected.title}</Text>
                    <TouchableOpacity onPress={() => onSelect(null)}><Text style={styles.link}>Change</Text></TouchableOpacity>
                </View>
            ) : (
                <>
                    <TextInput style={styles.input} value={q} onChangeText={setQ} placeholder={placeholder} placeholderTextColor={colors.textTertiary} />
                    {results.map(x => (
                        <TouchableOpacity key={x.id} style={styles.picked} onPress={() => onSelect(x)}>
                            {x.image ? <Image source={{ uri: x.image }} style={styles.avatar} /> : <View style={[styles.avatar, styles.thumbEmpty]} />}
                            <View style={{ flex: 1 }}>
                                <Text style={styles.title} numberOfLines={1}>{x.title}</Text>
                                {x.sub ? <Text style={styles.muted} numberOfLines={1}>{x.sub}</Text> : null}
                            </View>
                        </TouchableOpacity>
                    ))}
                </>
            )}
        </View>
    );
}

/**
 * Admin shortcut: "Promote this" on a post, video, event, home or community opens the new
 * promotion form with the item already chosen. Payment is confirmed later in Promotions.
 */
export function PromoteThis({ type, target, onClose }: { type: PromoType; target: PromoteTarget; onClose: () => void }) {
    const [meta, setMeta] = useState<any>(null);
    useEffect(() => {
        let live = true;
        promotionAPI.meta().then(r => live && setMeta(r.data)).catch((e: any) => {
            toast.error(e?.response?.data?.error || 'Could not open promotions');
            onClose();
        });
        return () => { live = false; };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    if (!meta) return null;
    return (
        <CreatePromotion meta={meta} initial={{ type, target }} onClose={onClose}
            onCreated={() => { toast.success('Promotion created. Confirm the payment in Promotions when it is paid.'); onClose(); }} />
    );
}

// ------------------------------------------------------------------ requests from vendors

function PromotionRequests({ header, onAccepted }: { header: React.ReactNode; onAccepted: (promotion?: any) => void }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [list, setList] = useState<any[] | null>(null);
    const [enabled, setEnabled] = useState(true);
    const [busy, setBusy] = useState<string | null>(null);
    const [declining, setDeclining] = useState<any | null>(null);
    const [reason, setReason] = useState('');

    const load = useCallback(async () => {
        try {
            const res = await promotionAPI.requests('pending');
            setList(res.data?.requests || []);
            setEnabled(Boolean(res.data?.enabled));
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not load requests');
            setList([]);
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const accept = async (r: any) => {
        setBusy(r.id);
        try {
            const res = await promotionAPI.acceptRequest(r.id);
            toast.success('Accepted. Confirm the payment (or choose Complimentary) to start it.');
            onAccepted(res.data?.promotion);
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not accept');
        } finally { setBusy(null); }
    };
    const decline = async () => {
        if (!declining) return;
        setBusy(declining.id);
        try {
            await promotionAPI.declineRequest(declining.id, reason.trim());
            toast.success('Declined. The vendor has been told why.');
            setDeclining(null); setReason('');
            load();
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not decline');
        } finally { setBusy(null); }
    };

    return (
        <KeyboardScroll contentContainerStyle={styles.content}>
            {header}
            {!enabled ? (
                <View style={styles.notice}>
                    <Ionicons name="eye-off-outline" size={18} color={colors.textPrimary} />
                    <Text style={styles.noticeText}>
                        Requests are switched off, so vendors don't see the "Promote this" option yet. You can still promote anything yourself.
                    </Text>
                </View>
            ) : null}
            {list === null ? <ActivityIndicator color={colors.primary} /> : null}
            {list && !list.length ? (
                <View style={styles.empty}>
                    <Ionicons name="mail-open-outline" size={44} color={colors.textTertiary} />
                    <Text style={styles.muted}>No requests waiting.</Text>
                </View>
            ) : null}
            {(list || []).map(r => (
                <View key={r.id} style={styles.card}>
                    <View style={styles.cardRow}>
                        {r.target?.image ? <Image source={{ uri: r.target.image }} style={styles.thumb} resizeMode="cover" />
                            : <View style={[styles.thumb, styles.thumbEmpty]}><Ionicons name="megaphone-outline" size={22} color={colors.textTertiary} /></View>}
                        <View style={{ flex: 1, gap: 2 }}>
                            <Text style={styles.placement} numberOfLines={1}>{TYPE_LABEL[r.type] || r.type} · {r.placementLabel}</Text>
                            <Text style={styles.title} numberOfLines={2}>{r.target ? (r.target.title || '(no caption)') : 'The item was deleted'}</Text>
                            {r.vendorName ? <Text style={styles.muted}>From {r.vendorName}</Text> : null}
                            <Text style={styles.muted}>{r.days} days · rate card {naira(r.suggestedPrice)} · asked {shortDate(r.createdAt)}</Text>
                            {r.note ? <Text style={styles.notes} numberOfLines={3}>"{r.note}"</Text> : null}
                        </View>
                    </View>
                    <View style={styles.actions}>
                        <Action label="Accept" icon="checkmark-circle-outline" color={colors.success} busy={busy === r.id} onPress={() => accept(r)} styles={styles} />
                        <Action label="Decline" icon="close-circle-outline" color={colors.error} onPress={() => { setReason(''); setDeclining(r); }} styles={styles} />
                    </View>
                </View>
            ))}
            {declining ? (
                <Modal visible transparent animationType="fade" onRequestClose={() => setDeclining(null)}>
                    <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                        <View style={styles.sheet}>
                            <Text style={styles.modalTitle}>Decline request</Text>
                            <TextInput style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]} value={reason} onChangeText={setReason} multiline maxLength={300}
                                placeholder="Reason (the vendor will see this)" placeholderTextColor={colors.textTertiary} />
                            <View style={styles.row}>
                                <TouchableOpacity style={[styles.btn, styles.ghost]} onPress={() => setDeclining(null)}><Text style={styles.chipText}>Back</Text></TouchableOpacity>
                                <TouchableOpacity style={[styles.btn, { backgroundColor: colors.error }, (!reason.trim() || busy === declining.id) && { opacity: 0.5 }]}
                                    disabled={!reason.trim() || busy === declining.id} onPress={decline}>
                                    {busy === declining.id ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Decline</Text>}
                                </TouchableOpacity>
                            </View>
                        </View>
                    </KeyboardAvoidingView>
                </Modal>
            ) : null}
        </KeyboardScroll>
    );
}

// ------------------------------------------------------------------ payment / cancel

function ConfirmPayment({ promo, onClose, onDone }: { promo: any; onClose: () => void; onDone: () => void }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [method, setMethod] = useState<'bank_transfer' | 'complimentary'>('bank_transfer');
    const [amount, setAmount] = useState(String(promo.price || ''));
    const [reference, setReference] = useState('');
    const [saving, setSaving] = useState(false);
    const ok = method === 'complimentary' || (Number(amount) > 0 && reference.trim());

    const save = async () => {
        setSaving(true);
        try {
            await promotionAPI.confirmPayment(promo.id, method === 'complimentary' ? { method } : { method, amountNaira: Number(amount), reference: reference.trim() });
            toast.success('Payment confirmed. The promotion will run on its dates.');
            onDone();
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not confirm');
        } finally { setSaving(false); }
    };

    return (
        <Modal visible transparent animationType="fade" onRequestClose={onClose}>
            <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={styles.sheet}>
                    <Text style={styles.modalTitle}>Confirm payment</Text>
                    <Text style={styles.muted}>Only confirm once the money is in Pointer's account. The promotion then runs from {shortDate(promo.startAt)} to {shortDate(promo.endAt)}.</Text>
                    <View style={styles.wrap}>
                        {(['bank_transfer', 'complimentary'] as const).map(m => (
                            <TouchableOpacity key={m} style={[styles.chip, method === m && styles.chipOn]} onPress={() => setMethod(m)}>
                                <Text style={[styles.chipText, method === m && styles.chipTextOn]}>{m === 'bank_transfer' ? 'Bank transfer' : 'Complimentary (free)'}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                    {method === 'bank_transfer' ? (
                        <>
                            <Text style={styles.label}>Amount received (₦)</Text>
                            <TextInput style={styles.input} value={amount} onChangeText={t => setAmount(t.replace(/[^0-9]/g, ''))} keyboardType="number-pad" maxLength={9} />
                            <Text style={styles.label}>Transfer reference or sender name</Text>
                            <TextInput style={styles.input} value={reference} onChangeText={setReference} maxLength={100} placeholder="e.g. GTB 0123 / Ada Okafor" placeholderTextColor={colors.textTertiary} />
                        </>
                    ) : null}
                    <View style={styles.row}>
                        <TouchableOpacity style={[styles.btn, styles.ghost]} onPress={onClose}><Text style={styles.chipText}>Later</Text></TouchableOpacity>
                        <TouchableOpacity style={[styles.btn, { backgroundColor: colors.success }, (!ok || saving) && { opacity: 0.5 }]} disabled={!ok || saving} onPress={save}>
                            {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Confirm</Text>}
                        </TouchableOpacity>
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

function CancelPromotion({ promo, onClose, onDone }: { promo: any; onClose: () => void; onDone: () => void }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);
    const save = async () => {
        setSaving(true);
        try {
            const res = await promotionAPI.cancel(promo.id, reason.trim());
            toast.success(res.data?.refundDue ? 'Cancelled. Remember to refund the vendor.' : 'Cancelled');
            onDone();
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not cancel');
        } finally { setSaving(false); }
    };
    return (
        <Modal visible transparent animationType="fade" onRequestClose={onClose}>
            <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={styles.sheet}>
                    <Text style={styles.modalTitle}>Cancel promotion</Text>
                    <TextInput style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]} value={reason} onChangeText={setReason} multiline maxLength={300}
                        placeholder="Reason (kept in the history)" placeholderTextColor={colors.textTertiary} />
                    <View style={styles.row}>
                        <TouchableOpacity style={[styles.btn, styles.ghost]} onPress={onClose}><Text style={styles.chipText}>Back</Text></TouchableOpacity>
                        <TouchableOpacity style={[styles.btn, { backgroundColor: colors.error }, (!reason.trim() || saving) && { opacity: 0.5 }]} disabled={!reason.trim() || saving} onPress={save}>
                            {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Cancel it</Text>}
                        </TouchableOpacity>
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

// ------------------------------------------------------------------ push campaigns

const AUDIENCES: { key: string; label: string }[] = [
    { key: 'all', label: 'Everyone' },
    { key: 'clients', label: 'Customers only' },
    { key: 'vendors', label: 'Vendors only' },
    { key: 'saved_store', label: 'People who saved a store' },
    { key: 'saved_category', label: 'People who saved stores in a category' },
];

function PushCampaigns({ header }: { header: React.ReactNode }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const [campaigns, setCampaigns] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [composing, setComposing] = useState(false);

    const load = useCallback(async () => {
        try { setCampaigns((await promotionAPI.campaigns()).data?.campaigns || []); }
        catch (e: any) { toast.error(e?.response?.data?.error || 'Could not load campaigns'); }
        finally { setLoading(false); }
    }, []);
    useEffect(() => { load(); }, [load]);

    return (
        <KeyboardScroll contentContainerStyle={styles.content}>
            {header}
            <View style={styles.notice}>
                <Ionicons name="notifications-outline" size={18} color={colors.textPrimary} />
                <Text style={styles.noticeText}>
                    Sent straight away. People who turned off "Promotional notifications" never get one, and nobody gets more than one promotional notification a day.
                </Text>
            </View>
            <TouchableOpacity style={styles.newBtn} onPress={() => setComposing(true)} accessibilityRole="button">
                <Ionicons name="send" size={18} color="#fff" />
                <Text style={styles.btnText}>New push campaign</Text>
            </TouchableOpacity>
            <Text style={styles.section}>Sent</Text>
            {loading ? <ActivityIndicator color={colors.primary} /> : null}
            {!loading && !campaigns.length ? <Text style={styles.muted}>No campaigns yet.</Text> : null}
            {campaigns.map(c => (
                <View key={c.id} style={styles.card}>
                    <Text style={styles.title}>{c.title}</Text>
                    <Text style={styles.desc2}>{c.body}</Text>
                    <Text style={styles.muted}>
                        {shortDate(c.sentAt)} · {AUDIENCES.find(a => a.key === c.audience?.kind)?.label || c.audience?.kind}
                        {c.audience?.category ? ` (${c.audience.category})` : ''}
                    </Text>
                    <Text style={styles.stats}>
                        Sent to {c.counts?.sent ?? 0} of {c.counts?.total ?? 0} · {c.counts?.optedOut ?? 0} turned off · {c.counts?.alreadyToday ?? 0} had one today · {c.counts?.noPhone ?? 0} without notifications
                    </Text>
                    <Text style={styles.muted}>{c.payment?.method === 'complimentary' ? 'Complimentary' : `Paid ${naira(c.payment?.amountNaira)} · ${c.payment?.reference || ''}`}</Text>
                </View>
            ))}
            {composing ? <ComposeCampaign onClose={() => setComposing(false)} onSent={() => { setComposing(false); load(); }} /> : null}
        </KeyboardScroll>
    );
}

function ComposeCampaign({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const insets = useSafeAreaInsets();
    const [title, setTitle] = useState('');
    const [body, setBody] = useState('');
    const [audience, setAudience] = useState('all');
    const [audienceStore, setAudienceStore] = useState<any>(null);
    const [category, setCategory] = useState('');
    const [showCategories, setShowCategories] = useState(false);
    const [linkStore, setLinkStore] = useState<any>(null);
    const [preview, setPreview] = useState<any>(null);
    const [method, setMethod] = useState<'bank_transfer' | 'complimentary'>('bank_transfer');
    const [amount, setAmount] = useState('');
    const [reference, setReference] = useState('');
    const [sending, setSending] = useState(false);

    const audienceBody = () => ({
        kind: audience,
        ...(audience === 'saved_store' && audienceStore ? { vendorId: audienceStore.id } : {}),
        ...(audience === 'saved_category' && category ? { category } : {}),
    });
    const audienceReady = audience === 'saved_store' ? Boolean(audienceStore) : audience === 'saved_category' ? Boolean(category) : true;
    const vendorId = linkStore?.id || audienceStore?.id;

    useEffect(() => {
        setPreview(null);
        if (!audienceReady) return;
        const t = setTimeout(() => {
            promotionAPI.previewCampaign(audienceBody(), vendorId).then(r => setPreview(r.data)).catch(() => setPreview(null));
        }, 300);
        return () => clearTimeout(t);
    }, [audience, audienceStore, category, linkStore]); // eslint-disable-line react-hooks/exhaustive-deps

    const paid = method === 'complimentary' || (Number(amount) > 0 && reference.trim());
    const ready = title.trim().length >= 3 && body.trim().length >= 5 && audienceReady && paid && (preview?.reach || 0) > 0;

    const send = () => confirmAction(
        'Send now?',
        `This goes to about ${preview?.reach} ${preview?.reach === 1 ? 'person' : 'people'} straight away and can't be undone.`,
        async () => {
            setSending(true);
            try {
                const res = await promotionAPI.sendCampaign({
                    title: title.trim(), body: body.trim(), audience: audienceBody(),
                    link: linkStore ? { kind: 'vendor', id: linkStore.id } : { kind: 'none' },
                    vendorId,
                    payment: method === 'complimentary' ? { method } : { method, amountNaira: Number(amount), reference: reference.trim() },
                });
                toast.success(`Sent to ${res.data?.campaign?.counts?.sent ?? 0} people`);
                onSent();
            } catch (e: any) {
                toast.error(e?.response?.data?.error || 'Could not send');
            } finally { setSending(false); }
        },
        'Send',
    );

    return (
        <Modal visible animationType="slide" onRequestClose={onClose}>
            <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={[styles.modalHeader, { paddingTop: insets.top + 8 }]}>
                    <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={26} color={colors.textPrimary} /></TouchableOpacity>
                    <Text style={styles.modalTitle}>New push campaign</Text>
                    <View style={{ width: 26 }} />
                </View>
                <KeyboardScroll contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled">
                    <Text style={styles.label}>Title</Text>
                    <TextInput style={styles.input} value={title} onChangeText={setTitle} maxLength={60} placeholder="e.g. Weekend sale at Mama Bakery" placeholderTextColor={colors.textTertiary} />
                    <Text style={styles.label}>Message</Text>
                    <TextInput style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]} value={body} onChangeText={setBody} maxLength={180} multiline
                        placeholder="Short and clear. 180 characters at most." placeholderTextColor={colors.textTertiary} />
                    <Text style={styles.muted}>{body.length}/180</Text>

                    <Text style={styles.label}>Who gets it?</Text>
                    <View style={styles.wrap}>
                        {AUDIENCES.map(a => (
                            <TouchableOpacity key={a.key} style={[styles.chip, audience === a.key && styles.chipOn]} onPress={() => setAudience(a.key)}>
                                <Text style={[styles.chipText, audience === a.key && styles.chipTextOn]}>{a.label}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                    {audience === 'saved_store' ? <VendorPicker selected={audienceStore} onSelect={setAudienceStore} /> : null}
                    {audience === 'saved_category' ? (
                        <TouchableOpacity style={styles.input} onPress={() => setShowCategories(true)}>
                            <Text style={{ color: category ? colors.textPrimary : colors.textTertiary }}>{category || 'Choose a category'}</Text>
                        </TouchableOpacity>
                    ) : null}

                    <Text style={styles.label}>Store it opens (optional)</Text>
                    <VendorPicker selected={linkStore} onSelect={setLinkStore} />

                    <View style={styles.notice}>
                        <Ionicons name="people-outline" size={18} color={colors.textPrimary} />
                        <Text style={styles.noticeText}>
                            {!audienceReady ? 'Finish choosing the audience.'
                                : !preview ? 'Counting…'
                                : `Will reach ${preview.reach} of ${preview.total}. Left out: ${preview.optedOut} turned off, ${preview.alreadyToday} already had one today, ${preview.noPhone} without notifications.`}
                        </Text>
                    </View>

                    <Text style={styles.label}>Payment</Text>
                    <View style={styles.wrap}>
                        {(['bank_transfer', 'complimentary'] as const).map(m => (
                            <TouchableOpacity key={m} style={[styles.chip, method === m && styles.chipOn]} onPress={() => setMethod(m)}>
                                <Text style={[styles.chipText, method === m && styles.chipTextOn]}>{m === 'bank_transfer' ? 'Bank transfer' : 'Complimentary (free)'}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                    {method === 'bank_transfer' ? (
                        <>
                            <TextInput style={styles.input} value={amount} onChangeText={t => setAmount(t.replace(/[^0-9]/g, ''))} keyboardType="number-pad" maxLength={9}
                                placeholder="Amount received (₦)" placeholderTextColor={colors.textTertiary} />
                            <TextInput style={styles.input} value={reference} onChangeText={setReference} maxLength={100}
                                placeholder="Transfer reference or sender name" placeholderTextColor={colors.textTertiary} />
                            <Text style={styles.muted}>Only send once the money is in Pointer's account.</Text>
                        </>
                    ) : null}

                    <TouchableOpacity style={[styles.newBtn, (!ready || sending) && { opacity: 0.5 }]} disabled={!ready || sending} onPress={send}>
                        {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Send now</Text>}
                    </TouchableOpacity>
                </KeyboardScroll>
                <CategoryPickerModal visible={showCategories} onClose={() => setShowCategories(false)} allowSubcategories={false}
                    title="Category" subtitle="People who saved stores in this category" selectedCategory={category}
                    onSelectCategory={(c) => { setCategory(c); setShowCategories(false); }} />
            </KeyboardAvoidingView>
        </Modal>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    segment: { flexDirection: 'row', borderRadius: 12, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
    segmentBtn: { flex: 1, paddingVertical: 10, alignItems: 'center', backgroundColor: colors.surface },
    segmentOn: { backgroundColor: colors.primary },
    desc2: { fontSize: 13, color: colors.textPrimary },
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: SPACING.md, gap: SPACING.sm, paddingBottom: 60, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
    notice: { flexDirection: 'row', gap: 8, padding: 12, borderRadius: 12, backgroundColor: colors.surfaceLight, borderWidth: 1, borderColor: colors.border, alignItems: 'flex-start' },
    noticeText: { flex: 1, color: colors.textPrimary, fontSize: 13, lineHeight: 18 },
    newBtn: { flexDirection: 'row', gap: 6, minHeight: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
    btnText: { color: '#fff', fontWeight: '900' },
    section: { fontSize: FONT_SIZES.md, fontWeight: '900', color: colors.textPrimary, marginTop: SPACING.sm },
    slotGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    slot: { width: '48%', flexGrow: 1, padding: 10, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 2 },
    slotLabel: { fontSize: 12, color: colors.textSecondary },
    slotCount: { fontSize: 16, fontWeight: '900', color: colors.textPrimary },
    chip: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
    chipTextOn: { color: '#fff' },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    empty: { alignItems: 'center', paddingTop: 40, gap: 8 },
    card: { borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: SPACING.sm, gap: 8 },
    cardRow: { flexDirection: 'row', gap: 10 },
    rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
    thumb: { width: 72, height: 72, borderRadius: 10, backgroundColor: colors.surfaceLight },
    thumbEmpty: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceLight },
    placement: { flex: 1, fontSize: 12, fontWeight: '800', color: colors.primary },
    pill: { fontSize: 11, fontWeight: '900', borderWidth: 1, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
    title: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary },
    muted: { fontSize: 12, color: colors.textSecondary },
    notes: { fontSize: 12, color: colors.textSecondary, fontStyle: 'italic' },
    stats: { fontSize: 12, fontWeight: '800', color: colors.textPrimary, marginTop: 2 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    action: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: colors.border },
    actionText: { fontSize: 12, fontWeight: '800', color: colors.textPrimary },
    log: { gap: 2, paddingTop: 4, borderTopWidth: 1, borderTopColor: colors.border },
    modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SPACING.md, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
    modalTitle: { fontSize: FONT_SIZES.lg, fontWeight: '900', color: colors.textPrimary },
    label: { fontSize: 13, fontWeight: '900', color: colors.textPrimary, marginTop: SPACING.sm },
    input: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 10, color: colors.textPrimary, backgroundColor: colors.surface, justifyContent: 'center' },
    link: { fontSize: 13, fontWeight: '800', color: colors.primary },
    picked: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surfaceLight },
    postTile: { width: 120, borderRadius: 10, overflow: 'hidden', borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    bannerBox: { width: '100%', aspectRatio: 2, borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', gap: 4 },
    checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: SPACING.md },
    sheet: { borderRadius: 16, backgroundColor: colors.background, padding: SPACING.md, gap: 8, width: '100%', maxWidth: 480, alignSelf: 'center' },
    row: { flexDirection: 'row', gap: 8, marginTop: 8 },
    btn: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    ghost: { borderWidth: 1, borderColor: colors.border },
});
