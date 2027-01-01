import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    TextInput,
    TouchableOpacity,
    Alert,
    ActivityIndicator,
    Switch,
    Platform,
    StatusBar,
} from 'react-native';
import { KeyboardScroll } from '../components/Keyboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
// Cached, downscaled images (expo-image) with the same props as React Native Image
import { Image } from '../components/CachedImage';
import { confirmAction } from '../utils/alert';
import { authAPI, postAPI } from '../services/api';
import { useAuthStore } from '../store/authStore';
import { SPACING, FONT_SIZES, BORDER_RADIUS, SHADOWS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { auth } from '../config/firebase';
import { updateProfile } from 'firebase/auth';
import { PLACEHOLDER_AVATARS } from '../assets';
import { useTheme } from '../context/ThemeContext';
import ChangePasswordModal from '../components/ChangePasswordModal';
import { uploadImageViaBackend } from '../utils/backendUpload';
import { VerificationBadgeInline, AvatarVerificationBadge } from '../components/VerificationBadge';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as FileSystem from 'expo-file-system/legacy';
import TabSwipeHandler from '../components/TabSwipeHandler';
import BrandHeader, { HeaderIconButton } from '../components/BrandHeader';
import UsernameEditor from '../components/UsernameEditor';
import AsyncStorage from '@react-native-async-storage/async-storage';
import UpgradeToVendorModal from '../components/UpgradeToVendorModal';
import { AboutCard, InfoTiles, InfoTile } from '../components/ProfileKit';
import { verifiedTile } from '../utils/profileTiles';
import { useMediaComposer } from '../hooks/useMediaComposer';
import { openChat } from '../navigation/openChat';
import { ProfileHero, HeroIconButton, HeroMainButton } from '../components/ProfileHero';
import ProfileTabs from '../components/ProfileTabs';
import { PostGrid, PostViewer, ViewerAction } from '../components/PostGrid';
import CommentsSheet from '../components/CommentsSheet';

export default function ClientProfileScreen() {
    const navigation = useNavigation<any>();
    const { theme, colors, toggleTheme } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors, insets.top), [colors, insets.top]);

    const { user, userRole, realRole } = useAuthStore();
    const isAdmin = Boolean(realRole === 'admin' || userRole === 'admin' || user?.email === 'admin@qiira.com' || user?.uid === 'v8MwaOet0ISfZAWXIDAPAGcg1td2');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [passwordModalVisible, setPasswordModalVisible] = useState(false);
    const [upgradeModalVisible, setUpgradeModalVisible] = useState(false);
    const [hasPendingConversion, setHasPendingConversion] = useState(false);

    // Profile fields
    const [fullName, setFullName] = useState('');
    const [username, setUsername] = useState<string>('');
    const [email, setEmail] = useState('');
    const [phoneNumber, setPhoneNumber] = useState('');
    const [profileImage, setProfileImage] = useState('');
    const [isVerified, setIsVerified] = useState(false);
    const [postNotifications, setPostNotifications] = useState(true);
    // Tabs under the header: your posts (clients) or admin shortcuts (admins), and settings
    const [tab, setTab] = useState<'posts' | 'admin' | 'settings'>(isAdmin ? 'admin' : 'posts');
    const [posts, setPosts] = useState<any[]>([]);
    const [postsLoading, setPostsLoading] = useState(false);
    const [viewerIndex, setViewerIndex] = useState<number | null>(null);
    const [commentsPost, setCommentsPost] = useState<any>(null);

    useEffect(() => {
        const loadNotificationPref = async () => {
            try {
                const saved = await AsyncStorage.getItem('@qiira_post_notifications_enabled');
                if (saved !== null) {
                    setPostNotifications(saved === 'true');
                }
            } catch (e) {}
        };
        loadNotificationPref();
    }, []);

    const handleTogglePostNotifications = async (val: boolean) => {
        setPostNotifications(val);
        try {
            await AsyncStorage.setItem('@qiira_post_notifications_enabled', String(val));
            if (user?.uid) {
                authAPI.updateProfile(user.uid, { postNotificationsEnabled: val } as any).catch(() => {});
            }
        } catch (e) {}
    };

    useFocusEffect(
        useCallback(() => {
            fetchProfile();
            if (!isAdmin) fetchPosts();
        }, [user])
    );

    // Your own posts (posts, questions and reposts you shared in Explore)
    const fetchPosts = async () => {
        if (!user?.uid) return;
        setPostsLoading(true);
        try {
            const res = await postAPI.getVendorPosts(user.uid, user.uid);
            setPosts(res.data?.posts || []);
        } catch {
            // keep what is shown
        } finally {
            setPostsLoading(false);
        }
    };

    const deletePost = (postId: string) => {
        if (!user?.uid) return;
        confirmAction('Delete post', 'Delete this post for good? This cannot be undone.', async () => {
            try {
                await postAPI.deletePost(postId, { userId: user.uid, role: isAdmin ? 'admin' : 'client' });
                setPosts(prev => prev.filter(p => p.id !== postId));
            } catch (e: any) {
                Alert.alert('Could not delete', e?.response?.data?.error || 'Please try again.');
            }
        }, 'Delete');
    };

    const fetchProfile = async () => {
        if (!user) return;
        try {
            const response = await authAPI.getUser(user.uid);
            const userData = response.data?.user;
            if (userData) {
                setFullName(userData.fullName || userData.full_name || userData.displayName || '');
                setUsername(userData.username || '');
                setEmail(userData.email || user.email || '');
                setPhoneNumber(userData.phoneNumber || userData.phone_number || '');
                setProfileImage(userData.profileImage || userData.profile_image || userData.photoURL || '');
                setIsVerified(Boolean(userData.isVerified ?? userData.is_verified ?? false));
                setHasPendingConversion(Boolean(userData.hasPendingVendorConversion));
            }
        } catch (error) {
            console.error('Error fetching profile:', error);
            // Fallback to local auth store values
            setFullName(user.displayName || '');
            setEmail(user.email || '');
            setProfileImage(user.photoURL || '');
        } finally {
            setLoading(false);
        }
    };

    // Profile photo: system photo picker / camera → square crop
    const composer = useMediaComposer();
    const handlePickImage = () => composer.choosePhoto('Profile Photo', 1, uri => setProfileImage(uri));

    const handleSave = async () => {
        if (!user) return;
        setSaving(true);
        try {
            let uploadedImageUrl = profileImage;
            
            // Upload image to backend if it's a local file URI, blob URI, or data URI
            if (profileImage && !profileImage.startsWith('http')) {
                try {
                    console.log('[ClientProfile] Uploading new image...');
                    uploadedImageUrl = await uploadImageViaBackend(profileImage, 'profile', user.uid);
                    console.log('[ClientProfile] Image uploaded successfully:', uploadedImageUrl);
                } catch (e) {
                    console.error('[ClientProfile] Failed to upload image:', e);
                    // Fallback to existing or empty
                    uploadedImageUrl = '';
                }
            }

            const response = await authAPI.updateProfile(user.uid, {
                fullName,
                phoneNumber,
                profileImage: uploadedImageUrl,
            });

            if (auth.currentUser) {
                try {
                    await updateProfile(auth.currentUser, {
                        displayName: fullName,
                        photoURL: uploadedImageUrl || undefined,
                    });
                } catch (_) {}
            }

            if (response?.data?.user) {
                const u = response.data.user;
                setFullName(u.fullName || u.full_name || fullName);
                setPhoneNumber(u.phoneNumber || u.phone_number || phoneNumber);
                setProfileImage(u.profileImage || u.profile_image || profileImage);
                useAuthStore.getState().setUser({
                    ...(user as any),
                    displayName: u.fullName || fullName,
                    photoURL: u.profileImage || uploadedImageUrl,
                } as any);
            }

            Alert.alert('Success', 'Profile updated successfully');
            setIsEditing(false);
        } catch (error) {
            console.error('Error updating profile:', error);
            Alert.alert('Error', 'Failed to update profile');
        } finally {
            setSaving(false);
        }
    };

    const handleLogout = () => {
        confirmAction('Logout', 'Are you sure you want to logout?', () => auth.signOut(), 'Logout');
    };

    if (loading) {
        return (
            <View style={styles.loadingContainer}>
                <ActivityIndicator size="large" color={colors.primary} />
            </View>
        );
    }

    // Account shortcuts as tiles (instead of large separate cards)
    const accountTiles: InfoTile[] = isAdmin ? [verifiedTile(true, true)] : [
        {
            key: 'verified',
            icon: isVerified ? 'shield-checkmark' : 'shield-outline',
            label: 'Identity',
            value: isVerified ? 'Verified' : 'Get verified',
            tone: isVerified ? 'good' : 'neutral',
            onPress: () => navigation.navigate('GetVerified'),
        },
        {
            key: 'business',
            icon: 'storefront-outline',
            label: 'Business',
            value: hasPendingConversion ? 'Vendor review' : 'Become a vendor',
            tone: hasPendingConversion ? 'warn' : 'neutral',
            sheet: {
                title: hasPendingConversion ? 'Vendor upgrade pending' : 'Sell on Pointer',
                body: hasPendingConversion
                    ? 'Your merchant application is being reviewed by the Pointer team. We will notify you.'
                    : 'Turn your account into a business: list products and services, post showcases and get found on Discover.',
                actions: hasPendingConversion ? [] : [{ label: 'Upgrade to a vendor account', icon: 'storefront', primary: true, onPress: () => setUpgradeModalVisible(true) }],
            },
        },
        {
            key: 'communities', icon: 'people-outline', label: 'Communities', value: 'Communities', tone: 'neutral',
            onPress: () => navigation.navigate('Explore', { screen: 'Communities', initial: false }),
        },
        {
            key: 'tickets', icon: 'ticket-outline', label: 'Events', value: 'My tickets', tone: 'neutral',
            onPress: () => navigation.navigate('Explore', { screen: 'MyTickets', initial: false }),
        },
        {
            key: 'myevents', icon: 'calendar-outline', label: 'Organise', value: 'My events', tone: 'neutral',
            onPress: () => navigation.navigate('Explore', { screen: 'MyEvents', initial: false }),
        },
    ];

    // Admin shortcuts (the admin profile's main tab)
    const openAdmin = (screen: string) => navigation.navigate('Dashboard', { screen, initial: false });
    const adminTiles: InfoTile[] = [
        { key: 'dash', icon: 'bar-chart-outline', label: 'Dashboard', value: 'Dashboard', tone: 'neutral', onPress: () => navigation.navigate('Dashboard', { screen: 'AdminDashboardMain' }) },
        { key: 'events', icon: 'calendar-outline', label: 'Events', value: 'Events', tone: 'neutral', onPress: () => openAdmin('AdminEvents') },
        { key: 'promos', icon: 'megaphone-outline', label: 'Promotions', value: 'Promotions & push', tone: 'neutral', onPress: () => openAdmin('AdminPromotions') },
        { key: 'ann', icon: 'sparkles-outline', label: 'Announcements', value: 'Announcements', tone: 'neutral', onPress: () => openAdmin('AdminAnnouncements') },
        { key: 'comm', icon: 'people-circle-outline', label: 'Communities', value: 'Communities', tone: 'neutral', onPress: () => openAdmin('Communities') },
        { key: 'users', icon: 'people-outline', label: 'Users', value: 'Users', tone: 'neutral', onPress: () => navigation.navigate('Users') },
    ];

    return (
        <TabSwipeHandler currentTab="Profile" navigation={navigation}>
            <View style={styles.container}>
            {/* Pointer bar: log out and notifications */}
            <BrandHeader
                navigation={navigation}
                actions={<HeaderIconButton icon="log-out-outline" label="Log out" onPress={handleLogout} />}
            />

            <KeyboardScroll contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
                {/* Cover, photo, name and buttons: the same layout as a vendor profile */}
                <ProfileHero
                    avatar={profileImage ? { uri: profileImage } : PLACEHOLDER_AVATARS.client}
                    onAvatarPress={isEditing ? handlePickImage : undefined}
                    avatarEditing={isEditing}
                    isVerified={isVerified}
                    isAdmin={isAdmin}
                    name={fullName || (isAdmin ? 'Pointer admin' : 'My profile')}
                    username={username}
                    role={isAdmin ? { label: 'Pointer admin', icon: 'shield-checkmark' } : { label: 'Client', icon: 'person' }}
                    actions={isEditing ? (
                        <HeroMainButton label="Cancel" onPress={() => setIsEditing(false)} />
                    ) : (
                        <>
                            <HeroIconButton icon="settings-outline" label="Settings" onPress={() => setTab('settings')} />
                            <HeroMainButton label="Edit" onPress={() => setIsEditing(true)} />
                        </>
                    )}
                >
                    {!isEditing ? <InfoTiles inline tiles={accountTiles} /> : null}
                </ProfileHero>

                <View style={styles.content}>
                {isEditing ? (
                <>
                {/* Profile Card */}
                <View style={styles.card}>
                    {/* Name */}
                    <View style={styles.fieldContainer}>
                        <Text style={styles.label}>Full Name</Text>
                        {isEditing ? (
                            <TextInput
                                style={styles.input}
                                value={fullName}
                                onChangeText={setFullName}
                                placeholder="Enter your name"
                                placeholderTextColor={colors.textTertiary}
                            />
                        ) : (
                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                <Text style={styles.value}>{fullName || 'Not set'}</Text>
                                <VerificationBadgeInline isVerified={Boolean(isVerified || isAdmin)} isAdmin={isAdmin} size={18} />
                            </View>
                        )}
                    </View>

                    {/* @username (saved on its own, once every 30 days) */}
                    <View style={styles.fieldContainer}>
                        <UsernameEditor username={username} onChanged={setUsername} />
                    </View>

                    {/* Email (read-only) */}
                    <View style={styles.fieldContainer}>
                        <Text style={styles.label}>Email</Text>
                        <Text style={styles.value}>{email}</Text>
                    </View>

                    {/* Phone */}
                    <View style={styles.fieldContainer}>
                        <Text style={styles.label}>Phone Number</Text>
                        {isEditing ? (
                            <TextInput
                                style={styles.input}
                                value={phoneNumber}
                                onChangeText={setPhoneNumber}
                                placeholder="Enter phone number"
                                placeholderTextColor={colors.textTertiary}
                                keyboardType="phone-pad"
                            />
                        ) : (
                            <Text style={styles.value}>{phoneNumber || 'Not set'}</Text>
                        )}
                    </View>

                    {/* Save Button (when editing) */}
                    {isEditing && (
                        <TouchableOpacity
                            style={styles.saveButton}
                            onPress={handleSave}
                            disabled={saving}
                        >
                            {saving ? (
                                <ActivityIndicator color={colors.textInverse} />
                            ) : (
                                <Text style={styles.saveButtonText}>Save Changes</Text>
                            )}
                        </TouchableOpacity>
                    )}
                </View>

                </>
                ) : (
                <>
                <ProfileTabs
                    tabs={isAdmin
                        ? [{ key: 'admin', label: 'Admin' }, { key: 'settings', label: 'Settings' }]
                        : [{ key: 'posts', label: 'Posts' }, { key: 'settings', label: 'Settings' }]}
                    active={tab}
                    onChange={setTab}
                />

                {tab === 'posts' && !isAdmin ? (
                    postsLoading && !posts.length ? (
                        <ActivityIndicator color={colors.primary} style={{ marginVertical: SPACING.lg }} />
                    ) : posts.length ? (
                        <PostGrid posts={posts} onOpen={setViewerIndex} />
                    ) : (
                        <View style={styles.emptyPosts}>
                            <Ionicons name="images-outline" size={40} color={colors.textTertiary} />
                            <Text style={styles.emptyPostsTitle}>No posts yet</Text>
                            <Text style={styles.emptyPostsText}>Questions, posts and reposts you share in Explore show here.</Text>
                            <TouchableOpacity style={styles.emptyPostsButton} onPress={() => navigation.navigate('Explore')} accessibilityRole="button">
                                <Text style={styles.emptyPostsButtonText}>Go to Explore</Text>
                            </TouchableOpacity>
                        </View>
                    )
                ) : null}

                {tab === 'admin' && isAdmin ? (
                    <AboutCard title="Admin tools" style={{ marginHorizontal: 0, marginTop: 0 }}>
                        <InfoTiles embedded tiles={adminTiles} />
                    </AboutCard>
                ) : null}

                {tab === 'settings' ? (
                <>
                {!isAdmin ? (
                    <AboutCard title="Your account" style={{ marginHorizontal: 0, marginTop: 0 }}>
                        <InfoTiles embedded tiles={accountTiles} />
                    </AboutCard>
                ) : null}

                {/* Account & Security Card */}
                <Text style={styles.sectionHeader}>Account & Security</Text>
                <View style={styles.card}>
                    <TouchableOpacity
                        style={styles.securityRow}
                        onPress={() => setPasswordModalVisible(true)}
                    >
                        <View style={styles.settingInfo}>
                            <Text style={styles.settingTitle}>🔒 Change Password</Text>
                            <Text style={styles.settingDescription}>
                                Update your account login password
                            </Text>
                        </View>
                        <Text style={styles.chevron}>›</Text>
                    </TouchableOpacity>
                </View>

                {/* Settings / Preferences Card */}
                <Text style={styles.sectionHeader}>Settings & Preferences</Text>
                <View style={styles.card}>
                    <View style={styles.settingRow}>
                        <View style={styles.settingInfo}>
                            <Text style={styles.settingTitle}>🌙 Dark Mode</Text>
                            <Text style={styles.settingDescription}>
                                Switch between light and dark themes
                            </Text>
                        </View>
                        <Switch
                            value={theme === 'dark'}
                            onValueChange={toggleTheme}
                            trackColor={{ false: colors.border, true: colors.primaryLight }}
                            thumbColor={theme === 'dark' ? colors.primary : colors.surface}
                        />
                    </View>

                    <View style={styles.settingRow}>
                        <View style={styles.settingInfo}>
                            <Text style={styles.settingTitle}>🔔 Post & Product Notifications</Text>
                            <Text style={styles.settingDescription}>
                                Receive notifications for new posts, deals & updates
                            </Text>
                        </View>
                        <Switch
                            value={postNotifications}
                            onValueChange={handleTogglePostNotifications}
                            trackColor={{ false: colors.border, true: colors.primaryLight }}
                            thumbColor={postNotifications ? colors.primary : colors.surface}
                        />
                    </View>

                    {/* Customer Support (not for admins: they are the support team) */}
                    {!isAdmin ? (
                    <TouchableOpacity
                        style={styles.settingRow}
                        onPress={() =>
                            openChat(navigation, {
                                otherUserId: 'qiira_official_support',
                                otherUserName: 'Pointer Customer Support',
                                otherUserImage: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=500',
                                receiverId: 'qiira_official_support',
                                receiverName: 'Pointer Customer Support',
                                receiverImage: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=500',
                                isSupport: true,
                            })
                        }
                    >
                        <View style={styles.settingInfo}>
                            <Text style={styles.settingTitle}>🎧 Help & Customer Support</Text>
                            <Text style={styles.settingDescription}>
                                Chat with Pointer Care 24/7 or report an issue
                            </Text>
                        </View>
                        <Text style={styles.chevron}>›</Text>
                    </TouchableOpacity>
                    ) : null}
                </View>

                {/* Logout Button */}
                <TouchableOpacity
                    style={styles.logoutButton}
                    onPress={handleLogout}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel="Log out"
                >
                    <Ionicons name="log-out-outline" size={20} color={theme === 'dark' ? '#FF8A80' : '#C62828'} />
                    <Text style={[styles.logoutButtonText, { color: theme === 'dark' ? '#FF8A80' : '#C62828' }]}>Log Out</Text>
                </TouchableOpacity>
                </>
                ) : null}
                </>
                )}
                </View>
            </KeyboardScroll>

            {/* A post from the grid, full size: swipe for the next */}
            <PostViewer
                visible={viewerIndex !== null}
                posts={posts}
                startIndex={viewerIndex ?? 0}
                onClose={() => setViewerIndex(null)}
                title="Your posts"
                ownerName={fullName}
                ownerAvatar={profileImage || null}
                canLike={false}
                onComments={(post) => setCommentsPost(post)}
                actions={(post) => <ViewerAction icon="trash-outline" label="Delete" tone="danger" onPress={() => deletePost(post.id)} />}
            />
            <CommentsSheet
                visible={Boolean(commentsPost)}
                post={commentsPost}
                onClose={() => setCommentsPost(null)}
                onCountChange={(postId, delta) => setPosts(prev => prev.map(p => p.id === postId ? { ...p, commentsCount: Math.max(0, (p.commentsCount || 0) + delta) } : p))}
                navigation={navigation}
            />

            {/* Change Password Modal */}
            <ChangePasswordModal
                visible={passwordModalVisible}
                onClose={() => setPasswordModalVisible(false)}
            />

            {/* Upgrade To Vendor Modal */}
            <UpgradeToVendorModal
                visible={upgradeModalVisible}
                onClose={() => setUpgradeModalVisible(false)}
                clientId={user?.uid || ''}
                clientEmail={email}
                clientName={fullName}
                onSuccess={() => {
                    setHasPendingConversion(true);
                }}
            />
            {composer.editor}
        </View>
        </TabSwipeHandler>
    );
}

const getStyles = (colors: any, topInset: number = 0) => {
    // Real safe-area inset (notch, punch-hole camera, landscape); fall back to the status bar height
    const statusBarHeight = topInset || (Platform.OS === 'android' ? (StatusBar.currentHeight || 24) : 0);
    return StyleSheet.create({
        page: {
            width: '100%',
            maxWidth: CONTENT_MAX_WIDTH,
            alignSelf: 'center',
            paddingBottom: 130,
        },
        emptyPosts: { alignItems: 'center', paddingVertical: SPACING.xl, gap: 6 },
        emptyPostsTitle: { fontSize: FONT_SIZES.md, fontWeight: '800', color: colors.textPrimary },
        emptyPostsText: { fontSize: FONT_SIZES.sm, color: colors.textSecondary, textAlign: 'center', paddingHorizontal: SPACING.lg },
        emptyPostsButton: { marginTop: SPACING.sm, paddingHorizontal: SPACING.lg, height: 40, borderRadius: 20, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
        emptyPostsButtonText: { color: colors.textInverse, fontWeight: '800' },
        profileBar: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingHorizontal: 16,
            paddingBottom: 10,
        },
        profileBarName: {
            fontSize: 18,
            fontWeight: '800',
            color: colors.textPrimary,
            flexShrink: 1,
        },
        profileBarSub: {
            fontSize: 12,
            color: colors.textSecondary,
            marginTop: 1,
        },
        profileBarButton: {
            paddingHorizontal: 14,
            minHeight: 36,
            justifyContent: 'center',
            borderRadius: 18,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surfaceLight,
        },
        profileBarButtonText: {
            fontSize: 13,
            fontWeight: '700',
            color: colors.textPrimary,
        },
        container: {
            flex: 1,
            backgroundColor: colors.background,
        },
        loadingContainer: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
        },
        header: {
            backgroundColor: colors.primary,
            paddingTop: statusBarHeight + SPACING.xs,
            paddingBottom: SPACING.md,
            paddingHorizontal: SPACING.lg,
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
        },
    headerProfile: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        marginRight: SPACING.md,
    },
    headerAvatar: {
        width: 44,
        height: 44,
        borderRadius: 22,
        marginRight: SPACING.sm,
        borderWidth: 2,
        borderColor: 'rgba(255, 255, 255, 0.6)',
        backgroundColor: colors.primaryLight,
    },
    headerTextContainer: {
        flex: 1,
        justifyContent: 'center',
    },
    headerTitle: {
        fontSize: FONT_SIZES.lg,
        fontWeight: 'bold',
        color: colors.textInverse,
    },
    headerSubtitle: {
        fontSize: FONT_SIZES.xs,
        color: colors.textInverse,
        opacity: 0.85,
    },
    headerAction: {
        fontSize: FONT_SIZES.md,
        color: colors.textInverse,
        fontWeight: '600',
        backgroundColor: 'rgba(255, 255, 255, 0.2)',
        paddingHorizontal: SPACING.md,
        paddingVertical: 6,
        borderRadius: BORDER_RADIUS.sm,
    },
    content: {
        paddingHorizontal: SPACING.md,
    },
    avatarContainer: {
        alignSelf: 'center',
        marginBottom: SPACING.xl,
    },
    avatar: {
        width: 100,
        height: 100,
        borderRadius: 50,
    },
    editBadge: {
        position: 'absolute',
        bottom: 0,
        right: 0,
        backgroundColor: colors.surface,
        borderRadius: 15,
        padding: 5,
        ...SHADOWS.small,
    },
    editBadgeText: {
        fontSize: 16,
    },
    fieldContainer: {
        marginBottom: SPACING.lg,
    },
    label: {
        fontSize: FONT_SIZES.sm,
        color: colors.textSecondary,
        marginBottom: SPACING.xs,
    },
    value: {
        fontSize: FONT_SIZES.md,
        color: colors.textPrimary,
        paddingVertical: SPACING.sm,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
    },
    input: {
        fontSize: FONT_SIZES.md,
        color: colors.textPrimary,
        paddingVertical: SPACING.sm,
        borderBottomWidth: 2,
        borderBottomColor: colors.primary,
    },
    saveButton: {
        backgroundColor: colors.primary,
        padding: SPACING.md,
        borderRadius: BORDER_RADIUS.md,
        alignItems: 'center',
        marginTop: SPACING.lg,
    },
    saveButtonText: {
        color: colors.textInverse,
        fontWeight: 'bold',
        fontSize: FONT_SIZES.md,
    },
    card: {
        backgroundColor: colors.surface,
        borderRadius: BORDER_RADIUS.lg,
        padding: SPACING.lg,
        borderWidth: 1,
        borderColor: colors.border,
        marginBottom: SPACING.lg,
        ...SHADOWS.small,
    },
    sectionHeader: {
        fontSize: FONT_SIZES.md,
        fontWeight: 'bold',
        color: colors.textSecondary,
        marginBottom: SPACING.sm,
        marginTop: SPACING.xs,
        textTransform: 'uppercase',
        letterSpacing: 0.5,
    },
    settingRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    settingInfo: {
        flex: 1,
        marginRight: SPACING.md,
    },
    settingTitle: {
        fontSize: FONT_SIZES.md,
        fontWeight: '600',
        color: colors.textPrimary,
        marginBottom: 2,
    },
    settingDescription: {
        fontSize: FONT_SIZES.sm,
        color: colors.textSecondary,
    },
    securityRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: SPACING.xs,
    },
    chevron: {
        fontSize: FONT_SIZES.xl,
        color: colors.textTertiary,
        fontWeight: 'bold',
    },
    // Readable in light and dark mode: tinted red background, red outline, strong red text
    logoutButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        minHeight: 50,
        paddingVertical: 14,
        backgroundColor: 'rgba(239, 68, 68, 0.10)',
        borderRadius: BORDER_RADIUS.md,
        borderWidth: 1.5,
        borderColor: 'rgba(239, 68, 68, 0.45)',
        marginTop: SPACING.md,
        marginBottom: SPACING.xl,
    },
    logoutButtonText: {
        fontWeight: 'bold',
        fontSize: FONT_SIZES.md,
    },
});
};
