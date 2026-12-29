import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Switch, TouchableOpacity, Modal, ActivityIndicator } from 'react-native';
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

// ------------------------------------------------------------------ status on your own posts

export interface MyPromotionItem {
    kind: 'request' | 'promotion'; id: string; type: string; targetId: string | null;
    state: 'requested' | 'awaiting_payment' | 'scheduled' | 'live' | 'paused'; startAt?: string; endAt?: string; days?: number;
}

/** Your pending requests and unfinished promotions, by the item they are for. Reload with refresh(). */
export function useMyPromotions(enabled = true) {
    const [byTarget, setByTarget] = useState<Map<string, MyPromotionItem>>(new Map());
    const [tick, setTick] = useState(0);
    useEffect(() => {
        if (!enabled) return;
        let live = true;
        promotionAPI.mine().then(res => {
            if (!live) return;
            const map = new Map<string, MyPromotionItem>();
            for (const it of (res.data?.items || []) as MyPromotionItem[]) {
                if (!it.targetId) continue;
                // A promotion counts for more than a request for the same item
                if (!map.has(it.targetId) || it.kind === 'promotion') map.set(it.targetId, it);
            }
            setByTarget(map);
        }).catch(() => {});
        return () => { live = false; };
    }, [enabled, tick]);
    return { byTarget, refresh: () => setTick(t => t + 1) };
}

const shortDate = (iso?: string) => {
    const d = new Date(iso || '');
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

export function promotionLabel(it?: MyPromotionItem | null): string {
    if (!it) return 'Promote';
    switch (it.state) {
        case 'requested': return 'Requested';
        case 'awaiting_payment': return 'Awaiting payment';
        case 'scheduled': return `Starts ${shortDate(it.startAt)}`;
        case 'live': return `Promoted · ends ${shortDate(it.endAt)}`;
        case 'paused': return 'Promotion paused';
        default: return 'Promote';
    }
}

/**
 * What a vendor can do about promoting one of their posts: ask for it (when requests are on),
 * withdraw the request, cancel an unpaid promotion, or stop a running one.
 */
export function PromotionSheet({ type, targetId, item, onClose, onChanged }: {
    type: RequestType; targetId: string; item?: MyPromotionItem | null; onClose: () => void; onChanged: () => void;
}) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const sheet = useMemo(() => getSheetStyles(colors), [colors]);
    const opts = usePromotionRequestOptions();
    const [choice, setChoice] = useState<PromoteChoice>({ on: true, days: 7 });
    const [busy, setBusy] = useState(false);
    const [confirming, setConfirming] = useState(false);

    const run = async (fn: () => Promise<any>, done: string) => {
        setBusy(true);
        try { await fn(); toast.success(done); onChanged(); onClose(); }
        catch (e: any) { toast.error(e?.response?.data?.error || 'Could not save'); }
        finally { setBusy(false); }
    };

    let body: React.ReactNode;
    if (!item) {
        const prices = opts?.prices?.[type];
        body = opts?.enabled ? (
            <>
                <Text style={sheet.text}>Ask Pointer to feature this {NOUN[type]} so more people see it.</Text>
                <View style={styles.chips}>
                    {opts.days.map(d => {
                        const p = d === 7 ? prices?.days7 : d === 30 ? prices?.days30 : undefined;
                        return (
                            <TouchableOpacity key={d} style={[styles.chip, choice.days === d && styles.chipOn]} onPress={() => setChoice({ on: true, days: d })}>
                                <Text style={[styles.chipText, choice.days === d && styles.chipTextOn]}>{d} days{p ? ` · from ${naira(p)}` : ''}</Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>
                <Text style={styles.sub}>Nothing is charged here. Pointer reviews your request and emails you the price and how to pay.</Text>
                <TouchableOpacity style={[sheet.primary, busy && { opacity: 0.6 }]} disabled={busy}
                    onPress={() => run(() => promotionAPI.request({ type, targetId, days: choice.days }), 'Request sent. Pointer will email you about it.')}>
                    {busy ? <ActivityIndicator color="#fff" /> : <Text style={sheet.primaryText}>Send request</Text>}
                </TouchableOpacity>
            </>
        ) : opts ? (
            <Text style={sheet.text}>Promotion requests aren't open yet.</Text>
        ) : <ActivityIndicator color={colors.primary} />;
    } else if (item.kind === 'request') {
        body = (
            <>
                <Text style={sheet.text}>You asked Pointer to promote this for {item.days} days. Pointer will email you once it is reviewed.</Text>
                <TouchableOpacity style={[sheet.danger, busy && { opacity: 0.6 }]} disabled={busy}
                    onPress={() => run(() => promotionAPI.withdrawRequest(item.id), 'Request withdrawn')}>
                    {busy ? <ActivityIndicator color={colors.error} /> : <Text style={sheet.dangerText}>Withdraw request</Text>}
                </TouchableOpacity>
            </>
        );
    } else {
        const unpaid = item.state === 'awaiting_payment';
        body = (
            <>
                <Text style={sheet.text}>
                    {unpaid ? 'This promotion is waiting for payment.'
                        : item.state === 'scheduled' ? `This promotion starts on ${shortDate(item.startAt)} and ends on ${shortDate(item.endAt)}.`
                        : item.state === 'paused' ? `This promotion is paused. It ends on ${shortDate(item.endAt)}.`
                        : `This post is being promoted until ${shortDate(item.endAt)}.`}
                </Text>
                {confirming ? (
                    <>
                        <Text style={styles.sub}>
                            {unpaid ? 'Cancel this promotion? Nothing has been paid.'
                                : 'Stop it now? It stops showing straight away and Pointer is told. Contact Pointer about any refund.'}
                        </Text>
                        <View style={sheet.row}>
                            <TouchableOpacity style={sheet.ghost} onPress={() => setConfirming(false)}><Text style={styles.chipText}>Keep it</Text></TouchableOpacity>
                            <TouchableOpacity style={[sheet.danger, { flex: 1 }, busy && { opacity: 0.6 }]} disabled={busy}
                                onPress={() => run(() => promotionAPI.stopMine(item.id), unpaid ? 'Promotion cancelled' : 'Promotion stopped')}>
                                {busy ? <ActivityIndicator color={colors.error} /> : <Text style={sheet.dangerText}>{unpaid ? 'Cancel it' : 'Stop now'}</Text>}
                            </TouchableOpacity>
                        </View>
                    </>
                ) : (
                    <TouchableOpacity style={sheet.danger} onPress={() => setConfirming(true)}>
                        <Text style={sheet.dangerText}>{unpaid ? 'Cancel promotion' : 'Stop promotion'}</Text>
                    </TouchableOpacity>
                )}
            </>
        );
    }

    return (
        <Modal visible transparent animationType="fade" onRequestClose={onClose}>
            <TouchableOpacity style={sheet.backdrop} activeOpacity={1} onPress={onClose}>
                <TouchableOpacity activeOpacity={1} style={sheet.card}>
                    <View style={styles.row}>
                        <Ionicons name="megaphone-outline" size={20} color={colors.primary} />
                        <Text style={[styles.title, { flex: 1 }]}>{item ? promotionLabel(item) : `Promote this ${NOUN[type]}`}</Text>
                        <TouchableOpacity onPress={onClose} hitSlop={10} accessibilityLabel="Close"><Ionicons name="close" size={22} color={colors.textPrimary} /></TouchableOpacity>
                    </View>
                    {body}
                </TouchableOpacity>
            </TouchableOpacity>
        </Modal>
    );
}

const getSheetStyles = (colors: any) => StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 16 },
    card: { borderRadius: 16, backgroundColor: colors.background, padding: 16, gap: 10, width: '100%', maxWidth: 480, alignSelf: 'center' },
    text: { fontSize: 14, color: colors.textPrimary, lineHeight: 20 },
    row: { flexDirection: 'row', gap: 8 },
    primary: { minHeight: 46, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
    primaryText: { color: '#fff', fontWeight: '900' },
    danger: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: colors.error, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
    dangerText: { color: colors.error, fontWeight: '900' },
    ghost: { flex: 1, minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
});
