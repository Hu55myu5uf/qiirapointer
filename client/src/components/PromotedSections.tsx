import React, { useEffect, useMemo, useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, useWindowDimensions } from 'react-native';
import { Image } from './CachedImage';
import { useTheme } from '../context/ThemeContext';
import { SponsoredTag, trackTap, trackSeen } from './Sponsored';
import { CONTENT_MAX_WIDTH, SPACING } from '../constants/theme';

/** Where tapping a banner goes: a store or an event, or nowhere. */
function openBanner(navigation: any, promo: any) {
    trackTap(promo.id);
    const link = promo.link;
    if (link?.kind === 'vendor' && link.id) navigation.navigate('VendorDetails', { vendorId: link.id });
    else if (link?.kind === 'event' && link.id) navigation.navigate('EventDetail', { eventId: link.id });
}

/** Rotating paid banners (home or category). Draws nothing when there are none. */
export function PromoBanners({ promos, navigation }: { promos: any[]; navigation: any }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const { width: screenWidth } = useWindowDimensions();
    const width = Math.min(screenWidth, CONTENT_MAX_WIDTH) - SPACING.md * 2;
    const [page, setPage] = useState(0);
    if (!promos.length) return null;

    return (
        <View style={styles.bannerWrap}>
            <ScrollView
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={e => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}
                style={{ width }}
            >
                {promos.map(p => (
                    <TouchableOpacity key={p.id} activeOpacity={0.9} onPress={() => openBanner(navigation, p)}
                        style={{ width, aspectRatio: 2 }} accessibilityRole="button" accessibilityLabel={`Sponsored: ${p.title}`}>
                        <Image source={{ uri: p.imageUrl }} style={styles.bannerImg} resizeMode="cover" />
                        <View style={styles.bannerTop} pointerEvents="box-none">
                            <SponsoredTag promo={p} light />
                        </View>
                        {p.title ? (
                            <View style={styles.bannerCaption} pointerEvents="none">
                                <Text style={styles.bannerTitle} numberOfLines={2}>{p.title}</Text>
                            </View>
                        ) : null}
                    </TouchableOpacity>
                ))}
            </ScrollView>
            {promos.length > 1 ? (
                <View style={styles.dots}>
                    {promos.map((p, i) => <View key={p.id} style={[styles.dot, i === page && styles.dotOn]} />)}
                </View>
            ) : null}
        </View>
    );
}

/** "Featured vendors": a row of paid store highlights. Draws nothing when there are none. */
export function FeaturedVendorsRow({ promos, navigation }: { promos: any[]; navigation: any }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    if (!promos.length) return null;
    return (
        <View style={{ gap: 6, marginBottom: SPACING.sm }}>
            <Text style={styles.section}>Featured vendors</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingRight: SPACING.md }}>
                {promos.map(p => {
                    const v = p.item || {};
                    return (
                        <TouchableOpacity key={p.id} style={styles.vendorCard} activeOpacity={0.85}
                            onPress={() => { trackTap(p.id); navigation.navigate('VendorDetails', { vendorId: v.id }); }} accessibilityRole="button">
                            {v.businessImage ? <Image source={{ uri: v.businessImage }} style={styles.vendorImg} resizeMode="cover" />
                                : <View style={[styles.vendorImg, { backgroundColor: colors.surfaceLight }]} />}
                            <View style={{ padding: 8, gap: 3 }}>
                                <Text style={styles.vendorName} numberOfLines={1}>{v.businessName}</Text>
                                <Text style={styles.vendorCat} numberOfLines={1}>{String(v.category || '').split(' - ')[0]}</Text>
                                <SponsoredTag promo={p} />
                            </View>
                        </TouchableOpacity>
                    );
                })}
            </ScrollView>
        </View>
    );
}

const naira = (n: number) => `₦${Math.round(Number(n) || 0).toLocaleString('en-NG')}`;

/**
 * "Featured homes" / "Featured communities": a row of paid highlights above the list.
 * Draws nothing when there are none (always, while promotions are switched off).
 */
export function FeaturedRow({ kind, promos, navigation }: { kind: 'listing' | 'community'; promos: any[]; navigation: any }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    useEffect(() => { promos.forEach(p => trackSeen(p.id)); }, [promos]);
    if (!promos.length) return null;
    return (
        <View style={{ gap: 6, marginBottom: SPACING.sm, paddingHorizontal: SPACING.md }}>
            <Text style={styles.section}>{kind === 'listing' ? 'Featured homes' : 'Featured communities'}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingRight: SPACING.md }}>
                {promos.map(p => {
                    const it = p.item || {};
                    const image = kind === 'listing' ? it.photo : it.image;
                    const name = kind === 'listing' ? it.title : it.name;
                    const sub = kind === 'listing'
                        ? [it.price ? `${naira(it.price)}${it.pricePeriod && it.pricePeriod !== 'once' ? `/${it.pricePeriod}` : ''}` : '', it.area || it.city || it.state].filter(Boolean).join(' · ')
                        : `${it.category || ''} · ${it.memberCount || 0} members`;
                    const open = () => {
                        trackTap(p.id);
                        if (kind === 'listing') navigation.navigate('ListingDetail', { listingId: it.id });
                        else navigation.navigate('CommunityDetail', { communityId: it.id, name: it.name });
                    };
                    return (
                        <TouchableOpacity key={p.id} style={styles.vendorCard} activeOpacity={0.85} onPress={open} accessibilityRole="button"
                            accessibilityLabel={`Featured: ${name}`}>
                            {image ? <Image source={{ uri: image }} style={styles.vendorImg} resizeMode="cover" />
                                : <View style={[styles.vendorImg, { backgroundColor: colors.surfaceLight, alignItems: 'center', justifyContent: 'center' }]}>
                                    <Ionicons name={kind === 'listing' ? 'home-outline' : 'people-circle-outline'} size={28} color={colors.textTertiary} />
                                </View>}
                            <View style={{ padding: 8, gap: 3 }}>
                                <Text style={styles.vendorName} numberOfLines={1}>{name}</Text>
                                <Text style={styles.vendorCat} numberOfLines={1}>{sub}</Text>
                                <SponsoredTag promo={p} />
                            </View>
                        </TouchableOpacity>
                    );
                })}
            </ScrollView>
        </View>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    bannerWrap: { alignItems: 'center', marginBottom: SPACING.sm },
    bannerImg: { width: '100%', height: '100%', borderRadius: 14, backgroundColor: colors.surfaceLight },
    bannerTop: { position: 'absolute', top: 8, left: 8 },
    bannerCaption: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 10, borderBottomLeftRadius: 14, borderBottomRightRadius: 14, backgroundColor: 'rgba(0,0,0,0.45)' },
    bannerTitle: { color: '#fff', fontWeight: '900', fontSize: 15 },
    dots: { flexDirection: 'row', gap: 5, marginTop: 6 },
    dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.border },
    dotOn: { backgroundColor: colors.primary, width: 14 },
    section: { fontSize: 16, fontWeight: '900', color: colors.textPrimary },
    vendorCard: { width: 150, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    vendorImg: { width: '100%', height: 90 },
    vendorName: { fontSize: 14, fontWeight: '800', color: colors.textPrimary },
    vendorCat: { fontSize: 12, color: colors.textSecondary },
});
