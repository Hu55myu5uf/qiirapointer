import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../context/ThemeContext';
import { vendorAPI } from '../services/api';
import { toast } from '../store/toastStore';

export type VendorReply = { text: string; createdAt?: string | null; updatedAt?: string | null } | null | undefined;

const MAX = 1000;

/**
 * The business's one public answer under a review. Everyone sees it; the business (or an
 * admin) can write, edit or delete it.
 */
export default function ReviewReply({ vendorId, reviewId, reply, canReply, businessName, onChange }: {
    vendorId: string;
    reviewId: string;
    reply: VendorReply;
    canReply: boolean;
    businessName?: string;
    onChange: (reply: VendorReply) => void;
}) {
    const { colors } = useTheme();
    const styles = getStyles(colors);
    const [editing, setEditing] = useState(false);
    const [text, setText] = useState('');
    const [saving, setSaving] = useState(false);

    const startEdit = () => { setText(reply?.text || ''); setEditing(true); };

    const save = async () => {
        const t = text.trim();
        if (!t) return;
        setSaving(true);
        try {
            const res = await vendorAPI.replyToReview(vendorId, reviewId, t);
            onChange(res.data?.vendorReply || { text: t });
            setEditing(false);
            toast.success(reply?.text ? 'Reply updated' : 'Reply posted');
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not save your reply');
        } finally {
            setSaving(false);
        }
    };

    const remove = () => {
        Alert.alert('Delete your reply?', 'It will be removed from this review for everyone.', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Delete',
                style: 'destructive',
                onPress: async () => {
                    try {
                        await vendorAPI.deleteReviewReply(vendorId, reviewId);
                        onChange(null);
                        toast.success('Reply deleted');
                    } catch (e: any) {
                        toast.error(e?.response?.data?.error || 'Could not delete your reply');
                    }
                },
            },
        ]);
    };

    if (editing) {
        return (
            <View style={styles.box}>
                <TextInput
                    style={styles.input}
                    value={text}
                    onChangeText={setText}
                    placeholder="Thank the customer or answer their concern…"
                    placeholderTextColor={colors.textTertiary}
                    multiline
                    maxLength={MAX}
                    autoFocus
                    accessibilityLabel="Your reply"
                />
                <View style={styles.row}>
                    <TouchableOpacity onPress={() => setEditing(false)} style={styles.ghostBtn} accessibilityRole="button">
                        <Text style={styles.ghostText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        onPress={save}
                        disabled={!text.trim() || saving}
                        style={[styles.primaryBtn, (!text.trim() || saving) && { opacity: 0.5 }]}
                        accessibilityRole="button"
                    >
                        {saving ? <ActivityIndicator size="small" color={colors.textInverse} /> : <Text style={styles.primaryText}>Post reply</Text>}
                    </TouchableOpacity>
                </View>
            </View>
        );
    }

    if (reply?.text) {
        return (
            <View style={styles.box}>
                <View style={styles.headRow}>
                    <Ionicons name="return-down-forward" size={14} color={colors.primary} />
                    <Text style={styles.label} numberOfLines={1}>Reply from {businessName || 'the business'}</Text>
                </View>
                <Text style={styles.body}>{reply.text}</Text>
                {canReply ? (
                    <View style={styles.row}>
                        <TouchableOpacity onPress={startEdit} accessibilityRole="button" hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                            <Text style={styles.link}>Edit</Text>
                        </TouchableOpacity>
                        <TouchableOpacity onPress={remove} accessibilityRole="button" hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                            <Text style={[styles.link, { color: colors.error }]}>Delete</Text>
                        </TouchableOpacity>
                    </View>
                ) : null}
            </View>
        );
    }

    if (!canReply) return null;
    return (
        <TouchableOpacity onPress={startEdit} style={styles.replyBtn} accessibilityRole="button" accessibilityLabel="Reply to this review">
            <Ionicons name="chatbubble-outline" size={14} color={colors.primary} />
            <Text style={styles.replyBtnText}>Reply</Text>
        </TouchableOpacity>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    box: {
        marginTop: 10,
        padding: 10,
        borderRadius: 10,
        backgroundColor: colors.surfaceLight,
        borderLeftWidth: 3,
        borderLeftColor: colors.primary,
        gap: 6,
    },
    headRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    label: { flex: 1, fontSize: 12, fontWeight: '800', color: colors.textPrimary },
    body: { fontSize: 13, lineHeight: 19, color: colors.textSecondary },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 16 },
    link: { fontSize: 12, fontWeight: '700', color: colors.primary },
    input: {
        minHeight: 70,
        maxHeight: 160,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 8,
        padding: 8,
        fontSize: 14,
        color: colors.textPrimary,
        backgroundColor: colors.surface,
        textAlignVertical: 'top',
    },
    ghostBtn: { paddingHorizontal: 12, minHeight: 36, justifyContent: 'center' },
    ghostText: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
    primaryBtn: { paddingHorizontal: 14, minHeight: 36, borderRadius: 18, justifyContent: 'center', backgroundColor: colors.primary },
    primaryText: { fontSize: 13, fontWeight: '800', color: colors.textInverse },
    replyBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, minHeight: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.primary },
    replyBtnText: { fontSize: 12, fontWeight: '700', color: colors.primary },
});
