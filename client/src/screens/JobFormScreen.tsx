import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ActivityIndicator, Modal, ScrollView, Switch, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAvoidingView, KeyboardScroll } from '../components/Keyboard';
import CategoryPickerModal from '../components/CategoryPickerModal';
import { useTheme } from '../context/ThemeContext';
import { useConsentStore } from '../store/consentStore';
import { jobAPI } from '../services/api';
import { toast } from '../store/toastStore';
import { SPACING, FONT_SIZES, BORDER_RADIUS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { NIGERIAN_STATES } from '../constants/listings';
import { JOB_WHEN, JOB_EXPIRY_CHOICES, SAFETY_TIP } from '../constants/jobs';

// Same check as the server, so people see the problem before sending
const CONTACT_RE = /(?:\+?\d[\s().-]*){8,}|[A-Za-z0-9._%+-]+\s*@\s*[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(?:https?:\/\/|www\.)\S+|\bwa\.me\b/i;
const digits = (s: string) => s.replace(/[^\d]/g, '');

/** Post a job, or edit one (route.params.job). */
export default function JobFormScreen({ navigation, route }: any) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const editing = route?.params?.job || null;
    const ageStatus = useConsentStore(s => s.summary?.ageStatus);

    const [title, setTitle] = useState(editing?.title || '');
    const [description, setDescription] = useState(editing?.description || '');
    const [category, setCategory] = useState(editing?.category || '');
    const [state, setState] = useState(editing?.state || '');
    const [city, setCity] = useState(editing?.city || '');
    const [when, setWhen] = useState(editing?.when || 'this_week');
    const [budgetMin, setBudgetMin] = useState(editing?.budgetMin != null ? String(editing.budgetMin) : '');
    const [budgetMax, setBudgetMax] = useState(editing?.budgetMax != null ? String(editing.budgetMax) : '');
    const [expiryDays, setExpiryDays] = useState(14);
    const [useLocation, setUseLocation] = useState(false);
    const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
    const [catOpen, setCatOpen] = useState(false);
    const [stateOpen, setStateOpen] = useState(false);
    const [saving, setSaving] = useState(false);

    if (ageStatus === 'teen') {
        return (
            <View style={[styles.center, { backgroundColor: colors.background }]}>
                <Ionicons name="briefcase-outline" size={46} color={colors.textTertiary} />
                <Text style={styles.blockTitle}>Posting jobs is for people aged 18 and over</Text>
                <Text style={styles.hint}>You can still look at jobs. Ask a parent or guardian to post one for you.</Text>
            </View>
        );
    }

    const toggleLocation = async (on: boolean) => {
        if (!on) { setUseLocation(false); setCoords(null); return; }
        const perm = await Location.requestForegroundPermissionsAsync();
        if (!perm.granted) { toast.error('Location permission is needed for this'); return; }
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
        if (!pos) { toast.error('Could not find your location'); return; }
        setCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        setUseLocation(true);
    };

    const contactIn = [title, description, city].some(t => CONTACT_RE.test(t));
    const problem =
        title.trim().length < 5 ? 'Give the job a short title' :
        description.trim().length < 15 ? 'Describe what you need' :
        !category ? 'Choose a category' :
        !state ? 'Choose a state' :
        contactIn ? 'Leave out phone numbers, emails and links: vendors will message you in Pointer' :
        budgetMin && budgetMax && Number(digits(budgetMax)) < Number(digits(budgetMin)) ? 'The highest budget must be more than the lowest' :
        null;

    const save = async () => {
        if (problem) { toast.error(problem); return; }
        setSaving(true);
        try {
            const body: any = {
                title: title.trim(), description: description.trim(), state, city: city.trim(), when,
                budgetMin: budgetMin ? Number(digits(budgetMin)) : null,
                budgetMax: budgetMax ? Number(digits(budgetMax)) : null,
            };
            if (editing) {
                if (useLocation && coords) body.location = coords;
                await jobAPI.update(editing.id, body);
                toast.success('Job updated');
                navigation.goBack();
            } else {
                body.category = category;
                body.expiryDays = expiryDays;
                if (useLocation && coords) body.location = coords;
                const res = await jobAPI.create(body);
                const n = res.data?.job?.alertedCount || 0;
                toast.success(n ? `Job posted. ${n} vendor${n === 1 ? '' : 's'} nearby ${n === 1 ? 'was' : 'were'} alerted.` : 'Job posted');
                navigation.replace('JobDetail', { jobId: res.data?.job?.id });
            }
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not save the job');
        } finally {
            setSaving(false);
        }
    };

    const moneyInput = (value: string, set: (v: string) => void, placeholder: string) => (
        <View style={styles.moneyBox}>
            <Text style={styles.naira}>₦</Text>
            <TextInput
                value={value ? Number(digits(value)).toLocaleString('en-NG') : ''}
                onChangeText={t => set(digits(t).slice(0, 10))}
                placeholder={placeholder}
                placeholderTextColor={colors.textTertiary}
                keyboardType="number-pad"
                style={styles.moneyInput}
            />
        </View>
    );

    return (
        <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <KeyboardScroll contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled">
                <Text style={styles.label}>What do you need?</Text>
                <TextInput value={title} onChangeText={setTitle} maxLength={90} placeholder="e.g. Plumber to fix a leaking sink" placeholderTextColor={colors.textTertiary} style={styles.input} />

                <Text style={styles.label}>Details</Text>
                <TextInput
                    value={description} onChangeText={setDescription} maxLength={1500} multiline
                    placeholder="Describe the job: what, where in the house or office, any sizes or quantities…"
                    placeholderTextColor={colors.textTertiary} style={[styles.input, styles.multiline]} textAlignVertical="top"
                />
                <Text style={styles.counter}>{description.length}/1500</Text>

                <Text style={styles.label}>Category</Text>
                <TouchableOpacity style={[styles.input, styles.pick, editing && { opacity: 0.6 }]} onPress={() => !editing && setCatOpen(true)} disabled={!!editing}>
                    <Text style={[styles.pickText, !category && { color: colors.textTertiary }]} numberOfLines={1}>{category || 'Choose the kind of business you need'}</Text>
                    <Ionicons name="chevron-down" size={18} color={colors.textTertiary} />
                </TouchableOpacity>
                {editing ? <Text style={styles.hint}>The category can't be changed after posting.</Text> : null}

                <View style={styles.row2}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.label}>State</Text>
                        <TouchableOpacity style={[styles.input, styles.pick]} onPress={() => setStateOpen(true)}>
                            <Text style={[styles.pickText, !state && { color: colors.textTertiary }]}>{state || 'Choose'}</Text>
                            <Ionicons name="chevron-down" size={18} color={colors.textTertiary} />
                        </TouchableOpacity>
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.label}>Area / city</Text>
                        <TextInput value={city} onChangeText={setCity} maxLength={60} placeholder="e.g. Ikeja" placeholderTextColor={colors.textTertiary} style={styles.input} />
                    </View>
                </View>

                <View style={styles.switchRow}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.switchTitle}>Alert vendors close to me</Text>
                        <Text style={styles.hint}>Uses your current location to find vendors within about 60 km. Your exact location is never shown.</Text>
                    </View>
                    <Switch value={useLocation} onValueChange={toggleLocation} trackColor={{ true: colors.primary, false: colors.border }} thumbColor="#fff" />
                </View>

                <Text style={styles.label}>When do you need it?</Text>
                <View style={styles.chips}>
                    {JOB_WHEN.map(w => (
                        <TouchableOpacity key={w.key} style={[styles.chip, when === w.key && styles.chipOn]} onPress={() => setWhen(w.key)}>
                            <Text style={[styles.chipText, when === w.key && styles.chipTextOn]}>{w.label}</Text>
                        </TouchableOpacity>
                    ))}
                </View>

                <Text style={styles.label}>Budget (optional)</Text>
                <View style={styles.row2}>
                    {moneyInput(budgetMin, setBudgetMin, 'From')}
                    {moneyInput(budgetMax, setBudgetMax, 'To')}
                </View>
                <Text style={styles.hint}>You agree and pay the vendor yourself. Pointer never takes payment for jobs.</Text>

                {!editing ? (
                    <>
                        <Text style={styles.label}>Keep it up for</Text>
                        <View style={styles.chips}>
                            {JOB_EXPIRY_CHOICES.map(d => (
                                <TouchableOpacity key={d} style={[styles.chip, expiryDays === d && styles.chipOn]} onPress={() => setExpiryDays(d)}>
                                    <Text style={[styles.chipText, expiryDays === d && styles.chipTextOn]}>{d} days</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    </>
                ) : null}

                <View style={styles.tip}>
                    <Ionicons name="shield-checkmark-outline" size={16} color={colors.primary} />
                    <Text style={styles.tipText}>{SAFETY_TIP}</Text>
                </View>

                {contactIn ? <Text style={styles.warn}>Please remove phone numbers, emails and links. Vendors will message you in Pointer.</Text> : null}

                <TouchableOpacity style={[styles.submit, (saving || !!problem) && { opacity: 0.6 }]} onPress={save} disabled={saving} accessibilityRole="button">
                    {saving ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.submitText}>{editing ? 'Save changes' : 'Post job'}</Text>}
                </TouchableOpacity>
            </KeyboardScroll>

            <CategoryPickerModal
                visible={catOpen}
                onClose={() => setCatOpen(false)}
                onSelectCategory={(c) => { setCategory(c); setCatOpen(false); }}
                selectedCategory={category}
                allowSubcategories={false}
                title="What kind of business do you need?"
                subtitle="Vendors in this category will be alerted"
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
        </KeyboardAvoidingView>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    content: { padding: SPACING.md, gap: 6, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: SPACING.lg, gap: SPACING.sm },
    blockTitle: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary, textAlign: 'center' },
    label: { fontSize: 13, fontWeight: '800', color: colors.textPrimary, marginTop: SPACING.sm },
    input: { minHeight: 46, borderRadius: BORDER_RADIUS.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 12, color: colors.textPrimary, fontSize: 15 },
    multiline: { minHeight: 120, paddingTop: 12 },
    counter: { fontSize: 11, color: colors.textTertiary, textAlign: 'right' },
    pick: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    pickText: { flex: 1, fontSize: 15, color: colors.textPrimary },
    hint: { fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
    row2: { flexDirection: 'row', gap: SPACING.sm },
    switchRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, marginTop: SPACING.sm, padding: 12, borderRadius: BORDER_RADIUS.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    switchTitle: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 14, minHeight: 36, borderRadius: 18, justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
    chipTextOn: { color: colors.textInverse },
    moneyBox: { flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 46, borderRadius: BORDER_RADIUS.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 12 },
    naira: { fontSize: 15, fontWeight: '800', color: colors.textSecondary, marginRight: 4 },
    moneyInput: { flex: 1, color: colors.textPrimary, fontSize: 15, paddingVertical: 10 },
    tip: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: BORDER_RADIUS.lg, backgroundColor: colors.surfaceLight, marginTop: SPACING.md },
    tipText: { flex: 1, fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
    warn: { fontSize: 13, fontWeight: '700', color: colors.error, marginTop: SPACING.sm },
    submit: { marginTop: SPACING.md, minHeight: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
    submitText: { color: colors.textInverse, fontWeight: '800', fontSize: 16 },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: SPACING.md },
    sheetTitle: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary, marginBottom: SPACING.sm },
    sheetRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44, borderBottomWidth: 1, borderBottomColor: colors.border },
    sheetRowText: { fontSize: 15, color: colors.textPrimary },
});
