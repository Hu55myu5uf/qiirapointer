import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ActivityIndicator, RefreshControl, FlatList, ScrollView, Modal, Switch } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from '../components/CachedImage';
import TabSwipeHandler from '../components/TabSwipeHandler';
import CategoryPickerModal from '../components/CategoryPickerModal';
import { useTheme } from '../context/ThemeContext';
import { useAuthStore } from '../store/authStore';
import { jobAPI } from '../services/api';
import { toast } from '../store/toastStore';
import { SPACING, FONT_SIZES, BORDER_RADIUS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { NIGERIAN_STATES } from '../constants/listings';
import { categoryIconOf } from '../constants/categories';
import { budgetLabel, whenLabel, ago, SAFETY_TIP } from '../constants/jobs';

type View_ = 'all' | 'mine' | 'admin';
const ADMIN_STATUSES = ['open', 'filled', 'closed', 'removed'] as const;

/**
 * Jobs: people ask for a service ("I need a plumber in Ikeja") and vendors respond.
 * Part of Explore (swipe between Feed, Showcase, Homes, Events and Jobs).
 */
export default function JobsScreen({ navigation, route }: any) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const { userRole, isGuest } = useAuthStore();
    const isAdmin = userRole === 'admin';
    const isVendor = userRole === 'vendor';

    const [view, setView] = useState<View_>(route?.params?.view === 'admin' && useAuthStore.getState().userRole === 'admin' ? 'admin' : 'all');
    const [adminStatus, setAdminStatus] = useState<typeof ADMIN_STATUSES[number]>('open');
    const [q, setQ] = useState('');
    const [category, setCategory] = useState('');
    const [state, setState] = useState('');
    const [jobs, setJobs] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [catOpen, setCatOpen] = useState(false);
    const [stateOpen, setStateOpen] = useState(false);
    const [alertsOn, setAlertsOn] = useState<boolean | null>(null);

    const load = useCallback(async () => {
        try {
            let res;
            if (view === 'mine') res = await jobAPI.mine();
            else if (view === 'admin') res = await jobAPI.adminList(adminStatus);
            else {
                const params: Record<string, any> = {};
                if (q.trim()) params.q = q.trim();
                if (category) params.category = category;
                if (state) params.state = state;
                res = await jobAPI.list(params);
            }
            setJobs(res.data?.jobs || []);
        } catch {
            // keep what we had
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [view, adminStatus, q, category, state]);

    useEffect(() => { const t = setTimeout(load, q ? 350 : 0); return () => clearTimeout(t); }, [load]);
    useFocusEffect(useCallback(() => { load(); }, [load]));
    useEffect(() => {
        if (isVendor) jobAPI.alerts().then(r => setAlertsOn(Boolean(r.data?.enabled))).catch(() => {});
    }, [isVendor]);

    const toggleAlerts = async (on: boolean) => {
        setAlertsOn(on);
        try { await jobAPI.setAlerts(on); toast.success(on ? 'Job alerts on' : 'Job alerts off'); }
        catch { setAlertsOn(!on); toast.error('Could not save. Try again.'); }
    };

    const postJob = () => {
        if (isGuest) { useAuthStore.getState().requestSignIn('Login'); return; }
        navigation.navigate('JobForm');
    };

    const statusPill = (s: string) => {
        if (s === 'open') return null;
        const tone = s === 'filled' ? colors.success : s === 'removed' ? colors.error : colors.textTertiary;
        const label = s === 'filled' ? 'Filled' : s === 'removed' ? 'Removed' : 'Closed';
        return <View style={[styles.statusPill, { borderColor: tone }]}><Text style={[styles.statusText, { color: tone }]}>{label}</Text></View>;
    };

    const renderJob = ({ item: j }: { item: any }) => {
        const budget = budgetLabel(j.budgetMin, j.budgetMax);
        return (
            <TouchableOpacity style={styles.card} onPress={() => navigation.navigate('JobDetail', { jobId: j.id })} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={`Job: ${j.title}`}>
                <View style={styles.cardTop}>
                    <View style={styles.catIcon}><Ionicons name={categoryIconOf(j.category) as any} size={18} color={colors.primary} /></View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.cardTitle} numberOfLines={2}>{j.title}</Text>
                        <Text style={styles.cardCat} numberOfLines={1}>{j.category}</Text>
                    </View>
                    {statusPill(j.status)}
                </View>
                <Text style={styles.cardDesc} numberOfLines={2}>{j.description}</Text>
                <View style={styles.metaRow}>
                    <View style={styles.metaItem}><Ionicons name="location-outline" size={13} color={colors.textSecondary} /><Text style={styles.metaText} numberOfLines={1}>{[j.city, j.state].filter(Boolean).join(', ')}</Text></View>
                    <View style={styles.metaItem}><Ionicons name="time-outline" size={13} color={colors.textSecondary} /><Text style={styles.metaText}>{whenLabel(j.when)}</Text></View>
                    {budget ? <View style={styles.metaItem}><Ionicons name="cash-outline" size={13} color={colors.textSecondary} /><Text style={styles.metaText}>{budget}</Text></View> : null}
                </View>
                <View style={styles.cardFoot}>
                    {j.poster?.avatar ? <Image source={{ uri: j.poster.avatar }} style={styles.avatar} /> : <View style={[styles.avatar, styles.avatarFallback]}><Ionicons name="person" size={12} color={colors.textTertiary} /></View>}
                    <Text style={styles.footText} numberOfLines={1}>{j.mine ? 'You' : j.poster?.name} · {ago(j.createdAt)}</Text>
                    {j.interestedCount ? <Text style={styles.interested}>{j.interestedCount} interested</Text> : null}
                </View>
            </TouchableOpacity>
        );
    };

    const header = (
        <View style={styles.headerWrap}>
            <View style={styles.segment}>
                {([['all', 'All jobs'], ...(!isGuest ? [['mine', 'My jobs']] : []), ...(isAdmin ? [['admin', 'Manage']] : [])] as Array<[View_, string]>).map(([k, label]) => (
                    <TouchableOpacity key={k} style={[styles.segBtn, view === k && styles.segBtnOn]} onPress={() => { setLoading(true); setView(k); }} accessibilityRole="tab" accessibilityState={{ selected: view === k }}>
                        <Text style={[styles.segText, view === k && styles.segTextOn]}>{label}</Text>
                    </TouchableOpacity>
                ))}
            </View>

            {view === 'all' ? (
                <>
                    <View style={styles.search}>
                        <Ionicons name="search" size={16} color={colors.textTertiary} />
                        <TextInput value={q} onChangeText={setQ} placeholder="Search jobs" placeholderTextColor={colors.textTertiary} style={styles.searchInput} returnKeyType="search" />
                        {q ? <TouchableOpacity onPress={() => setQ('')} hitSlop={8}><Ionicons name="close-circle" size={18} color={colors.textTertiary} /></TouchableOpacity> : null}
                    </View>
                    <View style={styles.filters}>
                        <TouchableOpacity style={[styles.chip, !!category && styles.chipOn]} onPress={() => (category ? setCategory('') : setCatOpen(true))}>
                            <Ionicons name="pricetags-outline" size={13} color={category ? colors.textInverse : colors.textPrimary} />
                            <Text style={[styles.chipText, !!category && styles.chipTextOn]} numberOfLines={1}>{category || 'Any category'}</Text>
                            {category ? <Ionicons name="close" size={13} color={colors.textInverse} /> : null}
                        </TouchableOpacity>
                        <TouchableOpacity style={[styles.chip, !!state && styles.chipOn]} onPress={() => (state ? setState('') : setStateOpen(true))}>
                            <Ionicons name="location-outline" size={13} color={state ? colors.textInverse : colors.textPrimary} />
                            <Text style={[styles.chipText, !!state && styles.chipTextOn]}>{state || 'Any state'}</Text>
                            {state ? <Ionicons name="close" size={13} color={colors.textInverse} /> : null}
                        </TouchableOpacity>
                    </View>
                </>
            ) : null}

            {view === 'admin' ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
                    {ADMIN_STATUSES.map(s => (
                        <TouchableOpacity key={s} style={[styles.chip, adminStatus === s && styles.chipOn]} onPress={() => { setLoading(true); setAdminStatus(s); }}>
                            <Text style={[styles.chipText, adminStatus === s && styles.chipTextOn]}>{s[0].toUpperCase() + s.slice(1)}</Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>
            ) : null}

            {isVendor && alertsOn !== null && view === 'all' ? (
                <View style={styles.alertRow}>
                    <Ionicons name="notifications-outline" size={18} color={colors.primary} />
                    <Text style={styles.alertText}>Alert me about new jobs in my category near me</Text>
                    <Switch value={alertsOn} onValueChange={toggleAlerts} trackColor={{ true: colors.primary, false: colors.border }} thumbColor="#fff" />
                </View>
            ) : null}

            <View style={styles.tip}>
                <Ionicons name="shield-checkmark-outline" size={16} color={colors.primary} />
                <Text style={styles.tipText}>{SAFETY_TIP}</Text>
            </View>
        </View>
    );

    return (
        <TabSwipeHandler currentTab="Explore" activeSubTab="jobs" navigation={navigation}>
            <View style={styles.container}>
                <FlatList
                    data={loading ? [] : jobs}
                    keyExtractor={j => j.id}
                    renderItem={renderJob}
                    ListHeaderComponent={header}
                    contentContainerStyle={{ paddingBottom: 110 + insets.bottom }}
                    keyboardShouldPersistTaps="handled"
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} colors={[colors.primary]} tintColor={colors.primary} />}
                    ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} /> : (
                        <View style={styles.empty}>
                            <Ionicons name="briefcase-outline" size={46} color={colors.textTertiary} />
                            <Text style={styles.emptyTitle}>{view === 'mine' ? 'You have not posted a job yet' : 'No jobs here yet'}</Text>
                            <Text style={styles.emptyText}>Need something done? Post a job and vendors near you will be alerted.</Text>
                        </View>
                    )}
                />
                {!isAdmin ? (
                    <TouchableOpacity style={[styles.fab, { bottom: 24 + insets.bottom }]} onPress={postJob} activeOpacity={0.9} accessibilityRole="button" accessibilityLabel="Post a job">
                        <Ionicons name="add" size={22} color={colors.textInverse} />
                        <Text style={styles.fabText}>Post a job</Text>
                    </TouchableOpacity>
                ) : null}
            </View>

            <CategoryPickerModal
                visible={catOpen}
                onClose={() => setCatOpen(false)}
                onSelectCategory={(c) => { setCategory(c); setCatOpen(false); }}
                selectedCategory={category}
                allowSubcategories={false}
                title="Job category"
                subtitle="Show jobs for one kind of business"
            />
            <Modal visible={stateOpen} transparent animationType="fade" onRequestClose={() => setStateOpen(false)}>
                <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={() => setStateOpen(false)}>
                    <View style={[styles.sheet, { paddingBottom: insets.bottom + SPACING.md }]}>
                        <Text style={styles.sheetTitle}>Choose a state</Text>
                        <ScrollView style={{ maxHeight: 420 }}>
                            {NIGERIAN_STATES.map(s => (
                                <TouchableOpacity key={s} style={styles.sheetRow} onPress={() => { setState(s); setStateOpen(false); }}>
                                    <Text style={styles.sheetRowText}>{s}</Text>
                                    {state === s ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
                                </TouchableOpacity>
                            ))}
                        </ScrollView>
                    </View>
                </TouchableOpacity>
            </Modal>
        </TabSwipeHandler>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    headerWrap: { padding: SPACING.md, gap: SPACING.sm, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    segment: { flexDirection: 'row', backgroundColor: colors.surfaceLight, borderRadius: 22, padding: 3, borderWidth: 1, borderColor: colors.border },
    segBtn: { flex: 1, minHeight: 36, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
    segBtnOn: { backgroundColor: colors.primary },
    segText: { fontSize: 13, fontWeight: '800', color: colors.textPrimary },
    segTextOn: { color: colors.textInverse },
    search: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 42, borderRadius: 21, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    searchInput: { flex: 1, color: colors.textPrimary, fontSize: 14, paddingVertical: 8 },
    filters: { flexDirection: 'row', gap: 8 },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, minHeight: 32, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, maxWidth: 220 },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 12, fontWeight: '700', color: colors.textPrimary, flexShrink: 1 },
    chipTextOn: { color: colors.textInverse },
    alertRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: BORDER_RADIUS.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    alertText: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.textPrimary },
    tip: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: BORDER_RADIUS.lg, backgroundColor: colors.surfaceLight },
    tipText: { flex: 1, fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
    card: { marginHorizontal: SPACING.md, marginBottom: SPACING.sm, padding: SPACING.md, borderRadius: BORDER_RADIUS.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 8, width: '100%', maxWidth: CONTENT_MAX_WIDTH - 2 * SPACING.md, alignSelf: 'center' },
    cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    catIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceLight },
    cardTitle: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary },
    cardCat: { fontSize: 12, color: colors.primary, fontWeight: '700', marginTop: 2 },
    cardDesc: { fontSize: 13, color: colors.textSecondary, lineHeight: 18 },
    metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
    metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
    metaText: { fontSize: 12, color: colors.textSecondary, fontWeight: '600' },
    cardFoot: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border },
    avatar: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.surfaceLight },
    avatarFallback: { alignItems: 'center', justifyContent: 'center' },
    footText: { flex: 1, fontSize: 12, color: colors.textSecondary },
    interested: { fontSize: 12, fontWeight: '800', color: colors.primary },
    statusPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1 },
    statusText: { fontSize: 11, fontWeight: '800' },
    empty: { alignItems: 'center', paddingTop: 40, paddingHorizontal: SPACING.lg, gap: SPACING.sm },
    emptyTitle: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary, textAlign: 'center' },
    emptyText: { fontSize: 13, color: colors.textSecondary, textAlign: 'center' },
    fab: { position: 'absolute', right: SPACING.md, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 18, minHeight: 48, borderRadius: 24, backgroundColor: colors.primary, elevation: 5, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
    fabText: { color: colors.textInverse, fontWeight: '800', fontSize: 15 },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: SPACING.md },
    sheetTitle: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary, marginBottom: SPACING.sm },
    sheetRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44, borderBottomWidth: 1, borderBottomColor: colors.border },
    sheetRowText: { fontSize: 15, color: colors.textPrimary },
});
