import React, { useCallback, useEffect, useState } from 'react';
import { Modal, View, Text, StyleSheet, TouchableOpacity, TextInput, ActivityIndicator, ScrollView, Platform } from 'react-native';
import { KeyboardAvoidingView, KeyboardScroll } from './Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { consentAPI } from '../services/api';
import { useConsentStore } from '../store/consentStore';
import { toast } from '../store/toastStore';
import { confirmAction } from '../utils/alert';
import { SPACING, FONT_SIZES } from '../constants/theme';

/**
 * For people aged 13–17: explains that chats, calls and location features need a parent's or
 * guardian's consent, and lets them ask, either in the parent's own Pointer account or by email.
 */
export function ConsentPromptModal() {
    const { colors } = useTheme();
    const styles = getStyles(colors);
    const insets = useSafeAreaInsets();
    const { promptVisible, closePrompt, summary, emailAvailable, load } = useConsentStore();
    const [method, setMethod] = useState<'app' | 'email' | null>(null);
    const [value, setValue] = useState('');
    const [sending, setSending] = useState(false);

    useEffect(() => { if (!promptVisible) { setMethod(null); setValue(''); } }, [promptVisible]);

    const consent = summary?.consent;
    const pending = consent?.status === 'pending';

    const send = async () => {
        setSending(true);
        try {
            if (method === 'app') await consentAPI.requestApp(value.trim());
            else await consentAPI.requestEmail(value.trim());
            toast.success(method === 'app' ? 'Request sent to your parent or guardian' : 'Email sent to your parent or guardian');
            setMethod(null); setValue('');
            await load();
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not send. Please try again.');
        } finally { setSending(false); }
    };

    return (
        <Modal visible={promptVisible} transparent animationType="fade" onRequestClose={closePrompt} statusBarTranslucent>
            <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={[styles.card, { marginBottom: insets.bottom }]}>
                    <KeyboardScroll contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
                        <View style={styles.icon}><Ionicons name="people-outline" size={30} color={colors.primary} /></View>
                        <Text style={styles.title}>Ask a parent or guardian</Text>
                        <Text style={styles.text}>
                            Because you're under 18, a parent or guardian needs to agree before you can chat, call or use location features on Pointer. Everything else is open to you.
                        </Text>
                        <Text style={styles.muted}>You can always message Pointer Customer Support.</Text>

                        {pending && !method ? (
                            <View style={styles.box}>
                                <Ionicons name="time-outline" size={18} color={colors.textPrimary} />
                                <Text style={[styles.text, { flex: 1, textAlign: 'left' }]}>
                                    Waiting for {consent.method === 'email' ? `the email sent to ${consent.parentEmail}` : (consent.parentName || 'your parent or guardian')} to answer.
                                </Text>
                            </View>
                        ) : null}
                        {consent?.status === 'declined' && !method ? <Text style={[styles.muted, { color: colors.error }]}>Your last request was declined.</Text> : null}
                        {consent?.status === 'revoked' && !method ? <Text style={[styles.muted, { color: colors.error }]}>Your parent or guardian withdrew their consent.</Text> : null}

                        {!method ? (
                            <>
                                <Text style={styles.label}>{pending ? 'Ask again, or another way' : 'How should they agree?'}</Text>
                                <TouchableOpacity style={styles.option} onPress={() => setMethod('app')} accessibilityRole="button">
                                    <Ionicons name="phone-portrait-outline" size={22} color={colors.primary} />
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.optionTitle}>They have Pointer</Text>
                                        <Text style={styles.muted}>They approve in their own Pointer account</Text>
                                    </View>
                                    <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
                                </TouchableOpacity>
                                {emailAvailable ? (
                                    <TouchableOpacity style={styles.option} onPress={() => setMethod('email')} accessibilityRole="button">
                                        <Ionicons name="mail-outline" size={22} color={colors.primary} />
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.optionTitle}>Send them an email</Text>
                                            <Text style={styles.muted}>They agree from a link, no app needed</Text>
                                        </View>
                                        <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
                                    </TouchableOpacity>
                                ) : null}
                            </>
                        ) : (
                            <>
                                <Text style={styles.label}>{method === 'app' ? "Their Pointer username or phone number" : "Their email address"}</Text>
                                <TextInput
                                    style={styles.input}
                                    value={value}
                                    onChangeText={setValue}
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                    keyboardType={method === 'email' ? 'email-address' : 'default'}
                                    placeholder={method === 'app' ? '@username or 080…' : 'parent@example.com'}
                                    placeholderTextColor={colors.textTertiary}
                                    maxLength={method === 'app' ? 60 : 200}
                                />
                                <View style={styles.row}>
                                    <TouchableOpacity style={[styles.btn, styles.ghost]} onPress={() => setMethod(null)}><Text style={styles.ghostText}>Back</Text></TouchableOpacity>
                                    <TouchableOpacity style={[styles.btn, styles.primary, (!value.trim() || sending) && { opacity: 0.5 }]} disabled={!value.trim() || sending} onPress={send}>
                                        {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Send request</Text>}
                                    </TouchableOpacity>
                                </View>
                            </>
                        )}
                    </KeyboardScroll>
                    {!method ? (
                        <TouchableOpacity style={[styles.btn, styles.ghost, { marginTop: 12, flex: 0 }]} onPress={closePrompt} accessibilityRole="button">
                            <Text style={styles.ghostText}>Close</Text>
                        </TouchableOpacity>
                    ) : null}
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

/** For parents and guardians: requests to approve, and teens they have approved (can withdraw). */
export function ParentRequestsModal() {
    const { colors } = useTheme();
    const styles = getStyles(colors);
    const insets = useSafeAreaInsets();
    const { parentVisible, closeParent } = useConsentStore();
    const [requests, setRequests] = useState<any[] | null>(null);
    const [children, setChildren] = useState<any[]>([]);
    const [answering, setAnswering] = useState<any | null>(null);
    const [relationship, setRelationship] = useState<'parent' | 'guardian'>('parent');
    const [confirm, setConfirm] = useState(false);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            const [r, c] = await Promise.all([consentAPI.requests(), consentAPI.children()]);
            setRequests(r.data?.requests || []);
            setChildren(c.data?.children || []);
        } catch { setRequests([]); }
    }, []);
    useEffect(() => { if (parentVisible) { setRequests(null); load(); } else { setAnswering(null); setConfirm(false); } }, [parentVisible, load]);

    const respond = async (decision: 'approve' | 'decline') => {
        if (!answering) return;
        setBusy(true);
        try {
            await consentAPI.respond(answering.id, decision === 'approve' ? { decision, relationship, confirm: true } : { decision });
            toast.success(decision === 'approve' ? 'Consent given' : 'Declined');
            setAnswering(null); setConfirm(false);
            load();
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not save');
        } finally { setBusy(false); }
    };

    const revoke = (c: any) => confirmAction('Withdraw consent?', `${c.name} will no longer be able to chat, call or use location features.`, async () => {
        try { await consentAPI.revoke(c.uid); toast.success('Consent withdrawn'); load(); }
        catch (e: any) { toast.error(e?.response?.data?.error || 'Could not withdraw'); }
    }, 'Withdraw');

    return (
        <Modal visible={parentVisible} transparent animationType="fade" onRequestClose={closeParent} statusBarTranslucent>
            <View style={styles.backdrop}>
                <View style={[styles.card, { marginBottom: insets.bottom, maxHeight: '85%' }]}>
                    <KeyboardScroll contentContainerStyle={{ gap: 10 }}>
                        <Text style={styles.title}>Parent or guardian consent</Text>
                        {requests === null ? <ActivityIndicator color={colors.primary} /> : null}

                        {answering ? (
                            <>
                                <Text style={styles.text}>
                                    <Text style={{ fontWeight: '900' }}>{answering.teenName}</Text> is under 18 and wants to chat, call and use location features (like directions to businesses) on Pointer.
                                </Text>
                                <Text style={styles.label}>You are their</Text>
                                <View style={styles.row}>
                                    {(['parent', 'guardian'] as const).map(r => (
                                        <TouchableOpacity key={r} style={[styles.chip, relationship === r && styles.chipOn]} onPress={() => setRelationship(r)}>
                                            <Text style={[styles.chipText, relationship === r && { color: '#fff' }]}>{r === 'parent' ? 'Parent' : 'Legal guardian'}</Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                                <TouchableOpacity style={styles.checkRow} onPress={() => setConfirm(!confirm)} accessibilityRole="checkbox" accessibilityState={{ checked: confirm }}>
                                    <Ionicons name={confirm ? 'checkbox' : 'square-outline'} size={22} color={colors.primary} />
                                    <Text style={[styles.text, { flex: 1, textAlign: 'left' }]}>I am {answering.teenName}'s parent or legal guardian and I agree.</Text>
                                </TouchableOpacity>
                                <Text style={styles.muted}>You can withdraw consent at any time here (Settings → Parent or guardian consent).</Text>
                                <View style={styles.row}>
                                    <TouchableOpacity style={[styles.btn, styles.ghost]} disabled={busy} onPress={() => respond('decline')}><Text style={[styles.ghostText, { color: colors.error }]}>Decline</Text></TouchableOpacity>
                                    <TouchableOpacity style={[styles.btn, styles.primary, (!confirm || busy) && { opacity: 0.5 }]} disabled={!confirm || busy} onPress={() => respond('approve')}>
                                        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>I agree</Text>}
                                    </TouchableOpacity>
                                </View>
                                <TouchableOpacity onPress={() => setAnswering(null)}><Text style={styles.link}>Back</Text></TouchableOpacity>
                            </>
                        ) : (
                            <>
                                {requests && !requests.length && !children.length ? <Text style={styles.muted}>No requests. When a teenager asks for your consent, it will show here.</Text> : null}
                                {(requests || []).map(r => (
                                    <TouchableOpacity key={r.id} style={styles.option} onPress={() => { setAnswering(r); setConfirm(false); }}>
                                        <Ionicons name="person-circle-outline" size={26} color={colors.primary} />
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.optionTitle}>{r.teenName}</Text>
                                            <Text style={styles.muted}>Asking for your consent</Text>
                                        </View>
                                        <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
                                    </TouchableOpacity>
                                ))}
                                {children.length ? <Text style={styles.label}>You have agreed for</Text> : null}
                                {children.map(c => (
                                    <View key={c.uid} style={styles.option}>
                                        <Ionicons name="checkmark-circle-outline" size={24} color={colors.success} />
                                        <Text style={[styles.optionTitle, { flex: 1 }]}>{c.name}</Text>
                                        <TouchableOpacity onPress={() => revoke(c)}><Text style={[styles.link, { color: colors.error }]}>Withdraw</Text></TouchableOpacity>
                                    </View>
                                ))}
                            </>
                        )}
                    </KeyboardScroll>
                    {!answering ? (
                        <TouchableOpacity style={[styles.btn, styles.ghost, { marginTop: 12, flex: 0 }]} onPress={closeParent}><Text style={styles.ghostText}>Close</Text></TouchableOpacity>
                    ) : null}
                </View>
            </View>
        </Modal>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: SPACING.md },
    card: { width: '100%', maxWidth: 440, alignSelf: 'center', borderRadius: 20, backgroundColor: colors.background, padding: SPACING.lg },
    icon: { alignSelf: 'center', width: 60, height: 60, borderRadius: 30, backgroundColor: colors.surfaceLight, alignItems: 'center', justifyContent: 'center' },
    title: { fontSize: FONT_SIZES.lg, fontWeight: '900', color: colors.textPrimary, textAlign: 'center' },
    text: { fontSize: 15, lineHeight: 21, color: colors.textPrimary, textAlign: 'center' },
    muted: { fontSize: 13, color: colors.textSecondary, textAlign: 'center' },
    label: { fontSize: 13, fontWeight: '900', color: colors.textPrimary, marginTop: 6 },
    box: { flexDirection: 'row', gap: 8, padding: 12, borderRadius: 12, backgroundColor: colors.surfaceLight, alignItems: 'center' },
    option: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    optionTitle: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
    input: { minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, color: colors.textPrimary, backgroundColor: colors.surface },
    row: { flexDirection: 'row', gap: 8 },
    btn: { flex: 1, minHeight: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    primary: { backgroundColor: colors.primary },
    btnText: { color: '#fff', fontWeight: '900' },
    ghost: { borderWidth: 1, borderColor: colors.border },
    ghostText: { fontWeight: '800', color: colors.textPrimary },
    link: { fontSize: 14, fontWeight: '800', color: colors.primary, textAlign: 'center' },
    chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, borderWidth: 1, borderColor: colors.border },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontWeight: '800', color: colors.textPrimary },
    checkRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginTop: 4 },
});
