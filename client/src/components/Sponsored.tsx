import React, { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, StyleProp, ViewStyle } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from '@react-navigation/native';
import { promotionAPI } from '../services/api';
import ReportModal from './ReportModal';

/**
 * Paid promotions in the app. Everything promoted is labelled "Sponsored" (or "Featured" for
 * events), with "Why am I seeing this?" and "Report ad". While promotions are switched off on the
 * server, the lists are empty and nothing here shows.
 */

export type Placement = 'feed' | 'showcase' | 'explore_top' | 'featured_vendors' | 'home_banner' | 'category_banner' | 'events_featured';

/** Live promotions for one place, reloaded whenever the screen comes into view. Never throws. */
export function useLivePromotions(placement: Placement, category?: string, enabled = true) {
    const [items, setItems] = useState<any[]>([]);
    useFocusEffect(useCallback(() => {
        let live = true;
        if (!enabled) { setItems([]); return; }
        promotionAPI.live(placement, category && category !== 'All' ? category : undefined)
            .then(res => { if (live) setItems(res.data?.promotions || []); })
            .catch(() => { if (live) setItems([]); });
        return () => { live = false; };
    }, [placement, category, enabled]));
    return items;
}

/**
 * Put sponsored items into a list: the first after `first` items, then one every `every` items
 * (so at most about 1 in 8). A copy keeps the real id (so likes, comments and sharing work) and
 * gets a `__promotion` marker; use promoKey() as the list key. If the same post is already in the
 * list, its fresh copy is used (likes stay in step).
 */
export function mergeSponsored<T extends { id: string }>(list: T[], promos: any[], first = 3, every = 8): T[] {
    if (!promos.length || !list.length) return list;
    const byId = new Map(list.map(x => [x.id, x]));
    const out: any[] = [];
    let next = 0;
    list.forEach((item, i) => {
        out.push(item);
        const position = i + 1;
        if (next < promos.length && position >= first && (position - first) % every === 0) {
            const promo = promos[next++];
            out.push({ ...(byId.get(promo.item?.id) || promo.item), __promotion: promo });
        }
    });
    return out as T[];
}

/** List key that keeps a sponsored copy apart from the same post shown normally. */
export const promoKey = (item: any) => (item?.__promotion ? `promo_${item.__promotion.id}` : String(item?.id));

const WHY_TEXT =
    'This is a paid promotion. Businesses pay Pointer to show their posts, stores or events to more people. ' +
    'It is not based on your messages or private information. Promotions are always labelled.';

export function explainSponsored() {
    Alert.alert('Why am I seeing this?', WHY_TEXT, [{ text: 'OK' }]);
}

/** What a report of this ad is about. */
function reportTarget(promo: any): { targetType: 'post' | 'vendor' | 'event'; targetId: string; targetUserId?: string; targetTitle?: string } | null {
    if (promo.type === 'post' || promo.type === 'showcase') {
        return { targetType: 'post', targetId: promo.targetId, targetUserId: promo.vendorId || undefined, targetTitle: `Sponsored post` };
    }
    if (promo.type === 'event') return { targetType: 'event', targetId: promo.targetId, targetTitle: promo.item?.title };
    const vendorId = promo.type === 'vendor' ? promo.targetId : (promo.link?.kind === 'vendor' ? promo.link.id : promo.vendorId);
    return vendorId ? { targetType: 'vendor', targetId: vendorId, targetUserId: vendorId, targetTitle: promo.title || 'Sponsored' } : null;
}

/**
 * "Sponsored" label with a menu: Why am I seeing this? / Report ad.
 * `light` is for use over pictures and video.
 */
export function SponsoredTag({ promo, label = 'Sponsored', light = false, style }: { promo: any; label?: string; light?: boolean; style?: StyleProp<ViewStyle> }) {
    const [reporting, setReporting] = useState(false);
    const target = reportTarget(promo);
    const color = light ? '#FFFFFF' : '#8A6D2F';

    const openMenu = () => {
        Alert.alert(label, undefined, [
            { text: 'Why am I seeing this?', onPress: explainSponsored },
            ...(target ? [{ text: 'Report ad', onPress: () => setReporting(true) }] : []),
            { text: 'Close', style: 'cancel' as const },
        ]);
    };

    return (
        <>
            <TouchableOpacity
                onPress={openMenu}
                style={[styles.tag, light ? styles.tagLight : styles.tagDark, style]}
                accessibilityRole="button"
                accessibilityLabel={`${label}. Why am I seeing this, or report this ad`}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
                <Text style={[styles.text, { color }]}>{label}</Text>
                <Ionicons name="information-circle-outline" size={13} color={color} />
            </TouchableOpacity>
            {reporting && target ? (
                <ReportModal visible onClose={() => setReporting(false)} {...target} />
            ) : null}
        </>
    );
}

const styles = StyleSheet.create({
    tag: { flexDirection: 'row', alignItems: 'center', gap: 3, alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8 },
    tagDark: { backgroundColor: 'rgba(184,146,74,0.15)', borderWidth: 1, borderColor: 'rgba(184,146,74,0.45)' },
    tagLight: { backgroundColor: 'rgba(0,0,0,0.45)' },
    text: { fontSize: 11, fontWeight: '800', letterSpacing: 0.2 },
});

/** A wrapper row with the tag, for the top of a card. */
export function SponsoredRow({ promo, label }: { promo: any; label?: string }) {
    return (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
            <SponsoredTag promo={promo} label={label} />
        </View>
    );
}
