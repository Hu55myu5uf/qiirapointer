import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../context/ThemeContext';
import { ageOn, MIN_AGE } from '../constants/legal';
import { SPACING, FONT_SIZES } from '../constants/theme';

const DEFAULT_PICK = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 18); return d; };

/** Error text for a picked date of birth, or '' when it is fine. */
export function birthDateProblem(d: Date | null) {
    if (!d) return 'Please enter your date of birth.';
    if (d.getTime() > Date.now() || d.getFullYear() < 1900) return 'Please enter a real date of birth.';
    if (ageOn(d) < MIN_AGE) return `You must be at least ${MIN_AGE} years old to use Pointer.`;
    return '';
}

/** A tappable "Date of birth" row that opens the system date picker. */
export default function BirthDateField({ value, onChange, disabled }: { value: Date | null; onChange: (d: Date) => void; disabled?: boolean }) {
    const { colors } = useTheme();
    const styles = getStyles(colors);
    const [iosOpen, setIosOpen] = useState(false);
    const today = new Date();
    const min = new Date(1900, 0, 1);

    const open = () => {
        if (disabled) return;
        if (Platform.OS === 'android') {
            DateTimePickerAndroid.open({
                value: value || DEFAULT_PICK(), mode: 'date', maximumDate: today, minimumDate: min,
                onChange: (ev, d) => { if (ev.type === 'set' && d) onChange(d); },
            });
        } else setIosOpen(v => !v);
    };

    const label = value
        ? value.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
        : 'Choose your date of birth';

    return (
        <View>
            <TouchableOpacity style={styles.row} onPress={open} disabled={disabled} accessibilityRole="button" accessibilityLabel="Date of birth">
                <Ionicons name="calendar-outline" size={20} color={colors.textSecondary} />
                <Text style={[styles.text, !value && styles.placeholder]}>{label}</Text>
                <Ionicons name="chevron-down" size={16} color={colors.textTertiary} />
            </TouchableOpacity>
            {iosOpen ? (
                <DateTimePicker value={value || DEFAULT_PICK()} mode="date" display="spinner" maximumDate={today} minimumDate={min}
                    onChange={(_e, d) => { if (d) onChange(d); }} />
            ) : null}
        </View>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: SPACING.md, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    text: { flex: 1, fontSize: FONT_SIZES.md, color: colors.textPrimary },
    placeholder: { color: colors.textTertiary },
});
