import React, { useState, useRef, useCallback, useEffect } from 'react';
import { useNavigation } from '@react-navigation/native';
import { MentionText } from './Mentions';
import {
    View,
    Text,
    StyleSheet,
    FlatList,
    Dimensions,
    TouchableOpacity,
    Platform,
    Animated,
} from 'react-native';
// Cached, downscaled images (expo-image) with the same props as React Native Image
import { Image } from './CachedImage';

// Shape of FlatList viewability callbacks (no longer exported by react-native's types)
type ViewToken = { item: any; key: string; index?: number | null; isViewable: boolean };
import { useVideoPlayer, VideoView } from 'expo-video';
import { useAudioPlayer } from 'expo-audio';
import TextOverlays from './TextOverlays';
import { filterStyle, hasFilter } from '../utils/filters';
import FilterTint from './FilterTint';
import { LinearGradient } from 'expo-linear-gradient';

// Looping, chrome-less video player driven by play/mute props (expo-video)
// Edits chosen when the video was posted: play only start..end, and optionally without its sound.
// (The file itself is not re-encoded; the player applies them.)
/** True for a video file link (mp4 / mov / webm), with or without a query string. */
export function isVideoUri(uri?: string | null): boolean {
    return Boolean(uri && /\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(uri));
}

export type VideoOptions = { muted?: boolean; start?: number; end?: number | null } | null | undefined;

export type PostVoice = { url?: string; volume?: number; originalVolume?: number; duration?: number } | null | undefined;

export function ShowcaseVideo({ uri, shouldPlay, isMuted, options, voice, filter }: { uri: string; shouldPlay: boolean; isMuted: boolean; options?: VideoOptions; voice?: PostVoice; filter?: string | null }) {
    const start = Math.max(0, Number(options?.start) || 0);
    const end = options?.end && options.end > start ? options.end : null;
    const forceMuted = options?.muted === true;
    const hasVoice = Boolean(voice?.url);
    const originalVolume = hasVoice ? Math.max(0, Math.min(1, voice?.originalVolume ?? 0.3)) : 1;
    const videoMuted = isMuted || forceMuted || originalVolume === 0;

    const player = useVideoPlayer(uri, (p) => {
        p.loop = !end; // with a trim, looping is done below (back to the trim start)
        p.muted = videoMuted;
        if (start > 0) p.currentTime = start;
        if (end) p.timeUpdateEventInterval = 0.25;
        if (hasVoice) {
            p.volume = originalVolume;
            p.timeUpdateEventInterval = 0.25;
            // Let the voice-over play at the same time as the video
            try { p.audioMixingMode = 'mixWithOthers'; } catch (_) {}
        }
    });

    useEffect(() => {
        try {
            player.muted = videoMuted;
            if (hasVoice) player.volume = originalVolume;
        } catch (_) {}
    }, [player, videoMuted, originalVolume, hasVoice]);

    // Trimmed clip: jump back to the start when the end is reached (or the file ends)
    useEffect(() => {
        if (!end && !start) return;
        const onTime = player.addListener('timeUpdate', ({ currentTime }) => {
            if (end && currentTime >= end) player.currentTime = start;
        });
        const onEnd = player.addListener('playToEnd', () => {
            player.currentTime = start;
            player.play();
        });
        return () => {
            onTime.remove();
            onEnd.remove();
        };
    }, [player, start, end]);

    useEffect(() => {
        try {
            if (shouldPlay) player.play();
            else player.pause();
        } catch (_) {}
    }, [player, shouldPlay]);

    return (
        <>
            {hasFilter(filter) ? (
                // A filter needs the video drawn as part of the screen (texture view) to apply
                <View style={[StyleSheet.absoluteFill, { filter: filterStyle(filter) } as any]}>
                    <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} surfaceType="textureView" />
                </View>
            ) : (
                <VideoView
                    player={player}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                    nativeControls={false}
                />
            )}
            <FilterTint filter={filter} />
            {hasVoice ? <VoiceTrack player={player} voice={voice!} start={start} playing={shouldPlay} muted={isMuted} /> : null}
        </>
    );
}

/** The voice-over of a video: plays alongside it and is kept in step (incl. loops and trims). */
function VoiceTrack({ player, voice, start, playing, muted }: { player: any; voice: NonNullable<PostVoice>; start: number; playing: boolean; muted: boolean }) {
    const audio = useAudioPlayer(voice.url || null);
    const dur = Number(voice.duration) || 0;

    useEffect(() => {
        try {
            audio.muted = muted;
            audio.volume = Math.max(0, Math.min(1, voice.volume ?? 1));
        } catch (_) {}
    }, [audio, muted, voice.volume]);

    const sync = useCallback((videoTime: number, force: boolean) => {
        try {
            const at = Math.max(0, videoTime - start);
            if (dur && at >= dur) return; // the voice has finished for this round
            if (force || Math.abs((audio.currentTime || 0) - at) > 0.35) audio.seekTo(at);
            if (!audio.playing) audio.play();
        } catch (_) {}
    }, [audio, start, dur]);

    useEffect(() => {
        if (!playing) { try { audio.pause(); } catch (_) {} return; }
        sync(player.currentTime || start, true);
        let last = player.currentTime || start;
        const onTime = player.addListener('timeUpdate', ({ currentTime }: { currentTime: number }) => {
            // Went back to the start (loop or trim): the voice starts again too
            sync(currentTime, currentTime + 0.5 < last);
            last = currentTime;
        });
        const onEnd = player.addListener('playToEnd', () => sync(start, true));
        return () => {
            onTime.remove();
            onEnd.remove();
            try { audio.pause(); } catch (_) {}
        };
    }, [player, audio, playing, start, sync]);

    return null;
}

/** A voice-over on a photo: plays from the start each time the photo comes on screen. */
export function PhotoVoice({ voice, playing, muted }: { voice: PostVoice; playing: boolean; muted: boolean }) {
    const p = useAudioPlayer(voice?.url || null);
    useEffect(() => {
        try {
            p.muted = muted;
            p.volume = Math.max(0, Math.min(1, voice?.volume ?? 1));
        } catch (_) {}
    }, [p, muted, voice?.volume]);
    useEffect(() => {
        try {
            if (playing) { p.seekTo(0); p.play(); } else p.pause();
        } catch (_) {}
    }, [p, playing]);
    return null;
}
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../context/ThemeContext';
import { SPACING, FONT_SIZES, BORDER_RADIUS } from '../constants/theme';
import { VerificationBadgeInline } from './VerificationBadge';
import { PLACEHOLDER_AVATARS } from '../assets';
import { SponsoredTag, promoKey, PromoTapArea } from './Sponsored';
import { subCategoryOf, mainCategoryOf } from '../constants/categories';

// Initial guess only; the real size comes from onLayout (and updates on rotation / split screen)
const INITIAL = Dimensions.get('window');

// Curated high quality showcase reels when feed has no reels yet
const CURATED_SHOWCASES = [
    {
        id: 'curated-reel-1',
        type: 'reel',
        authorType: 'vendor',
        vendorId: 'vendor-couture',
        vendorName: 'Aura Haute Couture',
        vendorCategory: 'Fashion & Retail',
        vendorImage: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200',
        isVerified: true,
        mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
        thumbnailUrl: 'https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=800',
        caption: 'Handcrafted luxury gowns and bespoke tailoring. Every stitch tells an authentic story ✨ #AuraCouture #BespokeFashion #Pointer',
        likesCount: 142,
        commentsCount: 19,
        isLiked: false,
        price: 85000,
        currency: 'NGN',
    },
    {
        id: 'curated-reel-2',
        type: 'reel',
        authorType: 'vendor',
        vendorId: 'vendor-culinary',
        vendorName: 'Maison Gourmet Abuja',
        vendorCategory: 'Food & Dining',
        vendorImage: 'https://images.unsplash.com/photo-1583394293214-28ded15ee548?w=200',
        isVerified: true,
        mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
        thumbnailUrl: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?w=800',
        caption: 'Artisan wood-fired delicacies prepared daily with organic local ingredients. Reserve your table or order online! 🍕🍷',
        likesCount: 98,
        commentsCount: 12,
        isLiked: false,
        price: 14000,
        currency: 'NGN',
    },
    {
        id: 'curated-reel-3',
        type: 'reel',
        authorType: 'vendor',
        vendorId: 'vendor-tech',
        vendorName: 'Apex Luxe Audio',
        vendorCategory: 'Electronics',
        vendorImage: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=200',
        isVerified: true,
        mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/WeAreGoingOnBullrun.mp4',
        thumbnailUrl: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=800',
        caption: 'Pure acoustic perfection. Wireless noise-canceling headphones with 40hr battery life. Available now with nationwide express delivery 🎧⚡',
        likesCount: 215,
        commentsCount: 28,
        isLiked: false,
        price: 95000,
        currency: 'NGN',
    },
];

interface ShowcaseItemProps {
    item: any;
    isActive: boolean;
    isMuted: boolean;
    containerHeight: number;
    containerWidth: number;
    onToggleMute: () => void;
    onLike: (id: string) => void;
    onComment: (item: any) => void;
    onShare: (item: any) => void;
    onChat: (item: any) => void;
    onVendorPress: (vendorId: string) => void;
    onAddToCart?: (item: any) => void;
    isInCart?: boolean;
    topInset?: number;
    onRepost?: (item: any) => void;
}

function ShowcaseItemCard({
    item,
    isActive,
    isMuted,
    containerHeight,
    containerWidth,
    onToggleMute,
    onLike,
    onComment,
    onShare,
    onChat,
    onVendorPress,
    onAddToCart,
    isInCart,
    topInset = 0,
    onRepost,
}: ShowcaseItemProps) {
    const videoRef = useRef<any>(null);
    const navigation: any = useNavigation();
    const [isPaused, setIsPaused] = useState(false);
    const [showPauseOverlay, setShowPauseOverlay] = useState(false);
    const [expandedCaption, setExpandedCaption] = useState(false);

    // Identify if media is video or image
    const mediaUri = item.mediaUrl || item.videoUrl || item.thumbnailUrl || (item.mediaUrls && item.mediaUrls[0]) || '';
    const isVideo =
        mediaUri.endsWith('.mp4') ||
        mediaUri.endsWith('.mov') ||
        mediaUri.endsWith('.webm') ||
        mediaUri.includes('gtv-videos') ||
        item.mediaType === 'video' ||
        item.type === 'reel';

    const handleTapScreen = () => {
        setIsPaused((prev) => !prev);
        setShowPauseOverlay(true);
        setTimeout(() => setShowPauseOverlay(false), 900);
    };

    return (
        <View style={{ width: containerWidth, height: containerHeight, backgroundColor: '#000', position: 'relative' }}>
            {/* Background Media */}
            <TouchableOpacity
                activeOpacity={1}
                onPress={handleTapScreen}
                style={StyleSheet.absoluteFill}
            >
                {isVideo ? (
                    <ShowcaseVideo
                        uri={mediaUri}
                        shouldPlay={isActive && !isPaused}
                        isMuted={isMuted}
                        options={item.videoOptions}
                        voice={item.mediaEdits?.[0]?.voice}
                        filter={item.mediaEdits?.[0]?.filter}
                    />
                ) : (
                    <>
                        <Image
                            source={{ uri: mediaUri || 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=800' }}
                            style={StyleSheet.absoluteFill}
                            resizeMode="cover"
                        />
                        {item.mediaEdits?.[0]?.voice ? <PhotoVoice voice={item.mediaEdits[0].voice} playing={isActive && !isPaused} muted={isMuted} /> : null}
                    </>
                )}
                {/* Text written on the video / photo */}
                <TextOverlays overlays={item.mediaEdits?.[0]?.overlays} aspect={item.mediaEdits?.[0]?.aspect} />

                {/* Subtle gradient vignette at bottom */}
                <LinearGradient
                    pointerEvents="none"
                    colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.25)', 'rgba(0,0,0,0.6)']}
                    locations={[0, 0.5, 1]}
                    style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 240 }}
                />
            </TouchableOpacity>

            {/* Play/Pause indicator overlay */}
            {showPauseOverlay && (
                <View style={styles.centerIconOverlay} pointerEvents="none">
                    <View style={styles.centerIconCircle}>
                        <Ionicons
                            name={isPaused ? 'play' : 'pause'}
                            size={44}
                            color="#FFFFFF"
                        />
                    </View>
                </View>
            )}

            {/* Top Showcase indicator */}
            <View style={[styles.topBadgeRow, { top: SPACING.md + topInset, flexDirection: 'row', alignItems: 'center', gap: 8 }]} pointerEvents="box-none">
                <View style={styles.showcaseLiveBadge} pointerEvents="none">
                    <Ionicons name="film-outline" size={13} color="#FFFFFF" />
                    <Text style={styles.showcaseLiveBadgeText}>POINTER SHOWCASE</Text>
                </View>
                {item.__promotion ? <SponsoredTag promo={item.__promotion} light /> : null}
            </View>

            {/* Right Side Action Column */}
            <View style={styles.rightActionColumn}>
                {/* Author Avatar */}
                <TouchableOpacity
                    style={styles.avatarActionContainer}
                    onPress={() => onVendorPress(item.vendorId || item.authorId)}
                    activeOpacity={0.8}
                >
                    <Image
                        source={
                            item.vendorImage
                                ? { uri: item.vendorImage }
                                : item.authorAvatar
                                ? { uri: item.authorAvatar }
                                : PLACEHOLDER_AVATARS.vendor
                        }
                        style={styles.actionAvatar}
                    />
                </TouchableOpacity>

                {/* Like Button */}
                <TouchableOpacity
                    style={styles.actionButton}
                    onPress={() => onLike(item.id)}
                    activeOpacity={0.7}
                >
                    <View style={styles.actionIconCircle}>
                        <Ionicons
                            name={item.isLiked ? 'heart' : 'heart-outline'}
                            size={28}
                            color={item.isLiked ? '#EF4444' : '#FFFFFF'}
                        />
                    </View>
                    <Text style={[styles.actionCountText, item.isLiked && { color: '#EF4444' }]}>
                        {item.likesCount || 0}
                    </Text>
                </TouchableOpacity>

                {/* Comment Button */}
                <TouchableOpacity
                    style={styles.actionButton}
                    onPress={() => onComment(item)}
                    activeOpacity={0.7}
                >
                    <View style={styles.actionIconCircle}>
                        <Ionicons name="chatbubble-ellipses" size={26} color="#FFFFFF" />
                    </View>
                    <Text style={styles.actionCountText}>{item.commentsCount || 0}</Text>
                </TouchableOpacity>

                {/* Share Button */}
                <TouchableOpacity
                    style={styles.actionButton}
                    onPress={() => onShare(item)}
                    activeOpacity={0.7}
                >
                    <View style={styles.actionIconCircle}>
                        <Ionicons name="share-social" size={26} color="#FFFFFF" />
                    </View>
                    <Text style={styles.actionCountText}>Share</Text>
                </TouchableOpacity>

                {/* Repost */}
                {onRepost ? (
                    <TouchableOpacity style={styles.actionButton} onPress={() => onRepost(item)} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={item.isReposted ? 'Reposted' : 'Repost'}>
                        <View style={styles.actionIconCircle}>
                            <Ionicons name="repeat" size={26} color={item.isReposted ? '#34D399' : '#FFFFFF'} />
                        </View>
                        <Text style={styles.actionCountText}>{item.repostsCount ? item.repostsCount : 'Repost'}</Text>
                    </TouchableOpacity>
                ) : null}

                {/* Sound Mute / Unmute */}
                <TouchableOpacity
                    style={styles.actionButton}
                    onPress={onToggleMute}
                    activeOpacity={0.7}
                >
                    <View style={styles.actionIconCircle}>
                        <Ionicons
                            name={isMuted ? 'volume-mute' : 'volume-high'}
                            size={24}
                            color="#FFFFFF"
                        />
                    </View>
                    <Text style={styles.actionCountText}>{isMuted ? 'Muted' : 'Sound'}</Text>
                </TouchableOpacity>

                {/* Inquire / Chat Button */}
                <TouchableOpacity
                    style={styles.actionButton}
                    onPress={() => onChat(item)}
                    activeOpacity={0.7}
                >
                    <View style={[styles.actionIconCircle, { backgroundColor: '#B28A45' }]}>
                        <Ionicons name="paper-plane" size={22} color="#FFFFFF" />
                    </View>
                    <Text style={styles.actionCountText}>Chat</Text>
                </TouchableOpacity>

                {/* Add to Cart (Vendors only) */}
                {item.price ? (
                    <TouchableOpacity
                        style={styles.actionButton}
                        onPress={() => onAddToCart?.(item)}
                        activeOpacity={0.7}
                    >
                        <View style={[styles.actionIconCircle, isInCart && { backgroundColor: '#10B981' }]}>
                            <Ionicons name={isInCart ? 'cart' : 'cart-outline'} size={24} color="#FFFFFF" />
                        </View>
                        <Text style={styles.actionCountText}>{isInCart ? 'Saved' : 'Cart'}</Text>
                    </TouchableOpacity>
                ) : null}
            </View>

            {/* Bottom Info Overlay */}
            <View style={styles.bottomInfoContainer}>
                {/* Vendor / Author Name & Category */}
                <TouchableOpacity
                    style={styles.authorRow}
                    onPress={() => onVendorPress(item.vendorId || item.authorId)}
                    activeOpacity={0.8}
                >
                    <Text style={styles.authorName} numberOfLines={1}>
                        @{item.vendorName || item.authorName || 'pointervendor'}
                    </Text>
                    <VerificationBadgeInline
                        isVerified={Boolean(item.isVerified || item.is_verified || item.isAdmin)}
                        isAdmin={Boolean(item.isAdmin)}
                        size={15}
                    />
                    {item.vendorCategory ? (
                        <View style={styles.categoryPill}>
                            <Text style={styles.categoryPillText} numberOfLines={1}>{subCategoryOf(item.vendorCategory) || mainCategoryOf(item.vendorCategory)}</Text>
                        </View>
                    ) : null}
                </TouchableOpacity>

                {/* Price tag if present */}
                {item.price ? (
                    <View style={styles.priceRow}>
                        <Text style={styles.priceTag}>
                            {item.currency || 'NGN'} {Number(item.price).toLocaleString()}
                        </Text>
                    </View>
                ) : null}

                {/* Caption text */}
                <TouchableOpacity
                    onPress={() => setExpandedCaption((prev) => !prev)}
                    activeOpacity={0.9}
                >
                    <MentionText
                        style={styles.captionText}
                        numberOfLines={expandedCaption ? undefined : 2}
                        text={item.caption || 'Authentic showcase on Pointer'}
                        mentions={item.mentions}
                        navigation={navigation}
                    />
                </TouchableOpacity>

                {/* Audio track tag */}
                <View style={styles.audioRow}>
                    <Ionicons name="musical-notes" size={14} color="#B28A45" />
                    <Text style={styles.audioText} numberOfLines={1}>
                        Original Sound • {item.vendorName || 'Pointer Showcase'}
                    </Text>
                </View>
            </View>
        </View>
    );
}

interface ShowcaseFeedProps {
    posts: any[];
    isFocused: boolean;
    onLike: (id: string) => void;
    onComment: (item: any) => void;
    onShare: (item: any) => void;
    onChat: (item: any) => void;
    onVendorPress: (vendorId: string) => void;
    onAddToCart?: (item: any) => void;
    isInCart?: (id: string) => boolean;
    onRefresh?: () => void;
    refreshing?: boolean;
    /** How much of the top is covered by the screen's header (badges move below it) */
    topInset?: number;
    /** Called when the video on screen changes (index, previous index) */
    onIndexChange?: (index: number, prev: number) => void;
    onRepost?: (item: any) => void;
}

export default function ShowcaseFeed({
    posts,
    isFocused,
    onLike,
    onComment,
    onShare,
    onChat,
    onVendorPress,
    onAddToCart,
    isInCart,
    onRefresh,
    refreshing,
    topInset = 0,
    onIndexChange,
    onRepost,
}: ShowcaseFeedProps) {
    const { colors } = useTheme();
    const [activeIndex, setActiveIndex] = useState(0);
    const [isMuted, setIsMuted] = useState(false);
    const [layout, setLayout] = useState({ width: INITIAL.width, height: INITIAL.height - 170 });
    const containerHeight = layout.height;
    const containerWidth = Math.min(layout.width, 680);
    const listRef = useRef<FlatList<any>>(null);
    const activeIndexRef = useRef(0);
    activeIndexRef.current = activeIndex;
    const prevIndexRef = useRef(0);
    const onIndexChangeRef = useRef(onIndexChange);
    onIndexChangeRef.current = onIndexChange;
    useEffect(() => {
        const prev = prevIndexRef.current;
        prevIndexRef.current = activeIndex;
        if (prev !== activeIndex) onIndexChangeRef.current?.(activeIndex, prev);
    }, [activeIndex]);

    // Filter reels or showcase items; fallback to curated showcase list if empty
    const showcasePosts = React.useMemo(() => {
        const filtered = posts.filter(
            (p) =>
                p.type === 'reel' ||
                p.type === 'showcase' ||
                (p.mediaUrl && (p.mediaUrl.endsWith('.mp4') || p.mediaUrl.endsWith('.mov') || p.mediaUrl.includes('gtv-videos')))
        );
        return filtered.length > 0 ? filtered : CURATED_SHOWCASES;
    }, [posts]);

    const onViewableItemsChanged = useRef(
        ({ viewableItems }: { viewableItems: ViewToken[] }) => {
            if (viewableItems && viewableItems.length > 0 && typeof viewableItems[0].index === 'number') {
                setActiveIndex(viewableItems[0].index);
            }
        }
    ).current;

    const viewabilityConfig = useRef({
        itemVisiblePercentThreshold: 60,
    }).current;

    const handleLayout = (event: any) => {
        const { width: w, height: h } = event.nativeEvent.layout;
        if (h > 200 && (Math.abs(h - layout.height) > 1 || Math.abs(w - layout.width) > 1)) {
            setLayout({ width: w, height: h });
        }
    };

    // After a rotation / resize every page changes height, so keep the current reel in view
    useEffect(() => {
        const idx = activeIndexRef.current;
        if (idx > 0) {
            requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: idx * containerHeight, animated: false }));
        }
    }, [containerHeight]);

    return (
        <View style={styles.container} onLayout={handleLayout}>
            <FlatList
                ref={listRef}
                data={showcasePosts}
                keyExtractor={promoKey}
                renderItem={({ item, index }) => (
                    <PromoTapArea promo={item.__promotion}>
                    <ShowcaseItemCard
                        item={item}
                        isActive={index === activeIndex && isFocused}
                        isMuted={isMuted}
                        containerHeight={containerHeight}
                        containerWidth={containerWidth}
                        topInset={topInset}
                        onRepost={onRepost}
                        onToggleMute={() => setIsMuted((prev) => !prev)}
                        onLike={onLike}
                        onComment={onComment}
                        onShare={onShare}
                        onChat={onChat}
                        onVendorPress={onVendorPress}
                        onAddToCart={onAddToCart}
                        isInCart={isInCart ? isInCart(item.id) : false}
                    />
                    </PromoTapArea>
                )}
                pagingEnabled
                showsVerticalScrollIndicator={false}
                snapToInterval={containerHeight}
                getItemLayout={(_, index) => ({ length: containerHeight, offset: containerHeight * index, index })}
                snapToAlignment="start"
                decelerationRate="fast"
                onViewableItemsChanged={onViewableItemsChanged}
                viewabilityConfig={viewabilityConfig}
                onRefresh={onRefresh}
                refreshing={refreshing}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#000',
        alignItems: 'center',
    },
    centerIconOverlay: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        justifyContent: 'center',
        alignItems: 'center',
    },
    centerIconCircle: {
        width: 80,
        height: 80,
        borderRadius: 40,
        backgroundColor: 'rgba(0,0,0,0.65)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    topBadgeRow: {
        position: 'absolute',
        top: SPACING.md,
        left: SPACING.md,
        zIndex: 10,
    },
    showcaseLiveBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: 'rgba(0,0,0,0.65)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.2)',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: BORDER_RADIUS.round,
    },
    showcaseLiveBadgeText: {
        color: '#FFFFFF',
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.8,
    },
    rightActionColumn: {
        position: 'absolute',
        right: SPACING.md,
        bottom: 80,
        alignItems: 'center',
        gap: 14,
        zIndex: 10,
    },
    avatarActionContainer: {
        position: 'relative',
        marginBottom: 4,
    },
    actionAvatar: {
        width: 48,
        height: 48,
        borderRadius: 24,
        borderWidth: 2,
        borderColor: '#B28A45',
        backgroundColor: '#1E1E1E',
    },
    actionButton: {
        alignItems: 'center',
        gap: 3,
    },
    actionIconCircle: {
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: 'rgba(0,0,0,0.5)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.15)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    actionCountText: {
        color: '#FFFFFF',
        fontSize: 11,
        fontWeight: '700',
        textShadowColor: 'rgba(0,0,0,0.8)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 3,
    },
    bottomInfoContainer: {
        position: 'absolute',
        left: SPACING.md,
        right: 80,
        bottom: 24,
        zIndex: 10,
    },
    authorRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginBottom: 6,
    },
    authorName: {
        color: '#FFFFFF',
        fontSize: FONT_SIZES.md,
        fontWeight: '800',
        textShadowColor: 'rgba(0,0,0,0.8)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 4,
    },
    categoryPill: {
        backgroundColor: 'rgba(178, 138, 69, 0.4)',
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: BORDER_RADIUS.round,
        borderWidth: 1,
        borderColor: '#B28A45',
    },
    categoryPillText: {
        color: '#FFFFFF',
        fontSize: 10,
        fontWeight: '700',
    },
    priceRow: {
        marginBottom: 4,
    },
    priceTag: {
        color: '#10B981',
        fontSize: FONT_SIZES.sm,
        fontWeight: '900',
        textShadowColor: 'rgba(0,0,0,0.8)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 3,
    },
    captionText: {
        color: 'rgba(255,255,255,0.92)',
        fontSize: FONT_SIZES.sm,
        lineHeight: 20,
        marginBottom: 8,
        textShadowColor: 'rgba(0,0,0,0.8)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 3,
    },
    audioRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    audioText: {
        color: '#B28A45',
        fontSize: 11,
        fontWeight: '600',
    },
});
