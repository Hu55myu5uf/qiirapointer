import React, { useState, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    TouchableOpacity,
    ActivityIndicator,
    Linking,
    Platform,
    StatusBar,
    Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
// Cached, downscaled images (expo-image) with the same props as React Native Image
import { Image } from '../components/CachedImage';
import { authAPI, vendorAPI, moderationAPI, postAPI } from '../services/api';
import { SPACING, FONT_SIZES, BORDER_RADIUS, SHADOWS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { useTheme } from '../context/ThemeContext';
import { PLACEHOLDER_AVATARS } from '../assets';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { VerificationBadgeInline, AvatarVerificationBadge } from '../components/VerificationBadge';
import ReportModal from '../components/ReportModal';
import { AboutCard, InfoTiles, InfoTile } from '../components/ProfileKit';
import { verifiedTile, locationTile, categoryTile, sinceTile } from '../utils/profileTiles';
import { openChat } from '../navigation/openChat';
import { mayContactNow, useConsentStore } from '../store/consentStore';
import { auth } from '../config/firebase';
import { ProfileHero, HeroIconButton, HeroMainButton } from '../components/ProfileHero';
import ProfileTabs from '../components/ProfileTabs';
import { PostGrid, PostViewer, ViewerAction } from '../components/PostGrid';
import CommentsSheet from '../components/CommentsSheet';
import { useAuthStore } from '../store/authStore';

export default function UserProfileViewScreen({ route, navigation }: any) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors, insets.top), [colors, insets.top]);

    const { userId, userName: initialName, userImage: initialImage, userRole: initialRole } = route.params || {};

    const [loading, setLoading] = useState(true);
    // Their posts as a grid; tapping one opens it full size
    const [tab, setTab] = useState<'posts' | 'about'>('posts');
    const [posts, setPosts] = useState<any[]>([]);
    const [postsLoading, setPostsLoading] = useState(true);
    const [viewerIndex, setViewerIndex] = useState<number | null>(null);
    const [commentsPost, setCommentsPost] = useState<any>(null);
    const [reportPost, setReportPost] = useState<any>(null);
    const viewerRole = useAuthStore(s => s.userRole);
    const [avatarError, setAvatarError] = useState(false);
    const [bannerError, setBannerError] = useState(false);
    const [profile, setProfile] = useState<any>({
        fullName: initialName || 'User',
        profileImage: initialImage || '',
        role: initialRole || 'client',
        email: '',
        phoneNumber: '',
        address: '',
        description: '',
        services: '',
        createdAt: '',
    });

    useEffect(() => {
        if (!userId) return;
        setAvatarError(false);
        setBannerError(false);
        fetchProfileData();
        fetchPosts();
    }, [userId]);

    const fetchPosts = async () => {
        if (!userId) return;
        setPostsLoading(true);
        try {
            const res = await postAPI.getVendorPosts(userId, auth.currentUser?.uid);
            setPosts(res.data?.posts || []);
        } catch {
            setPosts([]);
        } finally {
            setPostsLoading(false);
        }
    };

    const fetchProfileData = async () => {
        try {
            setLoading(true);
            // 1. Try vendor lookup first
            try {
                const vRes = await vendorAPI.getById(userId);
                if (vRes.data?.vendor) {
                    const v = vRes.data.vendor;
                    setProfile({
                        fullName: v.businessName || 'Vendor',
                        username: v.username || '',
                        profileImage: v.businessImage || '',
                        bannerImage: v.bannerImage || '',
                        role: 'vendor',
                        email: v.userInfo?.email || v.email || '',
                        phoneNumber: v.userInfo?.phoneNumber || v.phoneNumber || '',
                        address: v.address || '',
                        description: v.description || '',
                        services: Array.isArray(v.services) ? v.services.join(', ') : (v.services || ''),
                        category: v.category || '',
                        isVerified: Boolean(v.isVerified ?? v.is_verified ?? (v.userInfo?.isVerified || v.userInfo?.role === 'admin')),
                        createdAt: v.createdAt || '',
                    });
                    setLoading(false);
                    return;
                }
            } catch (_) {}

            // 2. Client / User lookup
            const uRes = await authAPI.getUser(userId);
            if (uRes.data?.user) {
                const u = uRes.data.user;
                setProfile({
                    fullName: u.fullName || u.full_name || u.displayName || initialName || 'User',
                    username: u.username || '',
                    profileImage: u.profileImage || u.profile_image || u.photoURL || initialImage || '',
                    role: u.role || initialRole || 'client',
                    email: u.email || '',
                    phoneNumber: u.phoneNumber || u.phone_number || '',
                    isVerified: Boolean(u.isVerified ?? u.is_verified ?? u.role === 'admin'),
                    createdAt: u.createdAt || u.created_at || '',
                });
            }
        } catch (error) {
            console.error('Error fetching profile view:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleCall = () => {
        if (!mayContactNow()) { useConsentStore.getState().openPrompt(); return; }
        if (profile.phoneNumber) {
            Linking.openURL(`tel:${profile.phoneNumber}`);
        } else {
            Alert.alert('No Phone Number', 'This user has not provided a phone number.');
        }
    };

    const handleEmail = () => {
        if (profile.email) {
            Linking.openURL(`mailto:${profile.email}`);
        }
    };

    const formatDate = (dateStr?: string) => {
        if (!dateStr) return 'Recent Member';
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return 'Recent Member';
        return d.toLocaleDateString([], { month: 'long', year: 'numeric' });
    };

    const defaultAvatarSource =
        profile.role === 'vendor' ? PLACEHOLDER_AVATARS.vendor : PLACEHOLDER_AVATARS.client;
    const avatarUri = profile.profileImage && !avatarError ? { uri: profile.profileImage } : defaultAvatarSource;

    const isVendor = profile.role === 'vendor';
    const [reportModalVisible, setReportModalVisible] = useState(false);
    const isSelf = auth.currentUser?.uid === userId;
    const ADMIN_UID = 'v8MwaOet0ISfZAWXIDAPAGcg1td2';
    const pIsAdmin = profile.role === 'admin' || userId === ADMIN_UID;
    const pIsVerified = Boolean(profile.isVerified || pIsAdmin);

    const handleMessage = () => openChat(navigation, {
        otherUserId: userId,
        otherUserName: profile.fullName,
        otherUserImage: profile.profileImage || '',
        receiverId: userId,
        receiverName: profile.fullName,
        receiverImage: profile.profileImage || '',
        ...(isVendor ? { vendorId: userId } : {}),
    });

    // Details as tiles inside one section; tapping a tile shows the rest
    const tiles: Array<InfoTile | null> = [
        verifiedTile(pIsVerified, pIsAdmin, isVendor ? 'business' : 'person'),
        isVendor ? locationTile(profile.address, null) : null,
        isVendor ? categoryTile(profile.category) : null,
        profile.phoneNumber ? {
            key: 'phone', icon: 'call-outline', label: 'Phone', value: 'Call', tone: 'neutral',
            sheet: { title: 'Phone', body: profile.phoneNumber, actions: [{ label: 'Call', icon: 'call', primary: true, onPress: handleCall }] },
        } : null,
        profile.email ? {
            key: 'email', icon: 'mail-outline', label: 'Email', value: 'Send email', tone: 'neutral',
            sheet: { title: 'Email', body: profile.email, actions: [{ label: 'Write an email', icon: 'mail', primary: true, onPress: handleEmail }] },
        } : null,
        sinceTile(profile.createdAt),
    ];

    const handleMoreOptions = () => {
        if (isSelf) return;
        Alert.alert(
            profile.fullName || 'User Options',
            'Community safety options for this account:',
            [
                {
                    text: '🛡️ Report Profile',
                    onPress: () => setReportModalVisible(true),
                },
                {
                    text: '🚫 Block User',
                    style: 'destructive',
                    onPress: () => {
                        Alert.alert(
                            'Block Account',
                            `Are you sure you want to block ${profile.fullName}? You will no longer see their posts or receive messages from them.`,
                            [
                                { text: 'Cancel', style: 'cancel' },
                                {
                                    text: 'Block',
                                    style: 'destructive',
                                    onPress: async () => {
                                        try {
                                            await moderationAPI.blockUser(userId, profile.fullName);
                                            Alert.alert('Blocked', `${profile.fullName} has been blocked.`);
                                            navigation.goBack();
                                        } catch (err: any) {
                                            Alert.alert('Error', err.response?.data?.message || 'Failed to block user.');
                                        }
                                    }
                                }
                            ]
                        );
                    }
                },
                { text: 'Cancel', style: 'cancel' }
            ]
        );
    };

    return (
        <View style={styles.container}>
            {/* Header with back button */}
            <View style={styles.header}>
                <TouchableOpacity
                    style={styles.backButton}
                    onPress={() => navigation.goBack()}
                >
                    <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>Profile</Text>
                {!isSelf ? (
                    <TouchableOpacity
                        style={styles.backButton}
                        onPress={handleMoreOptions}
                    >
                        <Ionicons name="ellipsis-vertical" size={20} color={colors.textPrimary} />
                    </TouchableOpacity>
                ) : (
                    <View style={{ width: 40 }} />
                )}
            </View>

            <ScrollView
                contentContainerStyle={styles.page}
                showsVerticalScrollIndicator={false}
            >
                {/* Cover, photo, name and buttons: the same layout as a vendor profile */}
                <ProfileHero
                    banner={profile.bannerImage && !bannerError ? profile.bannerImage : null}
                    avatar={avatarUri}
                    isVerified={pIsVerified}
                    isAdmin={pIsAdmin}
                    name={profile.fullName}
                    username={profile.username}
                    role={pIsAdmin ? { label: 'Pointer admin', icon: 'shield-checkmark' } : isVendor ? { label: 'Vendor', icon: 'storefront' } : { label: 'Client', icon: 'person' }}
                    actions={isSelf ? null : (
                        <>
                            {profile.email ? <HeroIconButton icon="mail-outline" label="Email" onPress={handleEmail} color="#f59e0b" /> : null}
                            {profile.phoneNumber ? <HeroIconButton icon="call-outline" label="Call" onPress={handleCall} color="#22c55e" /> : null}
                            <HeroMainButton icon="chatbubble" label="Message" onPress={handleMessage} />
                        </>
                    )}
                >
                    {profile.category ? <Text style={styles.heroCategory}>{profile.category}</Text> : null}
                </ProfileHero>

                <View style={styles.tabsWrap}>
                    <ProfileTabs
                        tabs={[{ key: 'posts', label: 'Posts' }, { key: 'about', label: 'About' }]}
                        active={tab}
                        onChange={setTab}
                    />
                </View>

                {tab === 'posts' ? (
                    <View style={styles.tabsWrap}>
                        {postsLoading ? (
                            <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: SPACING.lg }} />
                        ) : posts.length ? (
                            <PostGrid posts={posts} onOpen={setViewerIndex} />
                        ) : (
                            <View style={{ alignItems: 'center', paddingVertical: SPACING.xl, gap: 6 }}>
                                <Ionicons name="images-outline" size={40} color={colors.textTertiary} />
                                <Text style={{ color: colors.textSecondary, fontSize: FONT_SIZES.sm }}>No posts yet.</Text>
                            </View>
                        )}
                    </View>
                ) : loading ? (
                    <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: SPACING.xl }} />
                ) : (
                    <View style={styles.tabsWrap}>
                        <AboutCard
                            title={isVendor ? 'About' : 'Profile'}
                            text={isVendor ? profile.description : null}
                            emptyText={isVendor ? "This business hasn't written about itself yet." : undefined}
                            style={{ marginHorizontal: 0, marginTop: 0, marginBottom: SPACING.md }}
                        >
                            <InfoTiles embedded tiles={tiles} />
                        </AboutCard>

                        {/* Services (if vendor) */}
                        {profile.services ? (
                            <View style={styles.card}>
                                <View style={styles.cardHeader}>
                                    <Ionicons name="briefcase-outline" size={20} color={colors.primary} />
                                    <Text style={styles.cardTitle}>Services Offered</Text>
                                </View>
                                <Text style={styles.cardBody}>{profile.services}</Text>
                            </View>
                        ) : null}
                    </View>
                )}
            </ScrollView>

            {/* A post from the grid, full size: swipe for the next */}
            <PostViewer
                visible={viewerIndex !== null}
                posts={posts}
                startIndex={viewerIndex ?? 0}
                onClose={() => setViewerIndex(null)}
                title={profile.fullName || 'Posts'}
                ownerName={profile.fullName}
                ownerAvatar={profile.profileImage || null}
                canLike={!isSelf}
                onComments={(post) => setCommentsPost(post)}
                actions={(post) => (
                    <>
                        {!isSelf ? <ViewerAction icon="flag-outline" label="Report" onPress={() => setReportPost(post)} /> : null}
                        {viewerRole === 'admin' || isSelf ? (
                            <ViewerAction icon="trash-outline" label="Delete" tone="danger" onPress={() => {
                                Alert.alert('Delete post', 'Delete this post for good?', [
                                    { text: 'Cancel', style: 'cancel' },
                                    {
                                        text: 'Delete', style: 'destructive', onPress: async () => {
                                            try {
                                                await postAPI.deletePost(post.id, { userId: auth.currentUser?.uid, role: viewerRole || undefined });
                                                setPosts(prev => prev.filter(p => p.id !== post.id));
                                            } catch (e: any) {
                                                Alert.alert('Could not delete', e?.response?.data?.error || 'Please try again.');
                                            }
                                        },
                                    },
                                ]);
                            }} />
                        ) : null}
                    </>
                )}
            />
            <CommentsSheet
                visible={Boolean(commentsPost)}
                post={commentsPost}
                onClose={() => setCommentsPost(null)}
                onCountChange={(postId, delta) => setPosts(prev => prev.map(p => p.id === postId ? { ...p, commentsCount: Math.max(0, (p.commentsCount || 0) + delta) } : p))}
                navigation={navigation}
            />
            {reportPost ? (
                <ReportModal
                    visible
                    onClose={() => setReportPost(null)}
                    targetType="post"
                    targetId={reportPost.id}
                    targetUserId={userId}
                    targetTitle={reportPost.caption?.slice(0, 60) || 'Post'}
                />
            ) : null}

            <ReportModal
                visible={reportModalVisible}
                onClose={() => setReportModalVisible(false)}
                targetType={profile.role === 'vendor' ? 'vendor' : 'user'}
                targetId={userId || ''}
                targetUserId={userId}
                targetTitle={profile.fullName}
            />
        </View>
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
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: SPACING.md,
            paddingTop: statusBarHeight + SPACING.xs,
            paddingBottom: SPACING.sm,
            backgroundColor: colors.surface,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
        },
        backButton: {
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: colors.background,
            alignItems: 'center',
            justifyContent: 'center',
        },
        headerTitle: {
            fontSize: FONT_SIZES.lg,
            fontWeight: '700',
            color: colors.textPrimary,
        },
        page: {
            width: '100%',
            maxWidth: CONTENT_MAX_WIDTH,
            alignSelf: 'center',
            paddingBottom: SPACING.xl * 2,
        },
        tabsWrap: {
            paddingHorizontal: SPACING.md,
        },
        heroCategory: {
            fontSize: 13,
            color: colors.textSecondary,
        },
        scrollContent: {
            width: '100%',
            maxWidth: CONTENT_MAX_WIDTH,
            alignSelf: 'center',
            padding: SPACING.md,
            paddingBottom: SPACING.xl * 2,
        },
        profileCard: {
            backgroundColor: colors.surface,
            borderRadius: BORDER_RADIUS.lg,
            overflow: 'hidden',
            marginBottom: SPACING.md,
            borderWidth: 1,
            borderColor: colors.border,
            ...SHADOWS.small,
        },
        bannerContainer: {
            height: 140,
            width: '100%',
        },
        banner: {
            width: '100%',
            height: '100%',
        },
        avatarContainer: {
            alignItems: 'center',
            marginTop: -50,
        },
        avatarWrapper: {
            position: 'relative',
        },
        avatar: {
            width: 100,
            height: 100,
            borderRadius: 50,
            borderWidth: 4,
            borderColor: colors.surface,
            backgroundColor: colors.primaryLight,
        },
        onlineIndicator: {
            position: 'absolute',
            bottom: 6,
            right: 6,
            width: 18,
            height: 18,
            borderRadius: 9,
            backgroundColor: '#22c55e',
            borderWidth: 3,
            borderColor: colors.surface,
        },
        nameSection: {
            alignItems: 'center',
            paddingHorizontal: SPACING.lg,
            paddingTop: SPACING.sm,
            paddingBottom: SPACING.md,
        },
        fullName: {
            fontSize: FONT_SIZES.xxl,
            fontWeight: 'bold',
            color: colors.textPrimary,
            marginBottom: 6,
        },
        badgeRow: {
            flexDirection: 'row',
            gap: SPACING.xs,
            alignItems: 'center',
        },
        roleBadge: {
            paddingHorizontal: SPACING.sm,
            paddingVertical: 4,
            borderRadius: BORDER_RADIUS.round,
        },
        clientBadge: {
            backgroundColor: colors.primary + '20',
        },
        vendorBadge: {
            backgroundColor: colors.primary + '20',
        },
        roleBadgeText: {
            fontSize: FONT_SIZES.xs,
            fontWeight: '600',
        },
        clientBadgeText: {
            color: colors.primary,
        },
        vendorBadgeText: {
            color: colors.primary,
        },
        categoryBadge: {
            backgroundColor: colors.background,
            borderWidth: 1,
            borderColor: colors.border,
            paddingHorizontal: SPACING.sm,
            paddingVertical: 4,
            borderRadius: BORDER_RADIUS.round,
        },
        categoryBadgeText: {
            fontSize: FONT_SIZES.xs,
            color: colors.textSecondary,
        },
        actionRow: {
            flexDirection: 'row',
            justifyContent: 'center',
            gap: SPACING.xl,
            paddingVertical: SPACING.md,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            marginHorizontal: SPACING.md,
        },
        actionButton: {
            alignItems: 'center',
            gap: 4,
        },
        actionLabel: {
            fontSize: FONT_SIZES.xs,
            fontWeight: '600',
            color: colors.textSecondary,
        },
        card: {
            backgroundColor: colors.surface,
            borderRadius: BORDER_RADIUS.lg,
            padding: SPACING.lg,
            borderWidth: 1,
            borderColor: colors.border,
            marginBottom: SPACING.md,
            ...SHADOWS.small,
        },
        cardHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: SPACING.xs,
            marginBottom: SPACING.md,
        },
        cardTitle: {
            fontSize: FONT_SIZES.md,
            fontWeight: 'bold',
            color: colors.textPrimary,
        },
        cardBody: {
            fontSize: FONT_SIZES.sm,
            color: colors.textSecondary,
            lineHeight: 22,
        },
        infoRow: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: SPACING.sm,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.border,
        },
        infoIconWrapper: {
            width: 36,
            height: 36,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: SPACING.md,
        },
        infoContent: {
            flex: 1,
        },
        infoLabel: {
            fontSize: FONT_SIZES.xs,
            color: colors.textTertiary,
            marginBottom: 1,
        },
        infoValue: {
            fontSize: FONT_SIZES.sm,
            fontWeight: '500',
            color: colors.textPrimary,
        },
    });
};
