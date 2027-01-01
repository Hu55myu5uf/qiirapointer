import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ActivityIndicator, RefreshControl, ScrollView, Animated } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Location from 'expo-location';
import { useFocusEffect } from '@react-navigation/native';
import { Image } from '../components/CachedImage';
import { useCollapsibleHeader } from '../components/BrandHeader';
import TabSwipeHandler from '../components/TabSwipeHandler';
import { useTheme } from '../context/ThemeContext';
import { eventAPI } from '../services/api';
import { SPACING, FONT_SIZES, BORDER_RADIUS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { EVENT_CATEGORIES, WHEN_FILTERS, eventWhen, dateBadge, modeLabel } from '../constants/events';

/** Discover Events: featured, upcoming, by category, today / weekend, near me. */
export default function EventsScreen({ navigation }: any) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);

    const [q, setQ] = useState('');
    const [category, setCategory] = useState('');
    const [when, setWhen] = useState('');
    const [nearMe, setNearMe] = useState(false);
    const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
    const [events, setEvents] = useState<any[]>([]);
    const [featured, setFeatured] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    // Search, shortcuts and filters slide away while reading the list, back on scrolling up
    const collapsible = useCollapsibleHeader(true, 'scroll', { belowHeader: true });

    const load = useCallback(async () => {
        try {
            const params: Record<string, any> = {};
            if (q.trim()) params.q = q.trim();
            if (category) params.category = category;
            if (when) params.when = when;
            if (nearMe && coords) { params.latitude = coords.latitude; params.longitude = coords.longitude; params.radiusKm = 50; }
            const [list, feat] = await Promise.all([
                eventAPI.list(params),
                !q && !category && !when && !nearMe ? eventAPI.list({ featured: 1, limit: 10 }) : Promise.resolve({ data: { events: [] } }),
            ]);
            setEvents(list.data?.events || []);
            setFeatured((feat as any).data?.events || []);
        } catch {} finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [q, category, when, nearMe, coords]);

    useEffect(() => { const t = setTimeout(load, q ? 350 : 0); return () => clearTimeout(t); }, [load]);
    useFocusEffect(useCallback(() => { load(); }, []));

    const toggleNear = async () => {
        if (nearMe) { setNearMe(false); return; }
        const perm = await Location.requestForegroundPermissionsAsync();
        if (!perm.granted) return;
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
        if (pos) { setCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }); setNearMe(true); }
    };

    const open = (e: any) => navigation.navigate('EventDetail', { eventId: e.id });
    // Guests get the sign-in screen for these (see App.tsx)
    const needAccount = (screen: string) => navigation.navigate(screen);

    const renderCard = ({ item: e }: { item: any }) => {
        const b = dateBadge(e.startAt);
        return (
            <TouchableOpacity style={styles.card} onPress={() => open(e)} accessibilityRole="button" accessibilityLabel={`${e.title}, ${eventWhen(e.startAt, e.endAt)}`}>
                {e.bannerUrl ? <Image source={{ uri: e.bannerUrl }} style={styles.banner} resizeMode="cover" /> : <View style={styles.banner} />}
                <View style={styles.cardBody}>
                    <View style={styles.dateBox}>
                        <Text style={styles.dateMonth}>{b.month}</Text>
                        <Text style={styles.dateDay}>{b.day}</Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.title} numberOfLines={2}>{e.title}</Text>
                        <Text style={styles.meta} numberOfLines={1}>{eventWhen(e.startAt, e.endAt)}</Text>
                        <Text style={styles.meta} numberOfLines={1}>
                            {e.mode === 'virtual' ? 'Online' : [e.venueName, e.city || e.state].filter(Boolean).join(', ')}
                            {e.distanceKm != null ? ` · ${e.distanceKm} km` : ''}
                        </Text>
                        <View style={styles.pillRow}>
                            <Text style={[styles.pill, styles.pillFree]}>{e.isFree ? 'Free' : 'Paid'}</Text>
                            {e.mode !== 'physical' ? <Text style={styles.pill}>{modeLabel(e.mode)}</Text> : null}
                            {e.featured ? <Text style={[styles.pill, styles.pillFeatured]}>Featured</Text> : null}
                        </View>
                    </View>
                </View>
            </TouchableOpacity>
        );
    };

    const top = (
        <Animated.View style={[styles.top, collapsible.style]} onLayout={collapsible.onLayout}>
            <View style={styles.searchRow}>
                <Ionicons name="search" size={18} color={colors.textTertiary} />
                <TextInput
                    style={styles.search}
                    placeholder="Search events"
                    placeholderTextColor={colors.textTertiary}
                    value={q}
                    onChangeText={setQ}
                    returnKeyType="search"
                />
            </View>
            <View style={styles.quickRow}>
                <TouchableOpacity style={styles.quick} onPress={() => needAccount('MyTickets')} accessibilityRole="button">
                    <Ionicons name="ticket-outline" size={18} color={colors.primary} />
                    <Text style={styles.quickText}>My tickets</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.quick} onPress={() => needAccount('MyEvents')} accessibilityRole="button">
                    <Ionicons name="calendar-outline" size={18} color={colors.primary} />
                    <Text style={styles.quickText}>My events</Text>
                </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {WHEN_FILTERS.map(w => (
                    <TouchableOpacity key={w.key || 'all'} onPress={() => setWhen(w.key)} style={[styles.chip, when === w.key && styles.chipOn]}>
                        <Text style={[styles.chipText, when === w.key && styles.chipTextOn]}>{w.label}</Text>
                    </TouchableOpacity>
                ))}
                <TouchableOpacity onPress={toggleNear} style={[styles.chip, nearMe && styles.chipOn]}>
                    <Ionicons name="navigate-outline" size={13} color={nearMe ? colors.textInverse : colors.textSecondary} />
                    <Text style={[styles.chipText, nearMe && styles.chipTextOn]}>Near me</Text>
                </TouchableOpacity>
            </ScrollView>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                <TouchableOpacity onPress={() => setCategory('')} style={[styles.chip, !category && styles.chipOn]}>
                    <Text style={[styles.chipText, !category && styles.chipTextOn]}>All</Text>
                </TouchableOpacity>
                {EVENT_CATEGORIES.map(c => (
                    <TouchableOpacity key={c.key} onPress={() => setCategory(category === c.key ? '' : c.key)} style={[styles.chip, category === c.key && styles.chipOn]}>
                        <Ionicons name={c.icon as any} size={13} color={category === c.key ? colors.textInverse : colors.textSecondary} />
                        <Text style={[styles.chipText, category === c.key && styles.chipTextOn]}>{c.short}</Text>
                    </TouchableOpacity>
                ))}
            </ScrollView>
        </Animated.View>
    );

    const header = (
        <View>
            {featured.length ? (
                <View>
                    <Text style={styles.section}>Featured</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACING.sm, paddingHorizontal: SPACING.md }}>
                        {featured.map(e => (
                            <TouchableOpacity key={e.id} style={styles.featured} onPress={() => open(e)} accessibilityRole="button">
                                {e.bannerUrl ? <Image source={{ uri: e.bannerUrl }} style={styles.featuredImg} resizeMode="cover" /> : null}
                                <View style={styles.featuredShade}>
                                    <Text style={styles.featuredTitle} numberOfLines={2}>{e.title}</Text>
                                    <Text style={styles.featuredMeta} numberOfLines={1}>{eventWhen(e.startAt)}</Text>
                                </View>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                </View>
            ) : null}
            <Text style={styles.section}>{nearMe ? 'Near you' : when || category || q ? 'Results' : 'Upcoming'}</Text>
        </View>
    );

    return (
        <TabSwipeHandler currentTab="Explore" activeSubTab="events" navigation={navigation}>
            <View style={styles.container}>
                {top}
                {loading ? (
                    <View style={[styles.center, { paddingTop: collapsible.height }]}><ActivityIndicator color={colors.primary} /></View>
                ) : (
                    <FlashList
                        data={events}
                        keyExtractor={e => e.id}
                        renderItem={renderCard}
                        ListHeaderComponent={header}
                        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} progressViewOffset={collapsible.height} colors={[colors.primary]} tintColor={colors.primary} />}
                        contentContainerStyle={{ paddingBottom: 110, paddingTop: collapsible.height }}
                        onScroll={collapsible.onScroll}
                        scrollEventThrottle={16}
                        ListEmptyComponent={
                            <View style={styles.empty}>
                                <Ionicons name="calendar-outline" size={44} color={colors.textTertiary} />
                                <Text style={styles.emptyTitle}>No events here yet</Text>
                                <Text style={styles.emptyText}>Try another filter, or create the first one.</Text>
                            </View>
                        }
                    />
                )}
                <TouchableOpacity style={styles.fab} onPress={() => needAccount('EventForm')} accessibilityRole="button" accessibilityLabel="Create an event">
                    <Ionicons name="add" size={22} color={colors.textInverse} />
                    <Text style={styles.fabText}>Create event</Text>
                </TouchableOpacity>
            </View>
        </TabSwipeHandler>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background, overflow: 'hidden' },
    top: { backgroundColor: colors.background, paddingBottom: SPACING.sm },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: SPACING.md, marginBottom: SPACING.sm, paddingHorizontal: SPACING.md, minHeight: 44, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    search: { flex: 1, color: colors.textPrimary, fontSize: FONT_SIZES.md },
    quickRow: { flexDirection: 'row', gap: SPACING.sm, paddingHorizontal: SPACING.md },
    quick: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    quickText: { fontWeight: '700', color: colors.textPrimary, fontSize: 13 },
    chips: { gap: 8, paddingHorizontal: SPACING.md, paddingTop: SPACING.sm },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, minHeight: 34, borderRadius: 17, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
    chipTextOn: { color: colors.textInverse },
    section: { fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary, marginHorizontal: SPACING.md, marginTop: SPACING.md, marginBottom: SPACING.sm },
    featured: { width: 260, height: 150, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.surfaceLight },
    featuredImg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
    featuredShade: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 10, backgroundColor: 'rgba(0,0,0,0.5)' },
    featuredTitle: { color: '#fff', fontWeight: '800', fontSize: 14 },
    featuredMeta: { color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 2 },
    card: { marginHorizontal: SPACING.md, marginBottom: SPACING.md, borderRadius: BORDER_RADIUS.lg, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, maxWidth: CONTENT_MAX_WIDTH, width: '100%', alignSelf: 'center' },
    banner: { width: '100%', aspectRatio: 16 / 9, backgroundColor: colors.surfaceLight },
    cardBody: { flexDirection: 'row', gap: SPACING.md, padding: SPACING.md },
    dateBox: { width: 50, alignItems: 'center', paddingVertical: 6, borderRadius: 10, backgroundColor: colors.surfaceLight },
    dateMonth: { fontSize: 11, fontWeight: '800', color: colors.primary },
    dateDay: { fontSize: 20, fontWeight: '900', color: colors.textPrimary },
    title: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary },
    meta: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
    pillRow: { flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' },
    pill: { fontSize: 11, fontWeight: '700', color: colors.textSecondary, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, backgroundColor: colors.surfaceLight, overflow: 'hidden' },
    pillFree: { color: '#0F7A43', backgroundColor: 'rgba(16,185,129,0.15)' },
    pillFeatured: { color: colors.primary },
    empty: { alignItems: 'center', paddingTop: 50, paddingHorizontal: SPACING.xl, gap: SPACING.sm },
    emptyTitle: { fontSize: FONT_SIZES.md, fontWeight: '700', color: colors.textPrimary },
    emptyText: { fontSize: FONT_SIZES.sm, color: colors.textSecondary, textAlign: 'center' },
    fab: { position: 'absolute', right: SPACING.md, bottom: SPACING.lg, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.primary, paddingHorizontal: 18, minHeight: 48, borderRadius: 24, elevation: 4 },
    fabText: { color: colors.textInverse, fontWeight: '800', fontSize: FONT_SIZES.sm },
});
