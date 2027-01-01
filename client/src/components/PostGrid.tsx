import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    TouchableWithoutFeedback,
    Modal,
    FlatList,
    ScrollView,
    useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from './CachedImage';
import TextOverlays from './TextOverlays';
import { ShowcaseVideo, PhotoVoice, isVideoUri } from './ShowcaseFeed';
import { useTheme } from '../context/ThemeContext';
import { postAPI } from '../services/api';
import { useAuthStore } from '../store/authStore';
import { SPACING, FONT_SIZES } from '../constants/theme';

/**
 * Posts on a profile, as a 3-column grid of square tiles (photos, Showcase videos, text posts,
 * reposts). Tapping a tile opens PostViewer: the posts full size, swiping sideways from one to
 * the next, with the actions that fit the person looking (owner: Promote and Delete; visitors:
 * like, comments, share and so on — each screen passes its own buttons).
 */

/** What a post shows: a repost shows the original's media and caption. */
export const shownPost = (p: any) => (p?.type === 'repost' && p.original ? p.original : p);

const mediaOf = (p: any): string[] => {
    const s = shownPost(p);
    const list: string[] = (s?.mediaUrls && s.mediaUrls.length ? s.mediaUrls : [s?.mediaUrl]).filter(Boolean);
    return list;
};
const isShowcase = (p: any) => {
    const s = shownPost(p);
    return s?.type === 'reel' || s?.type === 'showcase';
};
const videoAt = (p: any, url: string, idx: number) => {
    const s = shownPost(p);
    return isVideoUri(url) || (isShowcase(p) && idx === 0 && s?.mediaType !== 'image');
};
/** Picture for the tile: the cover picture of a video, else the first photo. */
const coverOf = (p: any): string | null => {
    const s = shownPost(p);
    if (s?.thumbnailUrl && !isVideoUri(s.thumbnailUrl)) return s.thumbnailUrl;
    const first = mediaOf(p).find((u, i) => !videoAt(p, u, i));
    return first || null;
};

// Soft colours for text-only tiles, picked from the post id so a post keeps its colour
const TEXT_TILE_COLOURS = ['#6D5BD0', '#0E9F6E', '#D97706', '#DB2777', '#2563EB', '#7C3AED', '#0891B2'];
const textTileColour = (id: string) => {
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    return TEXT_TILE_COLOURS[h % TEXT_TILE_COLOURS.length];
};

export type GridBadge = { text: string; live?: boolean } | null | undefined;

export function PostGrid({ posts, onOpen, badgeFor }: {
    posts: any[];
    onOpen: (index: number) => void;
    /** e.g. "Promoted" on the owner's promoted posts */
    badgeFor?: (post: any) => GridBadge;
}) {
    const { colors } = useTheme();
    const [width, setWidth] = useState(0);
    const GAP = 3;
    const tile = width > 0 ? Math.floor((width - GAP * 2) / 3) : 0;

    return (
        <View style={styles.grid} onLayout={e => setWidth(Math.round(e.nativeEvent.layout.width))}>
            {tile > 0 && posts.map((post, index) => {
                const s = shownPost(post);
                const cover = coverOf(post);
                const count = mediaOf(post).length;
                const badge = badgeFor?.(post);
                const video = isShowcase(post) || mediaOf(post).some((u, i) => videoAt(post, u, i));
                return (
                    <TouchableOpacity
                        key={post.id}
                        activeOpacity={0.85}
                        onPress={() => onOpen(index)}
                        style={{
                            width: tile,
                            height: tile,
                            marginRight: index % 3 === 2 ? 0 : GAP,
                            marginBottom: GAP,
                            backgroundColor: colors.surfaceLight,
                            overflow: 'hidden',
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`${video ? 'Video' : cover ? 'Photo' : 'Text'} post${s?.caption ? `: ${String(s.caption).slice(0, 60)}` : ''}. Open`}
                    >
                        {cover ? (
                            <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" />
                        ) : video ? (
                            <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: '#111' }]}>
                                <Ionicons name="play" size={28} color="#fff" />
                            </View>
                        ) : (
                            <View style={[StyleSheet.absoluteFill, styles.textTile, { backgroundColor: textTileColour(String(post.id)) }]}>
                                <Text style={styles.textTileText} numberOfLines={5}>{s?.caption || ' '}</Text>
                            </View>
                        )}
                        <View style={styles.tileIcons} pointerEvents="none">
                            {post.type === 'repost' ? <Ionicons name="repeat" size={16} color="#fff" style={styles.tileIcon} /> : null}
                            {video ? <Ionicons name="play" size={15} color="#fff" style={styles.tileIcon} />
                                : count > 1 ? <Ionicons name="copy" size={14} color="#fff" style={styles.tileIcon} /> : null}
                        </View>
                        {badge ? (
                            <View style={[styles.badge, { backgroundColor: badge.live ? colors.primary : 'rgba(0,0,0,0.65)' }]} pointerEvents="none">
                                <Ionicons name="megaphone" size={10} color="#fff" />
                                <Text style={styles.badgeText} numberOfLines={1}>{badge.text}</Text>
                            </View>
                        ) : null}
                    </TouchableOpacity>
                );
            })}
        </View>
    );
}

const timeAgo = (iso?: string) => {
    const t = iso ? new Date(iso).getTime() : NaN;
    if (isNaN(t)) return '';
    const m = Math.floor((Date.now() - t) / 60000);
    if (m < 1) return 'Just now';
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h`;
    const d = Math.floor(h / 24);
    if (d < 7) return `${d}d`;
    return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

/** One post full size inside the viewer. */
function ViewerPage({ post, width, active, muted, onToggleMute, ownerName, ownerAvatar, liked, likes, onLike, canLike, commentsCount, onComments, actions, bottomPad }: {
    post: any; width: number; active: boolean; muted: boolean; onToggleMute: () => void;
    ownerName?: string; ownerAvatar?: string | null;
    liked: boolean; likes: number; onLike: () => void; canLike: boolean;
    commentsCount: number; onComments?: () => void;
    actions?: React.ReactNode; bottomPad: number;
}) {
    const { colors } = useTheme();
    const s = shownPost(post);
    const media = mediaOf(post);
    const edits: any[] = Array.isArray(s?.mediaEdits) ? s.mediaEdits : [];
    const poster = s?.thumbnailUrl && !isVideoUri(s.thumbnailUrl) ? s.thumbnailUrl : undefined;
    const price = s?.price !== undefined && s?.price !== null && s?.price !== '' && Number(s.price) > 0 ? Number(s.price) : null;

    return (
        <ScrollView style={{ width }} contentContainerStyle={{ paddingBottom: bottomPad + SPACING.lg }} showsVerticalScrollIndicator={false}>
            <View style={styles.pageHead}>
                {ownerAvatar ? <Image source={{ uri: ownerAvatar }} style={styles.pageAvatar} /> : (
                    <View style={[styles.pageAvatar, styles.center, { backgroundColor: colors.surfaceLight }]}>
                        <Ionicons name="person" size={16} color={colors.textTertiary} />
                    </View>
                )}
                <View style={{ flex: 1 }}>
                    <Text style={[styles.pageName, { color: colors.textPrimary }]} numberOfLines={1}>{ownerName || 'Pointer user'}</Text>
                    <Text style={[styles.pageMeta, { color: colors.textSecondary }]} numberOfLines={1}>
                        {post.type === 'repost' ? `Reposted${s?.vendorName ? ` from ${s.vendorName}` : ''} · ` : ''}{timeAgo(post.createdAt)}{post.editedAt ? ' · Edited' : ''}
                    </Text>
                </View>
            </View>

            {/* Photos and videos, one under another (sideways swipe moves to the next post) */}
            {media.map((url, idx) => {
                const edit = edits[idx];
                const video = videoAt(post, url, idx);
                const playing = active && idx === 0;
                return (
                    <TouchableWithoutFeedback key={`${url}_${idx}`} onPress={video || edit?.voice ? onToggleMute : undefined}>
                        <View style={{ width, height: video ? width * 1.25 : width, backgroundColor: '#000', marginBottom: 2 }}>
                            {video ? (
                                <>
                                    {poster ? <Image source={{ uri: poster }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
                                    {playing ? (
                                        <ShowcaseVideo uri={url} shouldPlay isMuted={muted} options={idx === 0 ? s?.videoOptions : undefined} voice={edit?.voice} filter={edit?.filter} />
                                    ) : (
                                        <View style={[StyleSheet.absoluteFill, styles.center]}><Ionicons name="play" size={40} color="#fff" /></View>
                                    )}
                                </>
                            ) : (
                                <>
                                    <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="cover" />
                                    {edit?.voice ? <PhotoVoice voice={edit.voice} playing={active} muted={muted} /> : null}
                                </>
                            )}
                            <TextOverlays overlays={edit?.overlays} aspect={edit?.aspect} />
                            {video || edit?.voice ? (
                                <View style={styles.muteChip} pointerEvents="none">
                                    <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={14} color="#fff" />
                                </View>
                            ) : null}
                        </View>
                    </TouchableWithoutFeedback>
                );
            })}
            {!media.length ? (
                <View style={[styles.textPage, { backgroundColor: textTileColour(String(post.id)) }]}>
                    <Text style={styles.textPageText}>{s?.caption || ''}</Text>
                </View>
            ) : null}

            <View style={styles.pageBody}>
                <View style={styles.pageCounts}>
                    <TouchableOpacity style={styles.countBtn} onPress={canLike ? onLike : undefined} disabled={!canLike}
                        accessibilityRole="button" accessibilityLabel={`${likes} likes${canLike ? (liked ? '. Unlike' : '. Like') : ''}`}>
                        <Ionicons name={liked ? 'heart' : 'heart-outline'} size={22} color={liked ? '#EF4444' : colors.textPrimary} />
                        <Text style={[styles.countText, { color: colors.textPrimary }]}>{likes}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.countBtn} onPress={onComments} disabled={!onComments} accessibilityRole="button" accessibilityLabel={`${commentsCount} comments. Open`}>
                        <Ionicons name="chatbubble-outline" size={21} color={colors.textPrimary} />
                        <Text style={[styles.countText, { color: colors.textPrimary }]}>{commentsCount}</Text>
                    </TouchableOpacity>
                    <View style={{ flex: 1 }} />
                    {price ? <Text style={[styles.price, { color: colors.primary }]}>₦{price.toLocaleString()}</Text> : null}
                </View>
                {media.length && s?.caption ? (
                    <Text style={[styles.caption, { color: colors.textPrimary }]}>{s.caption}</Text>
                ) : null}
                {post.type === 'repost' && post.caption ? (
                    <Text style={[styles.caption, { color: colors.textSecondary, fontStyle: 'italic' }]}>“{post.caption}”</Text>
                ) : null}
                {actions ? <View style={styles.actions}>{actions}</View> : null}
            </View>
        </ScrollView>
    );
}

/**
 * Full-size posts from a profile, opened on the tapped one. Swipe sideways for the next.
 * `actions(post)` draws the buttons under each post (they differ for the owner and visitors).
 */
export function PostViewer({ visible, posts, startIndex, onClose, title = 'Posts', ownerName, ownerAvatar, actions, onComments, canLike = true }: {
    visible: boolean;
    posts: any[];
    startIndex: number;
    onClose: () => void;
    title?: string;
    ownerName?: string;
    ownerAvatar?: string | null;
    actions?: (post: any) => React.ReactNode;
    onComments?: (post: any) => void;
    /** Owners see the like count but don't like their own posts from here */
    canLike?: boolean;
}) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const user = useAuthStore(s => s.user);
    const listRef = useRef<FlatList>(null);
    const [index, setIndex] = useState(startIndex);
    const [muted, setMuted] = useState(true);
    // Likes changed here, shown at once (the server is the source of truth)
    const [likeState, setLikeState] = useState<Record<string, { liked: boolean; likes: number }>>({});

    useEffect(() => { if (visible) { setIndex(startIndex); setMuted(true); } }, [visible, startIndex]);

    const safeIndex = Math.min(Math.max(index, 0), Math.max(posts.length - 1, 0));
    // A post deleted from under the viewer: close when none are left
    useEffect(() => { if (visible && posts.length === 0) onClose(); }, [visible, posts.length, onClose]);

    const onViewable = useRef(({ viewableItems }: { viewableItems: Array<{ index?: number | null; isViewable: boolean }> }) => {
        const first = viewableItems.find(v => v.isViewable);
        if (first && typeof first.index === 'number') setIndex(first.index);
    }).current;

    const like = useCallback(async (post: any) => {
        const target = shownPost(post);
        if (!user?.uid || !target?.id) return;
        const cur = likeState[target.id] || { liked: Boolean(target.isLiked), likes: Number(target.likesCount) || 0 };
        const next = { liked: !cur.liked, likes: Math.max(0, cur.likes + (cur.liked ? -1 : 1)) };
        setLikeState(m => ({ ...m, [target.id]: next }));
        try {
            const res = await postAPI.likePost(target.id, user.uid);
            const d = res.data || {};
            if (typeof d.likesCount === 'number') {
                setLikeState(m => ({ ...m, [target.id]: { liked: Boolean(d.liked ?? next.liked), likes: d.likesCount } }));
            }
        } catch {
            setLikeState(m => ({ ...m, [target.id]: cur }));
        }
    }, [user?.uid, likeState]);

    const header = useMemo(() => (
        <View style={[styles.viewerHead, { paddingTop: insets.top + 6, backgroundColor: colors.surface, borderBottomColor: colors.border }]}>
            <TouchableOpacity onPress={onClose} style={styles.headBtn} accessibilityRole="button" accessibilityLabel="Back to the grid" hitSlop={8}>
                <Ionicons name="arrow-back" size={24} color={colors.textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.viewerTitle, { color: colors.textPrimary }]} numberOfLines={1}>{title}</Text>
            <Text style={[styles.viewerCount, { color: colors.textSecondary }]}>{posts.length ? `${safeIndex + 1} of ${posts.length}` : ''}</Text>
        </View>
    ), [insets.top, colors, onClose, title, posts.length, safeIndex]);

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
            <View style={{ flex: 1, backgroundColor: colors.background }}>
                {header}
                {visible && posts.length ? (
                    <FlatList
                        ref={listRef}
                        data={posts}
                        keyExtractor={p => String(p.id)}
                        horizontal
                        pagingEnabled
                        showsHorizontalScrollIndicator={false}
                        initialScrollIndex={Math.min(startIndex, posts.length - 1)}
                        getItemLayout={(_d, i) => ({ length: width, offset: width * i, index: i })}
                        onViewableItemsChanged={onViewable}
                        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
                        windowSize={3}
                        initialNumToRender={1}
                        maxToRenderPerBatch={2}
                        renderItem={({ item, index: i }) => {
                            const target = shownPost(item);
                            const ls = likeState[target?.id] || { liked: Boolean(target?.isLiked), likes: Number(target?.likesCount) || 0 };
                            return (
                                <ViewerPage
                                    post={item}
                                    width={width}
                                    active={i === safeIndex}
                                    muted={muted}
                                    onToggleMute={() => setMuted(m => !m)}
                                    ownerName={ownerName}
                                    ownerAvatar={ownerAvatar}
                                    liked={ls.liked}
                                    likes={ls.likes}
                                    onLike={() => like(item)}
                                    canLike={canLike && Boolean(user?.uid)}
                                    commentsCount={Number(target?.commentsCount) || 0}
                                    onComments={onComments ? () => onComments(target) : undefined}
                                    actions={actions?.(item)}
                                    bottomPad={insets.bottom}
                                />
                            );
                        }}
                    />
                ) : null}
            </View>
        </Modal>
    );
}

/** A button in the viewer's action row (kept here so both profiles look the same). */
export function ViewerAction({ icon, label, onPress, tone = 'default', filled = false }: {
    icon: string; label: string; onPress: () => void; tone?: 'default' | 'danger' | 'primary'; filled?: boolean;
}) {
    const { colors } = useTheme();
    const fg = tone === 'danger' ? colors.error : tone === 'primary' ? colors.primary : colors.textPrimary;
    const bg = filled ? (tone === 'danger' ? colors.error : colors.primary) : tone === 'danger' ? 'rgba(239,68,68,0.1)' : colors.surfaceLight;
    return (
        <TouchableOpacity onPress={onPress} style={[styles.actionBtn, { backgroundColor: bg, borderColor: filled ? bg : colors.border }]} accessibilityRole="button" accessibilityLabel={label}>
            <Ionicons name={icon as any} size={17} color={filled ? colors.textInverse : fg} />
            <Text style={[styles.actionText, { color: filled ? colors.textInverse : fg }]} numberOfLines={1}>{label}</Text>
        </TouchableOpacity>
    );
}

const styles = StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', width: '100%' },
    center: { alignItems: 'center', justifyContent: 'center' },
    textTile: { padding: 8, justifyContent: 'center' },
    textTileText: { color: '#fff', fontSize: 12, fontWeight: '700', lineHeight: 16 },
    tileIcons: { position: 'absolute', top: 6, right: 6, flexDirection: 'row', gap: 4 },
    tileIcon: { textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 3 },
    badge: { position: 'absolute', left: 4, bottom: 4, right: 4, flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 8, alignSelf: 'flex-start' },
    badgeText: { color: '#fff', fontSize: 10, fontWeight: '800', flexShrink: 1 },
    viewerHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACING.sm, paddingBottom: 8, borderBottomWidth: 1, gap: 8 },
    headBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    viewerTitle: { flex: 1, fontSize: FONT_SIZES.md, fontWeight: '800' },
    viewerCount: { fontSize: 13, fontWeight: '600', paddingRight: SPACING.sm },
    pageHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: SPACING.md },
    pageAvatar: { width: 36, height: 36, borderRadius: 18 },
    pageName: { fontSize: 15, fontWeight: '800' },
    pageMeta: { fontSize: 12 },
    muteChip: { position: 'absolute', right: 10, bottom: 10, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 12, padding: 5 },
    textPage: { marginHorizontal: SPACING.md, borderRadius: 16, minHeight: 220, padding: SPACING.lg, justifyContent: 'center' },
    textPageText: { color: '#fff', fontSize: 20, fontWeight: '800', lineHeight: 28 },
    pageBody: { paddingHorizontal: SPACING.md, paddingTop: SPACING.sm, gap: 8 },
    pageCounts: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    countBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 },
    countText: { fontSize: 15, fontWeight: '700' },
    price: { fontSize: 17, fontWeight: '900' },
    caption: { fontSize: 15, lineHeight: 22 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: SPACING.sm },
    actionBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, minHeight: 42, borderRadius: 12, borderWidth: 1 },
    actionText: { fontSize: 14, fontWeight: '800' },
});
