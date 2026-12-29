import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Switch, TouchableOpacity } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../context/ThemeContext';
import { promotionAPI } from '../services/api';
import { toast } from '../store/toastStore';

/**
 * "Promote this" on the upload screens (posts, Showcase videos, events, homes, communities).
 * Sends a request to Pointer; an admin accepts it and arranges payment outside the app.
 * Draws nothing while requests are switched off on the server (the default for now).
 */

export type RequestType = 'post' | 'showcase' | 'event' | 'listing' | 'community';
export interface PromoteChoice { on: boolean; days: number }
export const NO_PROMOTION: PromoteChoice = { on: false, days: 7 };

type Options = { enabled: boolean; days: number[]; prices: Record<string, { days7: number; days30: number }> };
let cached: { at: number; data: Options } | null = null;
const CACHE_MS = 10 * 60 * 1000;

/** Whether requests are open, the lengths on offer and the rate card. Never throws. */
export function usePromotionRequestOptions(): Options | null {
    const [opts, setOpts] = useState<Options | null>(cached && Date.now() - cached.at < CACHE_MS ? cached.data : null);
    useEffect(() => {
        if (cached && Date.now() - cached.at < CACHE_MS) return;
        let live = true;
        promotionAPI.requestOptions()
            .then(res => {
                const data: Options = { enabled: Boolean(res.data?.enabled), days: res.data?.days || [], prices: res.data?.prices || {} };
                cached = { at: Date.now(), data };
                if (live) setOpts(data);
            })
            .catch(() => { if (live) setOpts({ enabled: false, days: [], prices: {} }); });
        return () => { live = false; };
    }, []);
    return opts;
}

const naira = (n: number) => `₦${Math.round(Number(n) || 0).toLocaleString('en-NG')}`;
const NOUN: Record<RequestType, string> = {
    post: 'post', showcase: 'video', event: 'event', listing: 'home', community: 'community',
};

export function PromoteRequestToggle({ type, value, onChange }: { type: RequestType; value: PromoteChoice; onChange: (c: PromoteChoice) => void }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const opts = usePromotionRequestOptions();
    if (!opts?.enabled || !opts.days.length) return null;
    const prices = opts.prices[type];
    const price = (d: number) => (d === 7 ? prices?.days7 : d === 30 ? prices?.days30 : undefined);

    return (
        <View style={styles.box}>
            <View style={styles.row}>
                <Ionicons name="megaphone-outline" size={20} color={colors.primary} />
                <View style={{ flex: 1 }}>
                    <Text style={styles.title}>Promote this {NOUN[type]}</Text>
                    <Text style={styles.sub}>Ask Pointer to feature it so more people see it.</Text>
                </View>
                <Switch value={value.on} onValueChange={on => onChange({ ...value, on })}
                    trackColor={{ true: colors.primary, false: colors.border }} thumbColor="#fff"
                    accessibilityLabel={`Promote this ${NOUN[type]}`} />
            </View>
            {value.on ? (
                <>
                    <View style={styles.chips}>
                        {opts.days.map(d => (
                            <TouchableOpacity key={d} style={[styles.chip, value.days === d && styles.chipOn]} onPress={() => onChange({ ...value, days: d })}
                                accessibilityRole="radio" accessibilityState={{ selected: value.days === d }}>
                                <Text style={[styles.chipText, value.days === d && styles.chipTextOn]}>
                                    {d} days{price(d) ? ` · from ${naira(price(d)!)}` : ''}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                    <Text style={styles.sub}>
                        Nothing is charged here. Pointer reviews your request and emails you the price and how to pay.
                        The promotion starts once the payment is confirmed.
                    </Text>
                </>
            ) : null}
        </View>
    );
}

/** Send the request after the item is saved. Never throws; tells the user how it went. */
export async function sendPromotionRequest(type: RequestType, targetId: string | undefined | null, choice: PromoteChoice) {
    if (!choice.on || !targetId) return;
    try {
        await promotionAPI.request({ type, targetId, days: choice.days });
        toast.success('Promotion request sent. Pointer will email you about it.');
    } catch (e: any) {
        toast.error(e?.response?.data?.error || 'Saved, but the promotion request could not be sent. Try again from support.');
    }
}

const getStyles = (colors: any) => StyleSheet.create({
    box: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    title: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
    sub: { fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
    chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
    chipTextOn: { color: '#fff' },
});
