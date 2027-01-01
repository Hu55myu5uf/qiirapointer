import React, { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, ScrollView, Alert, RefreshControl } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from '../components/CachedImage';
import ReportModal from '../components/ReportModal';
import { useTheme } from '../context/ThemeContext';
import { useAuthStore } from '../store/authStore';
import { jobAPI } from '../services/api';
import { openChat } from '../navigation/openChat';
import { toast } from '../store/toastStore';
import { SPACING, FONT_SIZES, BORDER_RADIUS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { categoryIconOf } from '../constants/categories';
import { budgetLabel, whenLabel, ago, SAFETY_TIP } from '../constants/jobs';

/** One job: details, "I'm interested" for vendors, and for the poster who responded plus close/edit. */
export default function JobDetailScreen({ navigation, route }: any) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const { userRole, isGuest } = useAuthStore();
    const jobId: string = route?.params?.jobId;

    const [job, setJob] = useState<any>(null);
    const [people, setPeople] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [reportOpen, setReportOpen] = useState(false);
    const [missing, setMissing] = useState(false);

    const load = useCallback(async () => {
        if (!jobId) { setMissing(true); setLoading(false); return; }
        try {
            const res = await jobAPI.get(jobId);
            const j = res.data?.job;
            setJob(j);
            if (j?.mine || userRole === 'admin') {
                jobAPI.interested(jobId).then(r => setPeople(r.data?.people || [])).catch(() => {});
            }
        } catch (e: any) {
            if (e?.response?.status === 404) setMissing(true);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [jobId, userRole]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    useLayoutEffect(() => {
        if (!job || job.mine || isGuest) return;
        navigation.setOptions({
            headerRight: () => (
                <TouchableOpacity onPress={() => setReportOpen(true)} hitSlop={10} style={{ paddingHorizontal: 8 }} accessibilityLabel="Report this job">
                    <Ionicons name="flag-outline" size={20} color={colors.textInverse} />
                </TouchableOpacity>
            ),
        });
    }, [job, isGuest, navigation, colors]);

    const chatWith = (uid: string, name: string, image?: string | null) => openChat(navigation, {
        otherUserId: uid, otherUserName: name, otherUserImage: image || '',
        receiverId: uid, receiverName: name, receiverImage: image || '',
    });

    const interested = async () => {
        if (isGuest) { useAuthStore.getState().requestSignIn('Login'); return; }
        setBusy(true);
        try {
            await jobAPI.interest(job.id);
            setJob((j: any) => ({ ...j, interested: true, interestedCount: j.interested ? j.interestedCount : j.interestedCount + 1 }));
            toast.success(`${job.poster?.name || 'The poster'} has been told. Say hello in chat.`);
            chatWith(job.poster.uid, job.poster.name, job.poster.avatar);
        } catch (e: any) {
            const code = e?.response?.data?.code;
            if (code === 'VENDORS_ONLY') {
                Alert.alert('For vendors', 'Only vendors can respond to jobs. Set up a business profile from your Profile to respond.');
            } else toast.error(e?.response?.data?.error || 'Could not send. Try again.');
        } finally {
            setBusy(false);
        }
    };

    const setStatus = async (status: 'filled' | 'closed' | 'open') => {
        setBusy(true);
        try {
            await jobAPI.setStatus(job.id, status);
            setJob((j: any) => ({ ...j, status }));
            toast.success(status === 'filled' ? 'Marked as filled' : status === 'closed' ? 'Job closed' : 'Job reopened');
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not update the job');
        } finally {
            setBusy(false);
        }
    };

    const remove = () => {
        const admin = userRole === 'admin' && !job.mine;
        Alert.alert(admin ? 'Remove this job?' : 'Delete this job?', admin ? 'The poster will be told it was removed by Pointer.' : 'It will disappear from Jobs.', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: admin ? 'Remove' : 'Delete', style: 'destructive', onPress: async () => {
                    try {
                        await jobAPI.remove(job.id, admin ? 'Removed by Pointer for breaking the rules' : undefined);
                        toast.success(admin ? 'Job removed' : 'Job deleted');
                        navigation.goBack();
                    } catch (e: any) {
                        toast.error(e?.response?.data?.error || 'Could not delete the job');
                    }
                },
            },
        ]);
    };

    if (loading) return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;
    if (missing || !job) {
        return (
            <View style={styles.center}>
                <Ionicons name="briefcase-outline" size={46} color={colors.textTertiary} />
                <Text style={styles.title}>This job is no longer available</Text>
            </View>
        );
    }

    const budget = budgetLabel(job.budgetMin, job.budgetMax);
    const open = job.status === 'open';
    const isVendor = userRole === 'vendor' || userRole === 'admin';
    const statusText = job.status === 'filled' ? 'This job has been filled' : job.status === 'removed' ? `Removed${job.removedReason ? `: ${job.removedReason}` : ''}` : job.status === 'closed' ? 'This job is closed' : null;

    return (
        <View style={styles.container}>
            <ScrollView
                contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} colors={[colors.primary]} tintColor={colors.primary} />}
            >
                <View style={styles.card}>
                    <View style={styles.catRow}>
                        <View style={styles.catIcon}><Ionicons name={categoryIconOf(job.category) as any} size={20} color={colors.primary} /></View>
                        <Text style={styles.cat} numberOfLines={2}>{job.category}</Text>
                    </View>
                    <Text style={styles.title}>{job.title}</Text>
                    {statusText ? <Text style={[styles.status, { color: job.status === 'filled' ? colors.success : colors.error }]}>{statusText}</Text> : null}

                    <View style={styles.facts}>
                        <Fact icon="location-outline" label="Where" value={[job.city, job.state].filter(Boolean).join(', ')} styles={styles} colors={colors} />
                        <Fact icon="time-outline" label="When" value={whenLabel(job.when)} styles={styles} colors={colors} />
                        {budget ? <Fact icon="cash-outline" label="Budget" value={budget} styles={styles} colors={colors} /> : null}
                        <Fact icon="people-outline" label="Interested" value={`${job.interestedCount || 0}`} styles={styles} colors={colors} />
                    </View>

                    <Text style={styles.section}>Details</Text>
                    <Text style={styles.desc} selectable>{job.description}</Text>

                    <TouchableOpacity
                        style={styles.poster}
                        onPress={() => !job.mine && navigation.navigate('UserProfileView', { userId: job.poster.uid, userName: job.poster.name, userImage: job.poster.avatar })}
                        activeOpacity={job.mine ? 1 : 0.7}
                    >
                        {job.poster?.avatar ? <Image source={{ uri: job.poster.avatar }} style={styles.avatar} /> : <View style={[styles.avatar, styles.avatarFallback]}><Ionicons name="person" size={18} color={colors.textTertiary} /></View>}
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.posterName} numberOfLines={1}>{job.mine ? 'You' : job.poster?.name}{job.poster?.isVerified ? ' ✓' : ''}</Text>
                            <Text style={styles.posterMeta}>Posted {ago(job.createdAt)}{open ? ` · open until ${new Date(job.expiresAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}` : ''}</Text>
                        </View>
                    </TouchableOpacity>
                </View>

                <View style={styles.tip}>
                    <Ionicons name="shield-checkmark-outline" size={16} color={colors.primary} />
                    <Text style={styles.tipText}>{SAFETY_TIP}</Text>
                </View>

                {/* Vendors: respond */}
                {!job.mine && open && (isVendor || isGuest || userRole === 'client') ? (
                    job.interested ? (
                        <TouchableOpacity style={styles.secondary} onPress={() => chatWith(job.poster.uid, job.poster.name, job.poster.avatar)}>
                            <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.primary} />
                            <Text style={styles.secondaryText}>You're interested · Message {job.poster?.name}</Text>
                        </TouchableOpacity>
                    ) : (
                        <TouchableOpacity style={[styles.primary, busy && { opacity: 0.6 }]} onPress={interested} disabled={busy}>
                            {busy ? <ActivityIndicator color={colors.textInverse} /> : <Ionicons name="hand-right-outline" size={18} color={colors.textInverse} />}
                            <Text style={styles.primaryText}>I'm interested</Text>
                        </TouchableOpacity>
                    )
                ) : null}

                {/* Poster: manage */}
                {job.mine && job.status !== 'removed' ? (
                    <View style={styles.manage}>
                        {open ? (
                            <>
                                <TouchableOpacity style={[styles.primary, busy && { opacity: 0.6 }]} onPress={() => setStatus('filled')} disabled={busy}>
                                    <Ionicons name="checkmark-done" size={18} color={colors.textInverse} />
                                    <Text style={styles.primaryText}>Mark as filled</Text>
                                </TouchableOpacity>
                                <View style={styles.row2}>
                                    <TouchableOpacity style={[styles.secondary, { flex: 1 }]} onPress={() => navigation.navigate('JobForm', { job })}>
                                        <Ionicons name="create-outline" size={18} color={colors.primary} />
                                        <Text style={styles.secondaryText}>Edit</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity style={[styles.secondary, { flex: 1 }]} onPress={() => setStatus('closed')} disabled={busy}>
                                        <Ionicons name="close-circle-outline" size={18} color={colors.primary} />
                                        <Text style={styles.secondaryText}>Close</Text>
                                    </TouchableOpacity>
                                </View>
                            </>
                        ) : new Date(job.expiresAt).getTime() > Date.now() ? (
                            <TouchableOpacity style={styles.secondary} onPress={() => setStatus('open')} disabled={busy}>
                                <Ionicons name="refresh" size={18} color={colors.primary} />
                                <Text style={styles.secondaryText}>Reopen</Text>
                            </TouchableOpacity>
                        ) : null}
                        <TouchableOpacity style={styles.linkBtn} onPress={remove}><Text style={[styles.link, { color: colors.error }]}>Delete job</Text></TouchableOpacity>
                    </View>
                ) : null}

                {userRole === 'admin' && !job.mine && job.status !== 'removed' ? (
                    <TouchableOpacity style={styles.linkBtn} onPress={remove}><Text style={[styles.link, { color: colors.error }]}>Remove job (admin)</Text></TouchableOpacity>
                ) : null}

                {/* Who responded (poster and admins) */}
                {(job.mine || userRole === 'admin') ? (
                    <View style={styles.card}>
                        <Text style={styles.section}>Who's interested ({people.length})</Text>
                        {people.length === 0 ? (
                            <Text style={styles.posterMeta}>{job.alertedCount ? `${job.alertedCount} vendor${job.alertedCount === 1 ? ' was' : 's were'} alerted. ` : ''}Vendors who respond will show here and message you.</Text>
                        ) : people.map(p => (
                            <View key={p.uid} style={styles.personRow}>
                                <TouchableOpacity style={styles.personMain} onPress={() => navigation.navigate(p.role === 'vendor' ? 'VendorDetails' : 'UserProfileView', p.role === 'vendor' ? { vendorId: p.uid } : { userId: p.uid, userName: p.name, userImage: p.avatar })}>
                                    {p.avatar ? <Image source={{ uri: p.avatar }} style={styles.avatarSm} /> : <View style={[styles.avatarSm, styles.avatarFallback]}><Ionicons name="storefront-outline" size={14} color={colors.textTertiary} /></View>}
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text style={styles.personName} numberOfLines={1}>{p.name}{p.isVerified ? ' ✓' : ''}</Text>
                                        <Text style={styles.posterMeta}>{ago(p.at)}</Text>
                                    </View>
                                </TouchableOpacity>
                                {job.mine ? (
                                    <TouchableOpacity style={styles.msgBtn} onPress={() => chatWith(p.uid, p.name, p.avatar)} accessibilityLabel={`Message ${p.name}`}>
                                        <Ionicons name="chatbubble-outline" size={16} color={colors.textInverse} />
                                    </TouchableOpacity>
                                ) : null}
                            </View>
                        ))}
                    </View>
                ) : null}
            </ScrollView>

            <ReportModal visible={reportOpen} onClose={() => setReportOpen(false)} targetType="job" targetId={job.id} targetUserId={job.poster?.uid} targetTitle={job.title} />
        </View>
    );
}

function Fact({ icon, label, value, styles, colors }: any) {
    return (
        <View style={styles.fact}>
            <Ionicons name={icon} size={16} color={colors.primary} />
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.factLabel}>{label}</Text>
                <Text style={styles.factValue} numberOfLines={2}>{value || '—'}</Text>
            </View>
        </View>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: SPACING.sm, padding: SPACING.lg, backgroundColor: colors.background },
    content: { padding: SPACING.md, gap: SPACING.md, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    card: { padding: SPACING.md, borderRadius: BORDER_RADIUS.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: SPACING.sm },
    catRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    catIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceLight },
    cat: { flex: 1, fontSize: 13, fontWeight: '800', color: colors.primary },
    title: { fontSize: 22, fontWeight: '900', color: colors.textPrimary, textAlign: 'left' },
    status: { fontSize: 13, fontWeight: '800' },
    facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, marginTop: 4 },
    fact: { width: '50%', flexDirection: 'row', gap: 8, paddingRight: 8 },
    factLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', color: colors.textTertiary },
    factValue: { fontSize: 14, fontWeight: '700', color: colors.textPrimary, marginTop: 1 },
    section: { fontSize: 13, fontWeight: '800', color: colors.textPrimary, marginTop: 4 },
    desc: { fontSize: 15, color: colors.textPrimary, lineHeight: 22 },
    poster: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: SPACING.sm, borderTopWidth: 1, borderTopColor: colors.border, marginTop: 4 },
    avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surfaceLight },
    avatarSm: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.surfaceLight },
    avatarFallback: { alignItems: 'center', justifyContent: 'center' },
    posterName: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
    posterMeta: { fontSize: 12, color: colors.textSecondary },
    tip: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: BORDER_RADIUS.lg, backgroundColor: colors.surfaceLight },
    tipText: { flex: 1, fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
    primary: { flexDirection: 'row', gap: 8, minHeight: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
    primaryText: { color: colors.textInverse, fontWeight: '800', fontSize: 16 },
    secondary: { flexDirection: 'row', gap: 8, minHeight: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.primary, paddingHorizontal: 14 },
    secondaryText: { color: colors.primary, fontWeight: '800', fontSize: 14, flexShrink: 1 },
    manage: { gap: SPACING.sm },
    row2: { flexDirection: 'row', gap: SPACING.sm },
    linkBtn: { minHeight: 40, alignItems: 'center', justifyContent: 'center' },
    link: { fontSize: 14, fontWeight: '800', color: colors.primary },
    personRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
    personMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
    personName: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
    msgBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
});
