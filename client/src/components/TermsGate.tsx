import React, { useState } from 'react';
import { Modal, View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { authAPI } from '../services/api';
import { openLegalPage } from '../constants/legal';
import { SPACING, FONT_SIZES, FORM_MAX_WIDTH } from '../constants/theme';

/**
 * Shown once to anyone signed in who hasn't agreed to the current Terms and Privacy Policy:
 * accounts from before the policies existed, new Google sign-ins from the login screen, and
 * everyone again after an important change. The only ways out are agreeing or logging out.
 */
export default function TermsGate({ visible, onAgreed, onLogOut }: { visible: boolean; onAgreed: () => void; onLogOut: () => void }) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = getStyles(colors);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const agree = async () => {
        setSaving(true);
        setError('');
        try {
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
                    {error ? <Text style={styles.error}>{error}</Text> : null}
                </ScrollView>
                <View style={styles.actions}>
                    <TouchableOpacity style={styles.agree} onPress={agree} disabled={saving} accessibilityRole="button">
                        {saving ? <ActivityIndicator color={colors.textInverse} /> : <Text style={styles.agreeText}>I am 18 or older and I agree</Text>}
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
    actions: { gap: SPACING.sm, width: '100%', maxWidth: FORM_MAX_WIDTH, alignSelf: 'center' },
    agree: { minHeight: 52, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    agreeText: { color: colors.textInverse, fontWeight: '900', fontSize: FONT_SIZES.md },
    logout: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    logoutText: { color: colors.textSecondary, fontWeight: '700' },
});
