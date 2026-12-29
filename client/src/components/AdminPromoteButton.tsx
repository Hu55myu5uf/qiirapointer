import React, { useState } from 'react';
import { Text, TouchableOpacity, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../context/ThemeContext';
import { useAuthStore } from '../store/authStore';
import { PromoteThis, PromoteType, PromoteTarget } from '../screens/AdminPromotionsScreen';
import { SPACING } from '../constants/theme';

/**
 * Admin only: "Promote this" on an event, home or community page. Opens the new-promotion form
 * with the item already chosen. Draws nothing for everyone else.
 */
export default function AdminPromoteButton({ type, target }: { type: PromoteType; target: PromoteTarget | null }) {
    const { colors } = useTheme();
    const isAdmin = useAuthStore(s => s.realRole === 'admin' || s.userRole === 'admin');
    const [open, setOpen] = useState(false);
    if (!isAdmin || !target?.id) return null;
    return (
        <>
            <TouchableOpacity style={[styles.btn, { borderColor: colors.primary }]} onPress={() => setOpen(true)}
                accessibilityRole="button" accessibilityLabel="Promote this">
                <Ionicons name="megaphone-outline" size={18} color={colors.primary} />
                <Text style={[styles.text, { color: colors.primary }]}>Promote this (admin)</Text>
            </TouchableOpacity>
            {open ? <PromoteThis type={type} target={target} onClose={() => setOpen(false)} /> : null}
        </>
    );
}

const styles = StyleSheet.create({
    btn: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44,
        borderRadius: 12, borderWidth: 1, marginHorizontal: SPACING.md, marginVertical: SPACING.sm,
    },
    text: { fontSize: 14, fontWeight: '800' },
});
