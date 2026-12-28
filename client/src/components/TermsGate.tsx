import React, { useState } from 'react';
import { Modal, View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { authAPI, consentAPI } from '../services/api';
import BirthDateField, { birthDateProblem } from './BirthDateField';
import { openLegalPage, isoDay } from '../constants/legal';
import { SPACING, FONT_SIZES, FORM_MAX_WIDTH } from '../constants/theme';

/**
 * Shown once to anyone signed in who hasn't agreed to the current Terms and Privacy Policy:
 * accounts from before the policies existed, new Google sign-ins from the login screen, and
 * everyone again after an important change. The only ways out are agreeing or logging out.
 */
export default function TermsGate({ visible, onAgreed, onLogOut, askBirthDate }: { visible: boolean; onAgreed: () => void; onLogOut: () => void; askBirthDate?: boolean }) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = getStyles(colors);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [dob, setDob] = useState<Date | null>(null);
    const [tooYoung, setTooYoung] = useState(false);

    const agree = async () => {
        if (askBirthDate) {
            const problem = birthDateProblem(dob);
            if (problem) { setError(problem); return; }
        }
        setSaving(true);
        setError('');
        try {
            if (askBirthDate && dob) {
                try {
                    await consentAPI.setBirthDate(isoDay(dob));
                } catch (e: any) {
                    if (e?.response?.data?.code === 'UNDER_MIN_AGE') { setTooYoung(true); return; }
                    // Already saved on an earlier try: carry on
                    if (e?.response?.status !== 409) throw e;
                }
            }
            await authAPI.acceptTerms();
            onAgreed();
        } catch (e: any) {
            setError(e?.response?.data?.error || 'Could not save. Check your connection and try again.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={() => {}} statusBarTranslucent>
            <View style={[styles.root, { paddingTop: insets.top + SPACING.lg, paddingBottom: insets.bottom + SPACING.md }]}>
                <ScrollView contentContainerStyle={styles.content}>
                    <View style={styles.icon}><Ionicons name="document-text-outline" size={34} color={colors.primary} /></View>
                    <Text style={styles.title}>Our Terms and Privacy Policy</Text>
                    <Text style={styles.body}>
                        To keep using Pointer, please read and agree to our Terms of Service and Privacy Policy. They explain the rules for buying, selling and posting on Pointer, what information we collect, who can see it, and how to delete your account.
                    </Text>
                    <TouchableOpacity style={styles.linkRow} onPress={() => openLegalPage('terms')} accessibilityRole="link">
                        <Ionicons name="reader-outline" size={20} color={colors.primary} />
                        <Text style={styles.linkText}>Read the Terms of Service</Text>
                        <Ionicons name="open-outline" size={16} color={colors.textTertiary} />
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.linkRow} onPress={() => openLegalPage('privacy')} accessibilityRole="link">
                        <Ionicons name="shield-checkmark-outline" size={20} color={colors.primary} />
                        <Text style={styles.linkText}>Read the Privacy Policy</Text>
                        <Ionicons name="open-outline" size={16} color={colors.textTertiary} />
                    </TouchableOpacity>
                    {askBirthDate ? (
                        <>
                            <Text style={styles.label}>Your date of birth</Text>
                            <BirthDateField value={dob} onChange={d => { setDob(d); setError(''); }} disabled={saving} />
                            <Text style={styles.hint}>Pointer is for people aged 13 and over. If you are under 18, a parent or guardian will need to agree before you can chat, call or share your location.</Text>
                        </>
                    ) : null}
                    {tooYoung ? <Text style={styles.error}>Sorry, you must be at least 13 years old to use Pointer. Please log out.</Text> : null}
                    {error ? <Text style={styles.error}>{error}</Text> : null}
                </ScrollView>
                <View style={styles.actions}>
                    <TouchableOpacity style={[styles.agree, tooYoung && { opacity: 0.4 }]} onPress={agree} disabled={saving || tooYoung} accessibilityRole="button">
                        {saving ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.agreeText}>I agree</Text>}
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.logout} onPress={onLogOut} disabled={saving} accessibilityRole="button">
                        <Text style={styles.logoutText}>Log out</Text>
                    </TouchableOpacity>
                </View>
            </View>
        </Modal>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background, paddingHorizontal: SPACING.lg },
    content: { gap: SPACING.md, width: '100%', maxWidth: FORM_MAX_WIDTH, alignSelf: 'center', paddingTop: SPACING.xl },
    icon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    title: { fontSize: FONT_SIZES.xl, fontWeight: '900', color: colors.textPrimary },
    body: { fontSize: FONT_SIZES.md, lineHeight: 23, color: colors.textSecondary },
    linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: SPACING.md, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    linkText: { flex: 1, fontSize: FONT_SIZES.md, fontWeight: '700', color: colors.textPrimary },
    error: { color: colors.error, fontSize: FONT_SIZES.sm },
    label: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary, marginTop: SPACING.sm },
    hint: { fontSize: FONT_SIZES.sm, lineHeight: 19, color: colors.textSecondary },
    actions: { gap: SPACING.sm, width: '100%', maxWidth: FORM_MAX_WIDTH, alignSelf: 'center' },
    agree: { minHeight: 52, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    agreeText: { color: colors.textInverse, fontWeight: '900', fontSize: FONT_SIZES.md },
    logout: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    logoutText: { color: colors.textSecondary, fontWeight: '700' },
});
