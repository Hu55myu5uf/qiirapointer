import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    TextInput,
    ActivityIndicator,
    RefreshControl,
    Modal,
    ScrollView,
    Platform,
    Alert,
    useWindowDimensions,
    StatusBar,
    Animated,
    TouchableWithoutFeedback,
} from 'react-native';
import { KeyboardAvoidingView, KeyboardScroll } from '../components/Keyboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
// Cached, downscaled images (expo-image) with the same props as React Native Image
import { Image } from '../components/CachedImage';
import { FlashList } from '@shopify/flash-list';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../context/ThemeContext';
import { SPACING, FONT_SIZES, BORDER_RADIUS, SHADOWS } from '../constants/theme';
import { PLACEHOLDER_AVATARS } from '../assets';
import { POPULAR_CATEGORIES, subCategoryOf, mainCategoryOf } from '../constants/categories';
import CategoryPickerModal from '../components/CategoryPickerModal';
import { postAPI, moderationAPI, eventAPI } from '../services/api';
import { eventWhen, dateBadge, modeLabel } from '../constants/events';
import CommentsSheet from '../components/CommentsSheet';
import { useUploadStore } from '../store/uploadStore';
import { useMediaComposer } from '../hooks/useMediaComposer';
import { useCreativeTools, buildMediaEdits, photoForUpload } from '../hooks/useCreativeTools';
import { filterStyle, hasFilter } from '../utils/filters';
import FilterTint from '../components/FilterTint';
import { FILTERS_AVAILABLE } from '../utils/bakeFilter';
import TextOverlays from '../components/TextOverlays';
import { PickedMedia } from '../utils/pickMedia';
import { sharePost, shareVendorProfile } from '../services/shareService';
import VerificationBadge, { VerificationBadgeInline } from '../components/VerificationBadge';
import CartButton from '../components/CartButton';
import BrandHeader, { HeaderIconButton, useCollapsibleHeader } from '../components/BrandHeader';
import { MentionText, MentionSuggestions } from '../components/Mentions';
import SharePostModal from '../components/SharePostModal';
import RepostSheet from '../components/RepostSheet';
import { downloadPostMedia } from '../utils/downloadMedia';
import ReportModal from '../components/ReportModal';
import TabSwipeHandler from '../components/TabSwipeHandler';
import ShowcaseFeed, { ShowcaseVideo, PhotoVoice, isVideoUri } from '../components/ShowcaseFeed';
import { useLivePromotions, mergeSponsored, promoKey, SponsoredRow, PromoTapArea } from '../components/Sponsored';
import { auth } from '../config/firebase';
import { useAuthStore } from '../store/authStore';
import { useCartStore } from '../store/cartStore';
import { openChat } from '../navigation/openChat';
import { PromoteThis, PromoteType, PromoteTarget } from './AdminPromotionsScreen';


// Multi-media carousel component for posts with multiple images
function PostMediaCarousel({ item, colors, styles, isActive = false, muted = true, onToggleMute }: {
    item: any; colors: any; styles: any;
    /** This post is the one mostly on screen: its video plays (muted until tapped). */
    isActive?: boolean; muted?: boolean; onToggleMute?: () => void;
}) {
    const [activeIndex, setActiveIndex] = React.useState(0);
    const mediaList: string[] = (item.mediaUrls && item.mediaUrls.length > 0)
        ? item.mediaUrls
        : [item.mediaUrl || item.thumbnailUrl || 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=800'];
    const isReel = item.type === 'reel';
    const isMulti = mediaList.length > 1;
    // Measured from the card itself, so it follows rotation, split screen and tablet widths
    const { width: windowWidth } = useWindowDimensions();
    const [measuredWidth, setMeasuredWidth] = React.useState(0);
    const containerWidth = measuredWidth || Math.min(windowWidth, 680);

    const isVideoAt = (url: string, idx: number) => isVideoUri(url) || (isReel && idx === 0 && item.mediaType !== 'image');
    const edits: any[] = Array.isArray(item.mediaEdits) ? item.mediaEdits : [];
    const hasVideo = mediaList.some((u, i) => isVideoAt(u, i)) || edits.some(e => e?.voice);
    const poster = item.thumbnailUrl && !isVideoUri(item.thumbnailUrl) ? item.thumbnailUrl : undefined;

    // Only the video on screen gets a player; the rest show their cover picture
    const renderMedia = (url: string, idx: number) => {
        const edit = edits[idx];
        const playing = isActive && idx === activeIndex;
        if (!isVideoAt(url, idx)) {
            const photo = (
                <View style={styles.postMedia}>
                    <Image source={{ uri: url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                    <TextOverlays overlays={edit?.overlays} aspect={edit?.aspect} />
                    {edit?.voice ? <PhotoVoice voice={edit.voice} playing={playing} muted={muted} /> : null}
                </View>
            );
            return edit?.voice ? (
                <TouchableWithoutFeedback onPress={onToggleMute} accessibilityLabel="Photo with voice. Tap to turn sound on or off">{photo}</TouchableWithoutFeedback>
            ) : photo;
        }
        return (
            <TouchableWithoutFeedback onPress={onToggleMute} accessibilityLabel="Video. Tap to turn sound on or off">
                <View style={styles.postMedia}>
                    {poster ? <Image source={{ uri: poster }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
                    {playing ? (
                        <ShowcaseVideo uri={url} shouldPlay isMuted={muted} options={idx === 0 ? item.videoOptions : undefined} voice={edit?.voice} filter={edit?.filter} />
                    ) : (
                        <View style={styles.playHint}><Ionicons name="play" size={28} color="#fff" /></View>
                    )}
                    <TextOverlays overlays={edit?.overlays} aspect={edit?.aspect} />
                </View>
            </TouchableWithoutFeedback>
        );
    };

    const handleScroll = (event: any) => {
        const x = event.nativeEvent.contentOffset.x;
        const idx = Math.round(x / containerWidth);
        setActiveIndex(idx);
    };

    return (
        <View style={styles.mediaContainer} onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== measuredWidth) setMeasuredWidth(w);
        }}>
            {isMulti ? (
                <ScrollView
                    horizontal
                    pagingEnabled
                    showsHorizontalScrollIndicator={false}
                    onMomentumScrollEnd={handleScroll}
                    style={{ width: containerWidth }}
                >
                    {mediaList.map((url: string, idx: number) => (
                        <View key={idx} style={{ width: containerWidth, height: '100%' }}>
                            {renderMedia(url, idx)}
                        </View>
                    ))}
                </ScrollView>
            ) : (
                renderMedia(mediaList[0], 0)
            )}

            {/* Sound on / off for the playing video */}
            {hasVideo && isActive ? (
                <TouchableOpacity
                    onPress={onToggleMute}
                    style={styles.muteButton}
                    accessibilityRole="button"
                    accessibilityLabel={muted ? 'Turn sound on' : 'Turn sound off'}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                    <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={16} color="#fff" />
                </TouchableOpacity>
            ) : null}

            {/* Showcase badge */}
            {isReel && (
                <View style={styles.reelBadge}>
                    <Ionicons name="play" size={14} color="#fff" />
                    <Text style={styles.reelBadgeText}>SHOWCASE</Text>
                </View>
            )}

            {/* Multi-media counter badge */}
            {isMulti && (
                <View style={{
                    position: 'absolute', top: SPACING.sm, right: SPACING.sm,
                    backgroundColor: 'rgba(0,0,0,0.7)', paddingHorizontal: 10, paddingVertical: 4,
                    borderRadius: BORDER_RADIUS.round, flexDirection: 'row', alignItems: 'center', gap: 4,
                }}>
                    <Ionicons name="images" size={12} color="#fff" />
                    <Text style={{ color: '#fff', fontSize: 11, fontWeight: 'bold' }}>
                        {activeIndex + 1}/{mediaList.length}
                    </Text>
                </View>
            )}

            {/* Pagination dots */}
            {isMulti && (
                <View style={{
                    position: 'absolute', bottom: 10, alignSelf: 'center',
                    flexDirection: 'row', gap: 5,
                }}>
                    {mediaList.map((_: string, idx: number) => (
                        <View key={idx} style={{
                            width: activeIndex === idx ? 18 : 6,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: activeIndex === idx ? colors.primary : 'rgba(255,255,255,0.6)',
                        }} />
                    ))}
                </View>
            )}

            {/* Price badge */}
            {item.price !== undefined && item.price !== null && item.price !== '' && Number(item.price) > 0 ? (
                <View style={styles.priceBadge}>
                    <Text style={styles.priceBadgeText}>
                        {item.currency === 'USD' ? '$' : '₦'}
                        {Number(item.price).toLocaleString()}
                    </Text>
                </View>
            ) : null}
        </View>
    );
}

const CATEGORIES = POPULAR_CATEGORIES;


/**
 * Puts upcoming events between feed posts: the first after post 5, then one every 10 posts,
 * each event once. A feed shorter than that still gets one card, at the end.
 */
function mergeEventCards(list: any[], events: any[], first = 5, every = 10): any[] {
    if (!events.length) return list;
    const out: any[] = [];
    let next = 0;
    list.forEach((item, i) => {
        out.push(item);
        const position = i + 1;
        if (next < events.length && position >= first && (position - first) % every === 0) {
            const e = events[next++];
            out.push({ id: `event_${e.id}`, type: 'event_card', event: e });
        }
    });
    if (next === 0) out.push({ id: `event_${events[0].id}`, type: 'event_card', event: events[0] });
    return out;
}

export default function ExploreScreen({ navigation, route }: any) {
    const { colors } = useTheme();
    const { userRole } = useAuthStore();
    const { addItem, isInCart } = useCartStore();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors, insets.top), [colors, insets.top]);
    const isScreenFocused = useIsFocused();
    // Feed videos: the post mostly on screen plays, muted until the viewer taps it
    const [playingPostId, setPlayingPostId] = useState<string | null>(null);
    const [feedMuted, setFeedMuted] = useState(true);
    const feedViewability = useRef({ itemVisiblePercentThreshold: 60, minimumViewTime: 150 }).current;
    const onFeedViewable = useRef(({ viewableItems }: { viewableItems: Array<{ item: any; isViewable: boolean }> }) => {
        const first = viewableItems.find(v => v.isViewable && v.item?.id);
        setPlayingPostId(first ? promoKey(first.item) : null);
    }).current;

    const [activeTab, setActiveTab] = useState<'feed' | 'reels'>('feed');
    // Collapsing top area: on the feed it follows scrolling; on Showcase it slides away when you
    // move on to the next video and comes back when you go back
    const collapsible = useCollapsibleHeader(true, activeTab === 'reels' ? 'paged' : 'scroll');
    useEffect(() => { collapsible.reset(); }, [activeTab]);

    useEffect(() => {
        if (route?.params?.subTab) {
            setActiveTab(route.params.subTab);
        } else if (route?.params?.initialSubTab) {
            setActiveTab(route.params.initialSubTab);
        }
    }, [route?.params?.subTab, route?.params?.initialSubTab, route?.params?.at]); // `at`: a swipe back from Homes re-applies the page

    // Opened from a notification ("X mentioned you"): show that post's comments
    useEffect(() => {
        const postId = route?.params?.openPostId;
        if (!postId) return;
        navigation.setParams({ openPostId: undefined });
        postAPI.getPost(postId)
            .then(res => { if (res.data?.post) handleOpenComments(res.data.post); })
            .catch(() => Alert.alert('Post unavailable', 'This post may have been removed.'));
    }, [route?.params?.openPostId]);
    const [selectedCategory, setSelectedCategory] = useState<string>('All');
    const [showCategoryModal, setShowCategoryModal] = useState<boolean>(false);
    const [searchQuery, setSearchQuery] = useState<string>('');
    // Search lives behind the magnifier in the top bar; it opens a search box under the bar
    const [searchOpen, setSearchOpen] = useState(false);
    // Upcoming approved events, shown as cards between posts on the feed
    const [feedEvents, setFeedEvents] = useState<any[]>([]);
    const [posts, setPosts] = useState<any[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [refreshing, setRefreshing] = useState<boolean>(false);

    // Comments Modal State
    const [commentModalVisible, setCommentModalVisible] = useState<boolean>(false);
    const [activePost, setActivePost] = useState<any>(null);
    const [selectedPostToShare, setSelectedPostToShare] = useState<any>(null);
    const [repostTarget, setRepostTarget] = useState<any>(null);

    // Change a post wherever it appears: on its own, or inside someone's repost
    const patchPost = useCallback((postId: string, fn: (p: any) => any) => {
        setPosts(prev => prev.map(p => {
            if (p.id === postId) return fn(p);
            if (p.original?.id === postId) return { ...p, original: fn(p.original) };
            return p;
        }));
    }, []);

    const handleRepost = (item: any) => {
        if (!currentUserId) { Alert.alert('Sign In Required', 'Please sign in to repost.'); return; }
        if ((item.authorId || item.vendorId) === currentUserId) { Alert.alert('Your post', "You can't repost your own post. Share it instead."); return; }
        if (item.allowRepost === false && !item.isReposted) { Alert.alert('Reposting is off', 'The owner has turned off reposting for this post.'); return; }
        setRepostTarget(item);
    };
    const onRepostChanged = (postId: string, reposted: boolean, count: number) => {
        patchPost(postId, p => ({ ...p, isReposted: reposted, repostsCount: count }));
        // Undo: my repost card disappears from the feed
        if (!reposted) setPosts(prev => prev.filter(p => !(p.type === 'repost' && p.authorId === currentUserId && p.original?.id === postId)));
    };

    const handleDownload = (item: any) => {
        const isOwner = (item.authorId || item.vendorId) === currentUserId;
        if (item.allowDownload === false && !isOwner) { Alert.alert('Downloads are off', 'The owner has turned off downloads for this post.'); return; }
        const urls: string[] = (item.mediaUrls && item.mediaUrls.length ? item.mediaUrls : [item.mediaUrl]).filter(Boolean);
        if (!urls.length) { Alert.alert('Nothing to save', 'This post has no photo or video.'); return; }
        downloadPostMedia(urls, item.id);
    };

    const toggleSetting = async (item: any, key: 'allowDownload' | 'allowRepost') => {
        const next = item[key] === false;
        patchPost(item.id, p => ({ ...p, [key]: next }));
        try {
            await postAPI.updateSettings(item.id, { [key]: next });
        } catch (e: any) {
            patchPost(item.id, p => ({ ...p, [key]: !next }));
            Alert.alert('Error', e?.response?.data?.error || 'Could not save.');
        }
    };
    // Admin: "Promote this" on a business post
    const [promoteItem, setPromoteItem] = useState<{ type: PromoteType; target: PromoteTarget } | null>(null);
    const [reportModalData, setReportModalData] = useState<{
        visible: boolean;
        targetType: 'post' | 'comment' | 'user' | 'vendor';
        targetId: string;
        targetUserId?: string;
        targetTitle?: string;
    } | null>(null);

    // Client Community Post State
    const [clientPostModalVisible, setClientPostModalVisible] = useState<boolean>(false);
    const [clientPostText, setClientPostText] = useState<string>('');
    const [clientPostFlair, setClientPostFlair] = useState<'update' | 'question' | 'shoutout'>('update');
    const [clientPostImage, setClientPostImage] = useState<string>('');
    const [clientTaggedVendor, setClientTaggedVendor] = useState<string>('');
    const [postingClient, setPostingClient] = useState<boolean>(false);

    const currentUserId = auth.currentUser?.uid;

    // Paged feed: the first page loads on open; more pages load as you scroll ("infinite scroll")
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [feedError, setFeedError] = useState(false);
    const postsRef = useRef<any[]>([]);
    postsRef.current = posts;

    const feedParams = useCallback((before?: string) => ({
        type: activeTab === 'reels' ? 'reel' : 'all',
        category: selectedCategory !== 'All' ? selectedCategory : undefined,
        limit: 20,
        ...(before ? { before } : {}),
    }), [activeTab, selectedCategory]);

    const fetchPosts = useCallback(async () => {
        try {
            // Only show the full-screen spinner when there is nothing on screen yet
            if (postsRef.current.length === 0) setLoading(true);
            const response = await postAPI.getFeed(feedParams() as any);
            setPosts(response.data.posts || []);
            setNextCursor(response.data.nextCursor || null);
            setFeedError(false);
        } catch (error) {
            console.error('Fetch feed error:', error);
            setFeedError(true);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [feedParams]);

    const loadMorePosts = useCallback(async () => {
        if (!nextCursor || loadingMore || loading) return;
        setLoadingMore(true);
        try {
            const response = await postAPI.getFeed(feedParams(nextCursor) as any);
            const more = response.data.posts || [];
            setPosts(prev => {
                const seen = new Set(prev.map(p => p.id));
                return [...prev, ...more.filter((p: any) => !seen.has(p.id))];
            });
            setNextCursor(response.data.nextCursor || null);
        } catch (error) {
            console.error('Load more posts error:', error);
        } finally {
            setLoadingMore(false);
        }
    }, [nextCursor, loadingMore, loading, feedParams]);

    // Reload when the screen gains focus or the tab/category changes (once — no double fetch)
    useFocusEffect(
        useCallback(() => {
            fetchPosts();
        }, [fetchPosts])
    );

    // A post finished uploading in the background: show it
    const uploadsDone = useUploadStore(st => st.completed);
    useEffect(() => { if (uploadsDone) handleRefresh(); }, [uploadsDone]);

    const handleRefresh = () => {
        setRefreshing(true);
        fetchPosts();
    };

    // Community post photo: same pick → crop flow as everywhere else
    const composer = useMediaComposer();
    const [clientPostMedia, setClientPostMedia] = useState<PickedMedia | null>(null);
    const pickClientPhoto = async (camera: boolean) => {
        const res = await composer.pick({ kinds: 'images', max: 1, wantDataUri: true, camera, doneLabel: 'Done' });
        if (res?.[0]) { setClientPostImage(res[0].dataUri || res[0].uri); setClientPostMedia(res[0]); }
    };
    // "Aa" text and voice-over on the community photo
    const clientCreative = useCreativeTools(fn => setClientPostMedia(m => (m ? fn([m])[0] : m)));
    const handlePickClientImage = () => {
        Alert.alert(
            'Add Photo to Post',
            'Choose an option:',
            [
                { text: 'Snap with Camera', onPress: () => pickClientPhoto(true) },
                { text: 'Choose from Gallery', onPress: () => pickClientPhoto(false) },
                { text: 'Cancel', style: 'cancel' },
            ]
        );
    };

    const handlePublishClientPost = async () => {
        if (!clientPostText.trim() && !clientPostImage) {
            Alert.alert('Empty Post', 'Please write a message or add a photo to share with the community.');
            return;
        }

        if (!currentUserId) {
            Alert.alert('Sign In Required', 'Please sign in to publish a community post.');
            return;
        }

        setPostingClient(true);
        try {
            const authUser = auth.currentUser;
            const storeUser = useAuthStore.getState().user;
            const authorName = authUser?.displayName || (storeUser as any)?.displayName || authUser?.email?.split('@')[0] || 'Community Member';
            const authorAvatar = authUser?.photoURL || (storeUser as any)?.photoURL || (storeUser as any)?.profileImage || '';

            const res = await postAPI.create({
                userId: currentUserId,
                authorId: currentUserId,
                authorType: 'client',
                authorName,
                authorAvatar,
                caption: clientPostText.trim(),
                clientPostType: clientPostFlair,
                taggedVendorName: clientTaggedVendor.trim() || undefined,
                mediaUrl: (clientPostImage && clientPostMedia ? await photoForUpload(clientPostMedia) : clientPostImage) || undefined,
                ...(clientPostImage && clientPostMedia ? { mediaEdits: await buildMediaEdits([clientPostMedia]) } : {}),
            });

            if (res.data?.post) {
                setPosts((prev) => [res.data.post, ...prev]);
            }
            setClientPostText('');
            setClientPostImage('');
            setClientPostMedia(null);
            setClientTaggedVendor('');
            setClientPostFlair('update');
            setClientPostModalVisible(false);
            Alert.alert('Published 🎉', 'Your post is now live in the Pointer community feed!');
        } catch (error: any) {
            console.error('Client post error:', error);
            const msg = error.response?.data?.error || error.message || 'Failed to publish post';
            Alert.alert('Error', msg);
        } finally {
            setPostingClient(false);
        }
    };

    const handleLike = async (postId: string) => {
        if (!currentUserId) {
            Alert.alert('Sign In Required', 'Please sign in to like posts.');
            return;
        }

        // Optimistic UI update (also inside reposts of it)
        patchPost(postId, (post) => {
            const newLiked = !post.isLiked;
            return {
                ...post,
                isLiked: newLiked,
                likesCount: newLiked ? post.likesCount + 1 : Math.max(0, post.likesCount - 1),
            };
        });

        try {
            await postAPI.likePost(postId, currentUserId);
        } catch (error) {
            console.error('Like error:', error);
            // Revert on error
            fetchPosts();
        }
    };

    const handleOpenComments = (post: any) => {
        setActivePost(post);
        setCommentModalVisible(true);
    };

    // Keeps the post's comment count in step with the comments sheet
    const handleCommentCount = (postId: string, delta: number) => {
        setPosts(prev => prev.map(p => p.id === postId ? { ...p, commentsCount: Math.max(0, (p.commentsCount || 0) + delta) } : p));
    };

    const handleShare = async (post: any) => {
        setSelectedPostToShare(post);
    };

    const handleDeletePost = async (postId: string) => {
        const userId = auth.currentUser?.uid;
        if (!userId) {
            Alert.alert('Authentication required', 'Please sign in to delete a post.');
            return;
        }

        const performDelete = async () => {
            try {
                await postAPI.deletePost(postId, { userId, role: userRole || 'client' });
                setPosts((prev) => prev.filter((p) => p.id !== postId));
                Alert.alert('Deleted', 'Post deleted successfully');
            } catch (error: any) {
                console.error('Delete post error:', error);
                const msg = error.response?.data?.error || error.message || 'Failed to delete post';
                Alert.alert('Error', msg);
            }
        };

        Alert.alert(
            'Delete Post',
            'Are you sure you want to permanently delete this post? This action cannot be undone.',
            [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete', style: 'destructive', onPress: performDelete },
            ]
        );
    };

    const filteredPosts = posts.filter((p) => {
        if (!searchQuery) return true;
        const q = searchQuery.toLowerCase();
        return (
            (p.caption || '').toLowerCase().includes(q) ||
            (p.vendorName || '').toLowerCase().includes(q) ||
            (p.category || '').toLowerCase().includes(q) ||
            (p.tags || []).some((t: string) => t.toLowerCase().includes(q))
        );
    });

    // Paid promotions (none while switched off): sponsored posts in the feed, videos in Showcase.
    // Not mixed into search results.
    const feedPromos = useLivePromotions('feed', undefined, activeTab === 'feed');
    const showcasePromos = useLivePromotions('showcase', undefined, activeTab === 'reels');
    // Events in the feed: featured first, then the soonest. Refreshed when Explore is opened,
    // at most every 5 minutes. Event categories are not business categories, so the cards only
    // show on "All" (and not while searching).
    const eventsLoadedAt = useRef(0);
    useFocusEffect(useCallback(() => {
        if (Date.now() - eventsLoadedAt.current < 5 * 60 * 1000) return;
        eventsLoadedAt.current = Date.now();
        eventAPI.list({ when: 'upcoming', limit: 20 })
            .then(res => {
                const list = (res.data?.events || [])
                    .filter((e: any) => e && e.status !== 'cancelled' && new Date(e.endAt).getTime() > Date.now())
                    .sort((a: any, b: any) => (Number(Boolean(b.featured)) - Number(Boolean(a.featured)))
                        || String(a.startAt).localeCompare(String(b.startAt)));
                setFeedEvents(list.slice(0, 12));
            })
            .catch(() => { eventsLoadedAt.current = 0; });
    }, []));
    const showEventsInFeed = activeTab === 'feed' && !searchQuery && selectedCategory === 'All';
    const withSponsored = searchQuery ? filteredPosts
        : mergeSponsored(filteredPosts, activeTab === 'reels' ? showcasePromos : feedPromos);
    const listedPosts = showEventsInFeed ? mergeEventCards(withSponsored, feedEvents) : withSponsored;

    // The + in the top bar: a small menu instead of a big "Share an experience" card in the feed
    const [createMenuVisible, setCreateMenuVisible] = useState(false);
    const createOptions: Array<{ key: string; icon: any; color: string; title: string; hint: string; onPress: () => void }> = [
        ...(userRole === 'vendor' ? [{
            key: 'product', icon: 'pricetag-outline', color: colors.primary, title: 'Product post or Showcase',
            hint: 'Show your products, prices and videos', onPress: () => navigation.navigate('CreatePost'),
        }] : []),
        {
            key: 'question', icon: 'help-circle-outline', color: '#3B82F6', title: 'Ask a question',
            hint: 'Get answers from the community', onPress: () => { setClientPostFlair('question'); setClientPostModalVisible(true); },
        },
        {
            key: 'shoutout', icon: 'star-outline', color: '#F59E0B', title: 'Recommend a vendor',
            hint: 'Tell others about a business you liked', onPress: () => { setClientPostFlair('shoutout'); setClientPostModalVisible(true); },
        },
        {
            key: 'update', icon: 'image-outline', color: '#10B981', title: 'Photo / update',
            hint: 'Share an experience with a photo', onPress: () => { setClientPostFlair('update'); setClientPostModalVisible(true); },
        },
    ];

    const handlePostMoreOptions = (item: any) => {
        const isSelf = auth.currentUser?.uid === (item.authorId || item.vendorId);
        const targetUserId = item.authorId || item.vendorId;
        const targetName = item.vendorName || 'Creator';

        const target = item.type === 'repost' && item.original ? item.original : item;
        const ownsTarget = auth.currentUser?.uid === (target.authorId || target.vendorId);
        Alert.alert(
            'Post Options',
            'Safety & community options for this post:',
            [
                (target.mediaUrl || target.mediaUrls?.length) && (ownsTarget || target.allowDownload !== false) ? {
                    text: '⬇️ Save to phone',
                    onPress: () => handleDownload(target),
                } : null,
                ownsTarget && target.type !== 'repost' ? {
                    text: target.allowDownload === false ? '✅ Allow downloads' : '🚫 Turn off downloads',
                    onPress: () => toggleSetting(target, 'allowDownload'),
                } : null,
                ownsTarget && target.type !== 'repost' ? {
                    text: target.allowRepost === false ? '✅ Allow reposts' : '🚫 Turn off reposts',
                    onPress: () => toggleSetting(target, 'allowRepost'),
                } : null,
                {
                    text: '🛡️ Report Post',
                    onPress: () => {
                        setReportModalData({
                            visible: true,
                            targetType: 'post',
                            targetId: item.id,
                            targetUserId,
                            targetTitle: item.caption || `Post by ${targetName}`,
                        });
                    }
                },
                !isSelf && targetUserId ? {
                    text: `🚫 Block @${targetName}`,
                    style: 'destructive',
                    onPress: () => {
                        Alert.alert(
                            'Block User',
                            `Are you sure you want to block ${targetName}? Their posts will be hidden from your feed and they will not be able to message you.`,
                            [
                                { text: 'Cancel', style: 'cancel' },
                                {
                                    text: 'Block',
                                    style: 'destructive',
                                    onPress: async () => {
                                        try {
                                            await moderationAPI.blockUser(targetUserId, targetName);
                                            setPosts(prev => prev.filter(p => p.authorId !== targetUserId && p.vendorId !== targetUserId));
                                            Alert.alert('Blocked', `${targetName} has been blocked.`);
                                        } catch (err: any) {
                                            Alert.alert('Error', err.response?.data?.message || 'Failed to block user.');
                                        }
                                    }
                                }
                            ]
                        );
                    }
                } : null,
                { text: 'Cancel', style: 'cancel' }
            ].filter(Boolean) as any
        );
    };

    // An event between posts: banner, date badge, title, when and where, and a button to open it
    const renderEventCard = (item: any) => {
        const e = item.event;
        const badge = dateBadge(e.startAt);
        const where = e.mode === 'virtual' ? 'Online' : [e.venueName, e.city || e.state].filter(Boolean).join(', ');
        const open = () => navigation.navigate('EventDetail', { eventId: e.id });
        return (
            <View style={styles.eventCard}>
                <View style={styles.eventCardHead}>
                    <Ionicons name="calendar" size={14} color={colors.primary} />
                    <Text style={styles.eventCardHeadText}>{e.featured ? 'Featured event' : 'Upcoming event'}</Text>
                    <View style={{ flex: 1 }} />
                    <TouchableOpacity onPress={() => navigation.navigate('Events')} hitSlop={8} accessibilityRole="button">
                        <Text style={styles.eventCardMore}>All events</Text>
                    </TouchableOpacity>
                </View>
                <TouchableOpacity activeOpacity={0.9} onPress={open} accessibilityRole="button" accessibilityLabel={`Event: ${e.title}. Open`}>
                    {e.bannerUrl ? <Image source={{ uri: e.bannerUrl }} style={styles.eventCardBanner} contentFit="cover" /> : (
                        <View style={[styles.eventCardBanner, styles.eventCardBannerEmpty]}>
                            <Ionicons name="calendar-outline" size={40} color={colors.textTertiary} />
                        </View>
                    )}
                    <View style={styles.eventCardBody}>
                        <View style={styles.eventDate}>
                            <Text style={styles.eventDateMonth}>{badge.month}</Text>
                            <Text style={styles.eventDateDay}>{badge.day}</Text>
                        </View>
                        <View style={{ flex: 1, gap: 2 }}>
                            <Text style={styles.eventCardTitle} numberOfLines={2}>{e.title}</Text>
                            <Text style={styles.eventCardMeta} numberOfLines={1}>{eventWhen(e.startAt, e.endAt)}</Text>
                            <Text style={styles.eventCardMeta} numberOfLines={1}>{modeLabel(e.mode)}{where ? ` · ${where}` : ''}</Text>
                        </View>
                    </View>
                </TouchableOpacity>
                <TouchableOpacity style={styles.eventCardButton} onPress={open} accessibilityRole="button">
                    <Text style={styles.eventCardButtonText}>View event</Text>
                    <Ionicons name="arrow-forward" size={16} color={colors.textInverse} />
                </TouchableOpacity>
            </View>
        );
    };

    const renderPostItem = ({ item }: { item: any }) => {
        if (item.type === 'event_card') return renderEventCard(item);
        if (item.type === 'repost') return renderRepost(item);
        return renderPostCard(item);
    };

    // "Ada reposted": who reposted (and their comment) above the original post
    const renderRepost = (item: any) => {
        if (!item.original) return null;
        const mine = item.authorId === currentUserId;
        const openReposter = () => {
            if (item.authorType === 'vendor') navigation.navigate('VendorDetails', { vendorId: item.authorId });
            else navigation.navigate('UserProfileView', { userId: item.authorId, userName: item.vendorName });
        };
        return (
            <View>
                <View style={styles.repostHeader}>
                    <Ionicons name="repeat" size={16} color={colors.textSecondary} />
                    <TouchableOpacity onPress={openReposter} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }} accessibilityRole="button">
                        <Image source={item.vendorImage ? { uri: item.vendorImage } : PLACEHOLDER_AVATARS.client} style={styles.repostAvatar} />
                        <Text style={styles.repostText} numberOfLines={1}>
                            <Text style={{ fontWeight: '800', color: colors.textPrimary }}>{mine ? 'You' : item.vendorName}</Text> reposted
                        </Text>
                    </TouchableOpacity>
                    {mine || userRole === 'admin' ? (
                        <TouchableOpacity onPress={() => handleDeletePost(item.id)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove repost">
                            <Ionicons name="close" size={18} color={colors.textTertiary} />
                        </TouchableOpacity>
                    ) : (
                        <TouchableOpacity onPress={() => handlePostMoreOptions(item)} hitSlop={8} accessibilityRole="button" accessibilityLabel="More">
                            <Ionicons name="ellipsis-horizontal" size={16} color={colors.textTertiary} />
                        </TouchableOpacity>
                    )}
                </View>
                {item.caption ? (
                    <View style={styles.repostComment}>
                        <MentionText text={item.caption} mentions={item.mentions} navigation={navigation} style={styles.repostCommentText} />
                    </View>
                ) : null}
                {renderPostCard(item.original, promoKey(item))}
            </View>
        );
    };

    const renderPostCard = (item: any, listKey?: string) => {
        const isReel = item.type === 'reel';
        const isClientPost = item.authorType === 'client';
        const canDelete = auth.currentUser?.uid === (item.authorId || item.vendorId) || userRole === 'admin';
        const hasMedia = Boolean(item.mediaUrl || (item.mediaUrls && item.mediaUrls.length > 0));

        return (
            <PromoTapArea promo={item.__promotion}>
            <View style={[styles.postCard, isClientPost && styles.clientPostCard]}>
                {item.__promotion ? <SponsoredRow promo={item.__promotion} /> : null}
                {/* Header */}
                <View style={styles.postHeader}>
                    {isClientPost ? (
                        /* Client Profile Header */
                        <View style={styles.vendorInfoRow}>
                            <View style={{ position: 'relative' }}>
                                <Image
                                    source={item.vendorImage ? { uri: item.vendorImage } : PLACEHOLDER_AVATARS.client}
                                    style={styles.vendorAvatar}
                                />
                            </View>
                            <View style={styles.vendorTextContainer}>
                                <View style={styles.vendorNameRow}>
                                    <Text style={styles.vendorName} numberOfLines={1}>
                                        {item.vendorName || 'Community Member'}
                                    </Text>
                                    <VerificationBadgeInline
                                        isVerified={Boolean(item.isVerified || item.is_verified || item.isAdmin)}
                                        isAdmin={Boolean(item.isAdmin)}
                                        size={16}
                                    />
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                                    <View style={styles.communityFlairBadge}>
                                        <Text style={styles.communityFlairText}>
                                            {item.clientPostType === 'question' ? '❓ Question' : item.clientPostType === 'shoutout' ? '⭐ Recommendation' : '💭 Community Post'}
                                        </Text>
                                    </View>
                                    {item.taggedVendorName ? (
                                        <View style={styles.taggedVendorBadge}>
                                            <Text style={styles.taggedVendorText} numberOfLines={1}>
                                                🛍️ @{item.taggedVendorName}
                                            </Text>
                                        </View>
                                    ) : null}
                                </View>
                            </View>
                        </View>
                    ) : (
                        /* Vendor Profile Header */
                        <TouchableOpacity
                            style={styles.vendorInfoRow}
                            onPress={() => navigation.navigate('VendorDetails', { vendorId: item.vendorId })}
                            activeOpacity={0.8}
                        >
                            <View style={{ position: 'relative' }}>
                                <Image
                                    source={{
                                        uri: item.vendorImage || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100',
                                    }}
                                    style={styles.vendorAvatar}
                                />
                            </View>
                            <View style={styles.vendorTextContainer}>
                                <View style={styles.vendorNameRow}>
                                    <Text style={styles.vendorName} numberOfLines={1}>
                                        {item.vendorName}
                                    </Text>
                                    <VerificationBadgeInline
                                        isVerified={Boolean(item.isVerified || item.is_verified || item.isAdmin || item.role === 'admin' || item.vendorId === 'v8MwaOet0ISfZAWXIDAPAGcg1td2')}
                                        isAdmin={Boolean(item.isAdmin || item.role === 'admin' || item.vendorId === 'v8MwaOet0ISfZAWXIDAPAGcg1td2')}
                                        size={16}
                                    />
                                </View>
                                {/* Short label: the subcategory ("Spoken Word Artist"); the full
                                    category is on the vendor's page */}
                                <Text style={styles.vendorCategory} numberOfLines={1}>
                                    {subCategoryOf(item.vendorCategory || item.category) || mainCategoryOf(item.vendorCategory || item.category)}
                                </Text>
                            </View>
                        </TouchableOpacity>
                    )}

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACING.xs }}>
                        {!isClientPost && (
                            <TouchableOpacity
                                style={styles.viewVendorButton}
                                onPress={() => navigation.navigate('VendorDetails', { vendorId: item.vendorId })}
                            >
                                <Text style={styles.viewVendorButtonText}>View Store</Text>
                            </TouchableOpacity>
                        )}

                        {userRole === 'admin' && !isClientPost && item.type !== 'repost' && item.type !== 'community' && (
                                <TouchableOpacity
                                    style={{ padding: 6 }}
                                    onPress={() => setPromoteItem({
                                        type: item.type === 'reel' || item.type === 'showcase' ? 'showcase' : 'post',
                                        target: { id: item.id, title: item.caption || '', image: item.thumbnailUrl || item.mediaUrls?.[0] || item.mediaUrl || null },
                                    })}
                                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                    accessibilityRole="button"
                                    accessibilityLabel="Promote this post"
                                >
                                    <Ionicons name="megaphone-outline" size={16} color={colors.primary} />
                                </TouchableOpacity>
                        )}

                        {canDelete && (
                            <TouchableOpacity
                                style={{
                                    padding: 6,
                                    borderRadius: BORDER_RADIUS.sm,
                                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                                    borderWidth: 1,
                                    borderColor: 'rgba(239, 68, 68, 0.3)',
                                }}
                                onPress={() => handleDeletePost(item.id)}
                            >
                                <Ionicons name="trash-outline" size={16} color={colors.error} />
                            </TouchableOpacity>
                        )}

                        <TouchableOpacity
                            style={{ padding: 6 }}
                            onPress={() => handlePostMoreOptions(item)}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                            <Ionicons name="ellipsis-vertical" size={16} color={colors.textSecondary} />
                        </TouchableOpacity>
                    </View>
                </View>

                {/* Media Image(s) / Showcase video (if present) */}
                {hasMedia ? (
                    <PostMediaCarousel
                        item={item}
                        colors={colors}
                        styles={styles}
                        isActive={(listKey || promoKey(item)) === playingPostId && isScreenFocused && activeTab === 'feed'}
                        muted={feedMuted}
                        onToggleMute={() => setFeedMuted(m => !m)}
                    />
                ) : null}

                {/* Action Bar */}
                <View style={styles.actionsBar}>
                    <View style={styles.leftActions}>
                        {/* Like Button */}
                        <TouchableOpacity
                            style={styles.actionIconButton}
                            onPress={() => handleLike(item.id)}
                            activeOpacity={0.7}
                        >
                            <Ionicons
                                name={item.isLiked ? 'heart' : 'heart-outline'}
                                size={24}
                                color={item.isLiked ? colors.error : colors.textPrimary}
                            />
                            <Text style={[styles.actionCount, item.isLiked && { color: colors.error }]}>
                                {item.likesCount || 0}
                            </Text>
                        </TouchableOpacity>

                        {/* Comment Button */}
                        <TouchableOpacity
                            style={styles.actionIconButton}
                            onPress={() => handleOpenComments(item)}
                            activeOpacity={0.7}
                        >
                            <Ionicons name="chatbubble-outline" size={22} color={colors.textPrimary} />
                            <Text style={styles.actionCount}>{item.commentsCount || 0}</Text>
                        </TouchableOpacity>

                        {/* Repost Button */}
                        <TouchableOpacity
                            style={styles.actionIconButton}
                            onPress={() => handleRepost(item)}
                            activeOpacity={0.7}
                            accessibilityRole="button"
                            accessibilityLabel={item.isReposted ? 'Reposted' : 'Repost'}
                        >
                            <Ionicons name="repeat" size={24} color={item.isReposted ? '#10B981' : colors.textPrimary} />
                            {item.repostsCount ? (
                                <Text style={[styles.actionCount, item.isReposted && { color: '#10B981' }]}>{item.repostsCount}</Text>
                            ) : null}
                        </TouchableOpacity>

                        {/* Share Button */}
                        <TouchableOpacity
                            style={styles.actionIconButton}
                            onPress={() => handleShare(item)}
                            activeOpacity={0.7}
                        >
                            <Ionicons name="share-social-outline" size={22} color={colors.textPrimary} />
                        </TouchableOpacity>

                        {/* Add to Cart Button (Vendors only) */}
                        {!isClientPost && (
                            <TouchableOpacity
                                style={styles.actionIconButton}
                                onPress={() => {
                                    addItem({
                                        id: item.id,
                                        title: item.caption ? item.caption.substring(0, 45) : item.vendorName,
                                        caption: item.caption,
                                        mediaUrl: item.mediaUrl,
                                        price: item.price || 0,
                                        currency: item.currency || 'NGN',
                                        vendorId: item.vendorId,
                                        vendorName: item.vendorName,
                                    }, currentUserId);
                                    Alert.alert('Saved to Cart 🛒', `Saved "${item.vendorName}" product to your Cart!`);
                                }}
                                activeOpacity={0.7}
                            >
                                <Ionicons
                                    name={isInCart(item.id) ? 'cart' : 'cart-outline'}
                                    size={22}
                                    color={isInCart(item.id) ? colors.primary : colors.textPrimary}
                                />
                            </TouchableOpacity>
                        )}
                    </View>

                    {/* Chat Button */}
                    <TouchableOpacity
                        style={styles.chatVendorButton}
                        onPress={() =>
                            openChat(navigation, {
                                otherUserId: item.authorId || item.vendorId,
                                otherUserName: item.vendorName,
                                otherUserImage: item.vendorImage,
                                receiverId: item.authorId || item.vendorId,
                                receiverName: item.vendorName,
                                receiverImage: item.vendorImage,
                            })
                        }
                    >
                        <Ionicons name={isClientPost ? "chatbubble-ellipses-outline" : "chatbubbles-outline"} size={16} color={colors.primary} />
                        <Text style={styles.chatVendorText}>{isClientPost ? "Reply" : "Inquire"}</Text>
                    </TouchableOpacity>
                </View>

                {/* Caption & Tags */}
                <View style={styles.captionContainer}>
                    <MentionText
                        style={styles.captionText}
                        text={item.caption || ''}
                        mentions={item.mentions}
                        navigation={navigation}
                        prefix={<Text style={styles.captionVendorName}>{item.vendorName} </Text>}
                    />

                    {item.tags && item.tags.length > 0 && (
                        <View style={styles.tagsContainer}>
                            {item.tags.map((tag: string, i: number) => (
                                <Text key={i} style={styles.tagText}>
                                    #{tag}{' '}
                                </Text>
                            ))}
                        </View>
                    )}

                    <Text style={styles.timestampText}>
                        {new Date(item.createdAt).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                        })}{item.editedAt ? ' · Edited' : ''}
                    </Text>
                </View>
            </View>
            </PromoTapArea>
        );
    };

    return (
        <TabSwipeHandler
            currentTab="Explore"
            navigation={navigation}
            activeSubTab={activeTab}
            onSubTabChange={(sub) => setActiveTab(sub)}
        >
            <View style={styles.container}>
                {/* Top area: Pointer bar + search + feed switch + categories. On the feed it slides away
                    while scrolling down and comes back on scrolling up. */}
            <Animated.View style={collapsible.style} onLayout={collapsible.onLayout}>
            <BrandHeader
                navigation={navigation}
                actions={
                    <>
                        <HeaderIconButton
                            icon={searchOpen || searchQuery ? 'search' : 'search-outline'}
                            filled={searchOpen || !!searchQuery}
                            label="Search"
                            onPress={() => {
                                if (searchOpen) { setSearchOpen(false); setSearchQuery(''); }
                                else setSearchOpen(true);
                            }}
                        />
                        <HeaderIconButton icon="people-outline" label="Communities" onPress={() => navigation.navigate('Communities')} />
                        <View style={styles.headerCart}><CartButton size={22} /></View>
                        <HeaderIconButton
                            icon="add"
                            filled
                            label="Create a post"
                            onPress={() => setCreateMenuVisible(true)}
                        />
                    </>
                }
            >
                {/* Search box: opened from the magnifier in the top bar */}
                {searchOpen || searchQuery ? (
                    <View style={styles.searchContainer}>
                        <Ionicons name="search-outline" size={18} color={colors.textTertiary} />
                        <TextInput
                            style={styles.searchInput}
                            placeholder="Search products, services, showcase..."
                            placeholderTextColor={colors.textTertiary}
                            value={searchQuery}
                            onChangeText={setSearchQuery}
                            autoFocus={!searchQuery}
                            returnKeyType="search"
                        />
                        <TouchableOpacity onPress={() => { setSearchQuery(''); setSearchOpen(false); }} hitSlop={8}
                            accessibilityRole="button" accessibilityLabel="Close search">
                            <Ionicons name="close-circle" size={20} color={colors.textTertiary} />
                        </TouchableOpacity>
                    </View>
                ) : null}

                {/* The main parts of Explore: big, clear tiles (swipe moves between them too) */}
                <View style={styles.sectionTiles}>
                    {([
                        { key: 'feed', label: 'Feed', icon: 'grid', a11y: 'Explore feed', active: activeTab === 'feed', onPress: () => setActiveTab('feed') },
                        { key: 'reels', label: 'Showcase', icon: 'play-circle', a11y: 'Showcase videos', active: activeTab === 'reels', onPress: () => setActiveTab('reels') },
                        { key: 'homes', label: 'Homes', icon: 'home', a11y: 'Homes and spaces for rent or sale', active: false, onPress: () => navigation.navigate('Listings') },
                        { key: 'events', label: 'Events', icon: 'calendar', a11y: 'Events', active: false, onPress: () => navigation.navigate('Events') },
                        { key: 'jobs', label: 'Jobs', icon: 'briefcase', a11y: 'Jobs: people asking for services', active: false, onPress: () => navigation.navigate('Jobs') },
                    ] as const).map(t => (
                        <TouchableOpacity
                            key={t.key}
                            style={[styles.sectionTile, t.active && styles.sectionTileActive]}
                            onPress={t.onPress}
                            activeOpacity={0.85}
                            accessibilityRole="tab"
                            accessibilityLabel={t.a11y}
                            accessibilityState={{ selected: t.active }}
                        >
                            <View style={[styles.sectionIcon, t.active && styles.sectionIconActive]}>
                                <Ionicons name={(t.active ? t.icon : `${t.icon}-outline`) as any} size={20} color={t.active ? colors.primary : colors.textPrimary} />
                            </View>
                            <Text style={[styles.sectionLabel, t.active && styles.sectionLabelActive]} numberOfLines={1}>{t.label}</Text>
                        </TouchableOpacity>
                    ))}
                </View>

                {/* Category Filter Chips */}
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.categoriesContainer}
                >
                    {(selectedCategory !== 'All' && !CATEGORIES.includes(selectedCategory)
                        ? ['All', selectedCategory, ...CATEGORIES.filter(c => c !== 'All')]
                        : CATEGORIES
                    ).map((cat) => (
                        <TouchableOpacity
                            key={cat}
                            style={[
                                styles.categoryChip,
                                selectedCategory === cat && styles.categoryChipActive,
                            ]}
                            onPress={() => setSelectedCategory(cat)}
                        >
                            <Text
                                style={[
                                    styles.categoryChipText,
                                    selectedCategory === cat && styles.categoryChipTextActive,
                                ]}
                            >
                                {cat}
                            </Text>
                        </TouchableOpacity>
                    ))}
                    <TouchableOpacity
                        style={[styles.categoryChip, { backgroundColor: `${colors.primary}15`, borderColor: colors.primary }]}
                        onPress={() => setShowCategoryModal(true)}
                    >
                        <Text style={[styles.categoryChipText, { color: colors.primary, fontWeight: '700' }]}>
                            🌐 All Categories
                        </Text>
                    </TouchableOpacity>
                </ScrollView>
            </BrandHeader>
            </Animated.View>
            {collapsible.statusBarCover}

            <CategoryPickerModal
                visible={showCategoryModal}
                onClose={() => setShowCategoryModal(false)}
                selectedCategory={selectedCategory}
                onSelectCategory={(catName) => setSelectedCategory(catName)}
                title="Browse by Category"
                subtitle="Filter feed and vendors by industry"
                allowSubcategories={false}
            />

            {/* Posts / Showcase List */}
            {loading ? (
                <View style={styles.loadingContainer}>
                    <ActivityIndicator size="large" color={colors.primary} />
                </View>
            ) : activeTab === 'reels' ? (
                <ShowcaseFeed
                    posts={listedPosts}
                    isFocused={isScreenFocused}
                    onLike={handleLike}
                    onComment={handleOpenComments}
                    onShare={handleShare}
                    onChat={(item) =>
                        openChat(navigation, {
                            otherUserId: item.authorId || item.vendorId,
                            otherUserName: item.vendorName,
                            otherUserImage: item.vendorImage,
                            receiverId: item.authorId || item.vendorId,
                            receiverName: item.vendorName,
                            receiverImage: item.vendorImage,
                        })
                    }
                    onVendorPress={(vendorId) => navigation.navigate('VendorDetails', { vendorId })}
                    onAddToCart={(item) => {
                        addItem(
                            {
                                id: item.id,
                                title: item.caption ? item.caption.substring(0, 45) : item.vendorName,
                                caption: item.caption,
                                mediaUrl: item.mediaUrl,
                                price: item.price || 0,
                                currency: item.currency || 'NGN',
                                vendorId: item.vendorId,
                                vendorName: item.vendorName,
                            },
                            currentUserId
                        );
                        Alert.alert('Saved to Cart 🛒', `Saved "${item.vendorName}" product to your Cart!`);
                    }}
                    isInCart={(id) => isInCart(id)}
                    onRefresh={handleRefresh}
                    refreshing={refreshing}
                    topInset={collapsible.overlap}
                    onRepost={handleRepost}
                    onIndexChange={(index, prev) => collapsible.setHidden(index > 0 && index > prev)}
                />
            ) : (
                <FlashList
                    data={listedPosts}
                    keyExtractor={promoKey}
                    renderItem={renderPostItem}
                    getItemType={(item: any) => (item?.type === 'event_card' ? 'event' : item?.type === 'repost' ? 'repost' : 'post')}
                    extraData={`${playingPostId}|${feedMuted}|${isScreenFocused}`}
                    viewabilityConfig={feedViewability}
                    onViewableItemsChanged={onFeedViewable}
                    ListEmptyComponent={
                        <View style={styles.emptyContainer}>
                            <Ionicons name="images-outline" size={56} color={colors.textTertiary} />
                            <Text style={styles.emptyTitle}>No posts found</Text>
                            <Text style={styles.emptySubtitle}>
                                Be the first to share a post, question, or showcase products in this category!
                            </Text>
                            {userRole === 'vendor' ? (
                                <TouchableOpacity
                                    style={styles.emptyCreateButton}
                                    onPress={() => navigation.navigate('CreatePost')}
                                >
                                    <Text style={styles.emptyCreateButtonText}>Create Post</Text>
                                </TouchableOpacity>
                            ) : (
                                <TouchableOpacity
                                    style={styles.emptyCreateButton}
                                    onPress={() => setClientPostModalVisible(true)}
                                >
                                    <Text style={styles.emptyCreateButtonText}>Share with Community</Text>
                                </TouchableOpacity>
                            )}
                        </View>
                    }
                    contentContainerStyle={{ ...styles.listContent, paddingTop: collapsible.height + SPACING.sm }}
                    onScroll={collapsible.onScroll}
                    scrollEventThrottle={16}
                    refreshControl={
                        <RefreshControl
                            refreshing={refreshing}
                            onRefresh={handleRefresh}
                            progressViewOffset={collapsible.height}
                            colors={[colors.primary]}
                            tintColor={colors.primary}
                        />
                    }
                    // Infinite scroll: fetch the next page when ~2 screens from the end
                    onEndReached={loadMorePosts}
                    onEndReachedThreshold={2}
                    ListFooterComponent={
                        loadingMore ? (
                            <ActivityIndicator style={{ marginVertical: SPACING.lg }} color={colors.primary} />
                        ) : feedError && posts.length > 0 ? (
                            <TouchableOpacity onPress={handleRefresh} style={{ padding: SPACING.lg, alignItems: 'center' }}>
                                <Text style={{ color: colors.primary, fontWeight: '600' }}>Couldn't refresh — tap to retry</Text>
                            </TouchableOpacity>
                        ) : undefined
                    }
                    // FlashList recycles rows, so long feeds stay smooth on low-end phones
                />
            )}

            {/* Create menu (opened from the + in the top bar) */}
            <Modal
                visible={createMenuVisible}
                transparent
                animationType="slide"
                onRequestClose={() => setCreateMenuVisible(false)}
            >
                <TouchableWithoutFeedback onPress={() => setCreateMenuVisible(false)}>
                    <View style={styles.menuBackdrop}>
                        <TouchableWithoutFeedback>
                            <View style={[styles.menuSheet, { paddingBottom: SPACING.lg + insets.bottom }]}>
                                <View style={styles.menuHandle} />
                                <Text style={styles.menuTitle}>Create</Text>
                                {createOptions.map(o => (
                                    <TouchableOpacity
                                        key={o.key}
                                        style={styles.menuRow}
                                        onPress={() => { setCreateMenuVisible(false); o.onPress(); }}
                                        accessibilityRole="button"
                                        accessibilityLabel={o.title}
                                    >
                                        <View style={[styles.menuIcon, { backgroundColor: o.color + '22' }]}>
                                            <Ionicons name={o.icon} size={20} color={o.color} />
                                        </View>
                                        <View style={{ flex: 1, minWidth: 0 }}>
                                            <Text style={styles.menuRowTitle}>{o.title}</Text>
                                            <Text style={styles.menuRowHint} numberOfLines={1}>{o.hint}</Text>
                                        </View>
                                        <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </TouchableWithoutFeedback>
                    </View>
                </TouchableWithoutFeedback>
            </Modal>

            {/* Comments (with replies) */}
            <CommentsSheet
                visible={commentModalVisible}
                post={activePost}
                onClose={() => setCommentModalVisible(false)}
                onCountChange={handleCommentCount}
                navigation={navigation}
            />

            {/* Client Community Post Modal */}
            <Modal
                visible={clientPostModalVisible}
                animationType="slide"
                transparent={true}
                onRequestClose={() => setClientPostModalVisible(false)}
            >
                <KeyboardAvoidingView
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                    style={styles.modalOverlay}
                >
                    <View style={styles.clientPostModalContent}>
                        {/* Header */}
                        <View style={styles.clientModalHeader}>
                            <View>
                                <Text style={styles.clientModalTitle}>Create Community Post</Text>
                                <Text style={styles.clientModalSubtitle}>
                                    Share questions, recommendations, or discoveries
                                </Text>
                            </View>
                            <TouchableOpacity
                                onPress={() => setClientPostModalVisible(false)}
                                style={styles.modalCloseButton}
                            >
                                <Ionicons name="close" size={24} color={colors.textPrimary} />
                            </TouchableOpacity>
                        </View>

                        <KeyboardScroll style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
                            {/* Flair / Category Selector */}
                            <Text style={styles.modalSectionLabel}>Post Type</Text>
                            <View style={styles.flairSelectorRow}>
                                <TouchableOpacity
                                    style={[
                                        styles.flairTab,
                                        clientPostFlair === 'update' && styles.flairTabActive,
                                    ]}
                                    onPress={() => setClientPostFlair('update')}
                                >
                                    <Ionicons
                                        name="chatbubble-outline"
                                        size={14}
                                        color={clientPostFlair === 'update' ? '#fff' : colors.textSecondary}
                                    />
                                    <Text
                                        style={[
                                            styles.flairTabText,
                                            clientPostFlair === 'update' && styles.flairTabTextActive,
                                        ]}
                                    >
                                        Update / Story
                                    </Text>
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={[
                                        styles.flairTab,
                                        clientPostFlair === 'question' && styles.flairTabActive,
                                    ]}
                                    onPress={() => setClientPostFlair('question')}
                                >
                                    <Ionicons
                                        name="help-circle-outline"
                                        size={14}
                                        color={clientPostFlair === 'question' ? '#fff' : colors.textSecondary}
                                    />
                                    <Text
                                        style={[
                                            styles.flairTabText,
                                            clientPostFlair === 'question' && styles.flairTabTextActive,
                                        ]}
                                    >
                                        Ask Question
                                    </Text>
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={[
                                        styles.flairTab,
                                        clientPostFlair === 'shoutout' && styles.flairTabActive,
                                    ]}
                                    onPress={() => setClientPostFlair('shoutout')}
                                >
                                    <Ionicons
                                        name="star-outline"
                                        size={14}
                                        color={clientPostFlair === 'shoutout' ? '#fff' : colors.textSecondary}
                                    />
                                    <Text
                                        style={[
                                            styles.flairTabText,
                                            clientPostFlair === 'shoutout' && styles.flairTabTextActive,
                                        ]}
                                    >
                                        Recommendation
                                    </Text>
                                </TouchableOpacity>
                            </View>

                            {/* Caption Text Input */}
                            <TextInput
                                style={styles.clientTextInput}
                                placeholder={
                                    clientPostFlair === 'question'
                                        ? "Ask the Pointer community (e.g., 'Where can I find the best bespoke shoes in Abuja?')..."
                                        : clientPostFlair === 'shoutout'
                                        ? "Write a review or recommendation for a vendor or product you loved..."
                                        : "What's on your mind? Share your thoughts, styles, or tips..."
                                }
                                placeholderTextColor={colors.textTertiary}
                                value={clientPostText}
                                onChangeText={setClientPostText}
                                multiline
                                numberOfLines={4}
                                textAlignVertical="top"
                            />
                            <MentionSuggestions text={clientPostText} onChangeText={setClientPostText} max={4} />

                            {/* Optional Tagged Vendor Input */}
                            <View style={styles.clientTagVendorContainer}>
                                <Ionicons name="pricetag-outline" size={16} color={colors.primary} />
                                <TextInput
                                    style={styles.clientTagVendorInput}
                                    placeholder="Tag a vendor name (optional, e.g. Royal Fabrics)"
                                    placeholderTextColor={colors.textTertiary}
                                    value={clientTaggedVendor}
                                    onChangeText={setClientTaggedVendor}
                                />
                            </View>

                            {/* Photo Preview if chosen */}
                            {clientPostImage ? (
                                <View style={styles.clientImagePreviewContainer}>
                                    <View style={{ width: '100%', height: '100%', overflow: 'hidden', filter: filterStyle(clientPostMedia?.creative?.filter) } as any}>
                                        <Image source={{ uri: clientPostImage }} style={styles.clientImagePreview} />
                                    </View>
                                    <FilterTint filter={clientPostMedia?.creative?.filter} />
                                    <TextOverlays overlays={clientPostMedia?.creative?.overlays} aspect={clientPostMedia?.width && clientPostMedia?.height ? clientPostMedia.width / clientPostMedia.height : null} />
                                    <TouchableOpacity
                                        style={styles.clientImageRemoveBtn}
                                        onPress={() => { setClientPostImage(''); setClientPostMedia(null); }}
                                    >
                                        <Ionicons name="close" size={16} color="#fff" />
                                    </TouchableOpacity>
                                    {clientPostMedia ? (
                                        <View style={{ position: 'absolute', right: 8, bottom: 8, flexDirection: 'row', gap: 6 }}>
                                            <TouchableOpacity onPress={() => clientCreative.openText(clientPostMedia)} accessibilityRole="button" accessibilityLabel="Add text"
                                                style={{ height: 32, paddingHorizontal: 12, borderRadius: 16, backgroundColor: clientPostMedia.creative?.overlays?.length ? '#fff' : 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center' }}>
                                                <Text style={{ color: clientPostMedia.creative?.overlays?.length ? '#000' : '#fff', fontWeight: '900' }}>Aa</Text>
                                            </TouchableOpacity>
                                            {FILTERS_AVAILABLE ? (
                                                <TouchableOpacity onPress={() => clientCreative.openFilter(clientPostMedia)} accessibilityRole="button" accessibilityLabel="Filters"
                                                    style={{ height: 32, width: 32, borderRadius: 16, backgroundColor: hasFilter(clientPostMedia.creative?.filter) ? '#fff' : 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center' }}>
                                                    <Ionicons name="color-filter-outline" size={16} color={hasFilter(clientPostMedia.creative?.filter) ? '#000' : '#fff'} />
                                                </TouchableOpacity>
                                            ) : null}
                                            {Platform.OS !== 'web' ? (
                                                <TouchableOpacity onPress={() => clientCreative.openVoice(clientPostMedia)} accessibilityRole="button" accessibilityLabel="Voice-over"
                                                    style={{ height: 32, width: 32, borderRadius: 16, backgroundColor: clientPostMedia.creative?.voice ? '#fff' : 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center' }}>
                                                    <Ionicons name="mic" size={16} color={clientPostMedia.creative?.voice ? '#000' : '#fff'} />
                                                </TouchableOpacity>
                                            ) : null}
                                        </View>
                                    ) : null}
                                </View>
                            ) : null}

                            {clientCreative.modals}

                            {/* Photo Picker Button */}
                            <TouchableOpacity
                                style={styles.clientAddMediaBtn}
                                onPress={handlePickClientImage}
                                activeOpacity={0.7}
                            >
                                <Ionicons name="camera-outline" size={20} color={colors.primary} />
                                <Text style={styles.clientAddMediaBtnText}>
                                    {clientPostImage ? 'Change Photo (Camera / Gallery)' : 'Add Photo (Snap or Gallery)'}
                                </Text>
                            </TouchableOpacity>
                        </KeyboardScroll>

                        {/* Submit Button */}
                        <TouchableOpacity
                            style={[
                                styles.clientPublishBtn,
                                (!clientPostText.trim() && !clientPostImage) && { opacity: 0.5 },
                            ]}
                            onPress={handlePublishClientPost}
                            disabled={(!clientPostText.trim() && !clientPostImage) || postingClient}
                        >
                            {postingClient ? (
                                <ActivityIndicator size="small" color={colors.textInverse} />
                            ) : (
                                <>
                                    <Ionicons name="paper-plane" size={18} color={colors.textInverse} />
                                    <Text style={styles.clientPublishBtnText}>Publish to Community</Text>
                                </>
                            )}
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            <SharePostModal
                visible={!!selectedPostToShare}
                onClose={() => setSelectedPostToShare(null)}
                post={selectedPostToShare}
                onRepost={selectedPostToShare ? () => handleRepost(selectedPostToShare) : undefined}
                onDownload={selectedPostToShare ? () => handleDownload(selectedPostToShare) : undefined}
            />
            <RepostSheet post={repostTarget} onClose={() => setRepostTarget(null)} onChanged={onRepostChanged} />

            {promoteItem ? <PromoteThis type={promoteItem.type} target={promoteItem.target} onClose={() => setPromoteItem(null)} /> : null}
            {reportModalData && (
                <ReportModal
                    visible={reportModalData.visible}
                    onClose={() => setReportModalData(null)}
                    targetType={reportModalData.targetType}
                    targetId={reportModalData.targetId}
                    targetUserId={reportModalData.targetUserId}
                    targetTitle={reportModalData.targetTitle}
                />
            )}
            {/* Photo editor (opens above the post sheet) */}
            {composer.editor}
        </View>
        </TabSwipeHandler>
    );
}

const getStyles = (colors: any, topInset: number = 0) => {
    // Real safe-area inset (notch, punch-hole camera, landscape); fall back to the status bar height
    const statusBarHeight = topInset || (Platform.OS === 'android' ? (StatusBar.currentHeight || 24) : 0);
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.background,
        },
        header: {
            backgroundColor: colors.surface,
            paddingTop: statusBarHeight + SPACING.xs,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
        },
        headerTitleRow: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingHorizontal: SPACING.lg,
            marginBottom: SPACING.sm,
        },
        headerTitle: {
            fontSize: FONT_SIZES.xxl,
            fontWeight: '900',
            color: colors.textPrimary,
        },
        headerRightActions: {},
        createPostHeaderButton: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.primary,
            paddingHorizontal: SPACING.md,
            paddingVertical: 6,
            borderRadius: BORDER_RADIUS.round,
            gap: 4,
        },
        createPostHeaderText: {
            color: colors.textInverse,
            fontWeight: '700',
            fontSize: FONT_SIZES.xs,
        },
        headerCart: {
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
        },
        searchContainer: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.surfaceLight,
            marginHorizontal: SPACING.md,
            paddingHorizontal: SPACING.md,
            paddingVertical: Platform.OS === 'ios' ? 8 : 2,
            minHeight: 40,
            borderRadius: BORDER_RADIUS.md,
            marginBottom: SPACING.sm,
            borderWidth: 1,
            borderColor: colors.border,
            gap: SPACING.xs,
        },
        searchInput: {
            flex: 1,
            fontSize: FONT_SIZES.sm,
            color: colors.textPrimary,
        },
        feedTypeSwitcher: {
            flexDirection: 'row',
            marginHorizontal: SPACING.md,
            backgroundColor: colors.surfaceLight,
            borderRadius: BORDER_RADIUS.md,
            padding: 4,
            marginBottom: SPACING.sm,
        },
        switcherTab: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: 6,
            minHeight: 34,
            borderRadius: BORDER_RADIUS.sm,
            gap: 6,
        },
        switcherTabActive: {
            backgroundColor: colors.primary,
        },
        switcherTabText: {
            fontSize: FONT_SIZES.xs,
            fontWeight: '700',
            color: colors.textSecondary,
        },
        switcherTabTextActive: {
            color: colors.textInverse,
        },
        sectionTiles: {
            flexDirection: 'row',
            gap: 6,
            marginHorizontal: SPACING.md,
            marginBottom: SPACING.sm,
        },
        sectionTile: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: 8,
            paddingHorizontal: 2,
            borderRadius: 16,
            backgroundColor: colors.surfaceLight,
            borderWidth: 1,
            borderColor: colors.border,
            gap: 4,
        },
        sectionTileActive: {
            backgroundColor: colors.primary,
            borderColor: colors.primary,
            ...SHADOWS.small,
        },
        sectionIcon: {
            width: 34,
            height: 34,
            borderRadius: 17,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface,
        },
        sectionIconActive: {
            backgroundColor: colors.textInverse,
        },
        sectionLabel: {
            fontSize: 11,
            fontWeight: '800',
            color: colors.textPrimary,
        },
        sectionLabelActive: {
            color: colors.textInverse,
        },
        eventCard: {
            backgroundColor: colors.surface,
            marginBottom: SPACING.md,
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: colors.border,
            width: '100%',
            maxWidth: 680,
            alignSelf: 'center',
            paddingBottom: SPACING.md,
        },
        eventCardHead: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.sm,
        },
        eventCardHeadText: {
            fontSize: 12,
            fontWeight: '800',
            color: colors.primary,
            textTransform: 'uppercase',
            letterSpacing: 0.4,
        },
        eventCardMore: {
            fontSize: 13,
            fontWeight: '700',
            color: colors.textSecondary,
        },
        eventCardBanner: {
            width: '100%',
            aspectRatio: 16 / 9,
            backgroundColor: colors.surfaceLight,
        },
        eventCardBannerEmpty: {
            alignItems: 'center',
            justifyContent: 'center',
        },
        eventCardBody: {
            flexDirection: 'row',
            gap: 12,
            paddingHorizontal: SPACING.md,
            paddingTop: SPACING.md,
        },
        eventDate: {
            width: 52,
            height: 56,
            borderRadius: 12,
            backgroundColor: `${colors.primary}18`,
            alignItems: 'center',
            justifyContent: 'center',
        },
        eventDateMonth: {
            fontSize: 11,
            fontWeight: '800',
            color: colors.primary,
        },
        eventDateDay: {
            fontSize: 22,
            fontWeight: '900',
            color: colors.textPrimary,
        },
        eventCardTitle: {
            fontSize: FONT_SIZES.md,
            fontWeight: '800',
            color: colors.textPrimary,
        },
        eventCardMeta: {
            fontSize: 13,
            color: colors.textSecondary,
        },
        eventCardButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            marginHorizontal: SPACING.md,
            marginTop: SPACING.md,
            minHeight: 42,
            borderRadius: 12,
            backgroundColor: colors.primary,
        },
        eventCardButtonText: {
            color: colors.textInverse,
            fontWeight: '800',
            fontSize: 14,
        },
        categoriesContainer: {
            paddingHorizontal: SPACING.md,
            paddingBottom: SPACING.sm,
            gap: SPACING.xs,
        },
        categoryChip: {
            paddingHorizontal: 10,
            paddingVertical: 3,
            borderRadius: BORDER_RADIUS.round,
            backgroundColor: colors.surfaceLight,
            borderWidth: 1,
            borderColor: colors.border,
            marginRight: SPACING.xs,
        },
        categoryChipActive: {
            backgroundColor: colors.primary,
            borderColor: colors.primary,
        },
        categoryChipText: {
            fontSize: 11,
            fontWeight: '600',
            color: colors.textSecondary,
        },
        categoryChipTextActive: {
            color: colors.textInverse,
        },
        listContent: {
            paddingVertical: SPACING.md,
        },
        postCard: {
            backgroundColor: colors.surface,
            marginBottom: SPACING.md,
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: colors.border,
            width: '100%',
            maxWidth: 680,
            alignSelf: 'center',
        },
        postHeader: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.sm,
        },
        vendorInfoRow: {
            flexDirection: 'row',
            alignItems: 'center',
            flex: 1,
            marginRight: SPACING.sm,
        },
        vendorAvatar: {
            width: 40,
            height: 40,
            borderRadius: 20,
            marginRight: SPACING.sm,
            backgroundColor: colors.surfaceLight,
        },
        vendorTextContainer: {
            flex: 1,
        },
        vendorNameRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
        },
        vendorName: {
            fontSize: FONT_SIZES.sm,
            fontWeight: '700',
            color: colors.textPrimary,
        },
        vendorCategory: {
            fontSize: FONT_SIZES.xs,
            color: colors.textSecondary,
        },
        viewVendorButton: {
            paddingHorizontal: SPACING.sm,
            paddingVertical: 4,
            borderRadius: BORDER_RADIUS.sm,
            borderWidth: 1,
            borderColor: colors.primary,
        },
        viewVendorButtonText: {
            fontSize: FONT_SIZES.xs,
            fontWeight: '600',
            color: colors.primary,
        },
        repostHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: SPACING.md, paddingTop: SPACING.sm, paddingBottom: 4 },
        repostAvatar: { width: 20, height: 20, borderRadius: 10, backgroundColor: colors.border },
        repostText: { color: colors.textSecondary, fontSize: FONT_SIZES.sm, flexShrink: 1 },
        repostComment: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.xs },
        repostCommentText: { color: colors.textPrimary, fontSize: FONT_SIZES.md, lineHeight: 21 },
        mediaContainer: {
            width: '100%',
            height: 360,
            backgroundColor: colors.surfaceLight,
            position: 'relative',
            overflow: 'hidden',
        },
        postMedia: {
            width: '100%',
            height: '100%',
            resizeMode: 'cover',
            backgroundColor: '#000',
        },
        playHint: {
            position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
            alignItems: 'center', justifyContent: 'center',
        },
        muteButton: {
            position: 'absolute', right: SPACING.sm, bottom: SPACING.sm,
            width: 30, height: 30, borderRadius: 15,
            backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center',
        },
        reelBadge: {
            position: 'absolute',
            top: SPACING.sm,
            left: SPACING.sm,
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: 'rgba(0,0,0,0.7)',
            paddingHorizontal: SPACING.sm,
            paddingVertical: 4,
            borderRadius: BORDER_RADIUS.round,
            gap: 4,
        },
        reelBadgeText: {
            color: '#fff',
            fontSize: 10,
            fontWeight: 'bold',
            letterSpacing: 0.5,
        },
        priceBadge: {
            position: 'absolute',
            bottom: SPACING.sm,
            right: SPACING.sm,
            backgroundColor: colors.primary,
            paddingHorizontal: SPACING.md,
            paddingVertical: 6,
            borderRadius: BORDER_RADIUS.round,
            ...SHADOWS.medium,
        },
        priceBadgeText: {
            color: colors.textInverse,
            fontWeight: '900',
            fontSize: FONT_SIZES.sm,
        },
        actionsBar: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.sm,
        },
        leftActions: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: SPACING.md,
        },
        actionIconButton: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
        },
        actionCount: {
            fontSize: FONT_SIZES.xs,
            fontWeight: '600',
            color: colors.textPrimary,
        },
        chatVendorButton: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: SPACING.sm,
            paddingVertical: 4,
            borderRadius: BORDER_RADIUS.round,
            backgroundColor: colors.surfaceLight,
            gap: 4,
        },
        chatVendorText: {
            fontSize: FONT_SIZES.xs,
            fontWeight: '700',
            color: colors.primary,
        },
        captionContainer: {
            paddingHorizontal: SPACING.md,
            paddingBottom: SPACING.md,
        },
        captionText: {
            fontSize: FONT_SIZES.sm,
            color: colors.textPrimary,
            lineHeight: 20,
        },
        captionVendorName: {
            fontWeight: '700',
        },
        tagsContainer: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            marginTop: 4,
        },
        tagText: {
            fontSize: FONT_SIZES.xs,
            color: colors.primary,
            fontWeight: '600',
        },
        timestampText: {
            fontSize: 10,
            color: colors.textTertiary,
            marginTop: 6,
        },
        loadingContainer: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            paddingVertical: 60,
        },
        emptyContainer: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            padding: SPACING.xl * 2,
        },
        emptyTitle: {
            fontSize: FONT_SIZES.lg,
            fontWeight: 'bold',
            color: colors.textPrimary,
            marginTop: SPACING.md,
        },
        emptySubtitle: {
            fontSize: FONT_SIZES.sm,
            color: colors.textSecondary,
            textAlign: 'center',
            marginTop: SPACING.xs,
            lineHeight: 20,
        },
        emptyCreateButton: {
            backgroundColor: colors.primary,
            paddingHorizontal: SPACING.lg,
            paddingVertical: SPACING.sm,
            borderRadius: BORDER_RADIUS.round,
            marginTop: SPACING.lg,
        },
        emptyCreateButtonText: {
            color: colors.textInverse,
            fontWeight: 'bold',
            fontSize: FONT_SIZES.sm,
        },
        modalOverlay: {
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.5)',
            justifyContent: 'flex-end',
        },
        modalContent: {
            // Bottom sheet: full width on phones, a centred card-width sheet on tablets / landscape
            width: '100%',
            maxWidth: 640,
            alignSelf: 'center',
            backgroundColor: colors.surface,
            borderTopLeftRadius: BORDER_RADIUS.lg,
            borderTopRightRadius: BORDER_RADIUS.lg,
            maxHeight: '80%',
            minHeight: '50%',
        },
        modalHeader: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: SPACING.md,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
        },
        modalTitle: {
            fontSize: FONT_SIZES.md,
            fontWeight: 'bold',
            color: colors.textPrimary,
        },
        commentsList: {
            padding: SPACING.md,
        },
        commentsLoading: {
            padding: SPACING.xl,
            alignItems: 'center',
        },
        noCommentsContainer: {
            padding: SPACING.xl,
            alignItems: 'center',
        },
        noCommentsText: {
            color: colors.textSecondary,
            fontSize: FONT_SIZES.sm,
        },
        commentItem: {
            flexDirection: 'row',
            marginBottom: SPACING.md,
        },
        commentAvatar: {
            width: 32,
            height: 32,
            borderRadius: 16,
            marginRight: SPACING.sm,
        },
        commentTextContainer: {
            flex: 1,
            backgroundColor: colors.surfaceLight,
            padding: SPACING.sm,
            borderRadius: BORDER_RADIUS.md,
        },
        commentUserName: {
            fontSize: FONT_SIZES.xs,
            fontWeight: 'bold',
            color: colors.textPrimary,
            marginBottom: 2,
        },
        commentBody: {
            fontSize: FONT_SIZES.sm,
            color: colors.textPrimary,
        },
        commentInputRow: {
            flexDirection: 'row',
            alignItems: 'center',
            padding: SPACING.md,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            gap: SPACING.sm,
        },
        commentTextInput: {
            flex: 1,
            backgroundColor: colors.surfaceLight,
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.sm,
            borderRadius: BORDER_RADIUS.round,
            color: colors.textPrimary,
            fontSize: FONT_SIZES.sm,
        },
        sendCommentButton: {
            padding: SPACING.xs,
        },

        // Create menu
        menuBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
        menuSheet: {
            backgroundColor: colors.surface,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            paddingHorizontal: SPACING.md,
            paddingTop: SPACING.sm,
            width: '100%',
            maxWidth: 680,
            alignSelf: 'center',
        },
        menuHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, alignSelf: 'center', marginBottom: SPACING.sm },
        menuTitle: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary, marginBottom: SPACING.xs, paddingHorizontal: SPACING.xs },
        menuRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, paddingVertical: 12, paddingHorizontal: SPACING.xs, minHeight: 56 },
        menuIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
        menuRowTitle: { fontSize: FONT_SIZES.md, fontWeight: '700', color: colors.textPrimary },
        menuRowHint: { fontSize: FONT_SIZES.sm, color: colors.textSecondary, marginTop: 1 },

        // Client Post Card & Badges
        clientPostCard: {
            borderLeftWidth: 3,
            borderLeftColor: colors.primary,
        },
        communityFlairBadge: {
            backgroundColor: 'rgba(178, 138, 69, 0.15)',
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: BORDER_RADIUS.round,
            alignSelf: 'flex-start',
        },
        communityFlairText: {
            fontSize: 10,
            fontWeight: '700',
            color: colors.primary,
        },
        taggedVendorBadge: {
            backgroundColor: 'rgba(59, 130, 246, 0.12)',
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: BORDER_RADIUS.round,
            maxWidth: 160,
        },
        taggedVendorText: {
            fontSize: 10,
            fontWeight: '600',
            color: '#3B82F6',
        },

        // Client Modal Styles
        clientPostModalContent: {
            backgroundColor: colors.surface,
            borderTopLeftRadius: BORDER_RADIUS.xl,
            borderTopRightRadius: BORDER_RADIUS.xl,
            padding: SPACING.lg,
            maxHeight: '90%',
        },
        clientModalHeader: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: SPACING.md,
            paddingBottom: SPACING.sm,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
        },
        clientModalTitle: {
            fontSize: FONT_SIZES.lg,
            fontWeight: '800',
            color: colors.textPrimary,
        },
        clientModalSubtitle: {
            fontSize: FONT_SIZES.xs,
            color: colors.textSecondary,
            marginTop: 2,
        },
        modalCloseButton: {
            padding: SPACING.xs,
        },
        modalSectionLabel: {
            fontSize: FONT_SIZES.xs,
            fontWeight: '700',
            color: colors.textSecondary,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
            marginBottom: SPACING.xs,
        },
        flairSelectorRow: {
            flexDirection: 'row',
            gap: SPACING.xs,
            marginBottom: SPACING.md,
        },
        flairTab: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            paddingVertical: 8,
            paddingHorizontal: 6,
            borderRadius: BORDER_RADIUS.md,
            backgroundColor: colors.surfaceLight,
            borderWidth: 1,
            borderColor: colors.border,
        },
        flairTabActive: {
            backgroundColor: colors.primary,
            borderColor: colors.primary,
        },
        flairTabText: {
            fontSize: 11,
            fontWeight: '600',
            color: colors.textSecondary,
        },
        flairTabTextActive: {
            color: colors.textInverse,
            fontWeight: '700',
        },
        clientTextInput: {
            backgroundColor: colors.surfaceLight,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: BORDER_RADIUS.md,
            padding: SPACING.md,
            fontSize: FONT_SIZES.sm,
            color: colors.textPrimary,
            minHeight: 110,
            marginBottom: SPACING.md,
        },
        clientTagVendorContainer: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.surfaceLight,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: BORDER_RADIUS.md,
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.sm,
            gap: SPACING.xs,
            marginBottom: SPACING.md,
        },
        clientTagVendorInput: {
            flex: 1,
            fontSize: FONT_SIZES.sm,
            color: colors.textPrimary,
        },
        clientImagePreviewContainer: {
            position: 'relative',
            borderRadius: BORDER_RADIUS.md,
            overflow: 'hidden',
            marginBottom: SPACING.md,
            height: 180,
            backgroundColor: colors.surfaceLight,
        },
        clientImagePreview: {
            width: '100%',
            height: '100%',
            resizeMode: 'cover',
        },
        clientImageRemoveBtn: {
            position: 'absolute',
            top: 8,
            right: 8,
            backgroundColor: 'rgba(0,0,0,0.65)',
            width: 28,
            height: 28,
            borderRadius: 14,
            justifyContent: 'center',
            alignItems: 'center',
        },
        clientAddMediaBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            backgroundColor: colors.surfaceLight,
            borderWidth: 1,
            borderColor: colors.border,
            borderStyle: 'dashed',
            borderRadius: BORDER_RADIUS.md,
            paddingVertical: SPACING.md,
            marginBottom: SPACING.md,
        },
        clientAddMediaBtnText: {
            fontSize: FONT_SIZES.sm,
            fontWeight: '600',
            color: colors.primary,
        },
        clientPublishBtn: {
            backgroundColor: colors.primary,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingVertical: 14,
            borderRadius: BORDER_RADIUS.round,
            marginTop: SPACING.xs,
        },
        clientPublishBtnText: {
            color: colors.textInverse,
            fontWeight: '800',
            fontSize: FONT_SIZES.md,
        },
    });
};
