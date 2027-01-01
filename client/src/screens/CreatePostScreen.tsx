import React, { useState, useMemo } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    ActivityIndicator,
    Alert,
    Platform,
    StatusBar,
    FlatList,
    Switch,
} from 'react-native';
import { KeyboardAvoidingView, KeyboardScroll } from '../components/Keyboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
// Cached, downscaled images (expo-image) with the same props as React Native Image
import { Image } from '../components/CachedImage';
import { MentionSuggestions } from '../components/Mentions';
import * as DocumentPicker from 'expo-document-picker';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../context/ThemeContext';
import { SPACING, FONT_SIZES, BORDER_RADIUS, SHADOWS, CONTENT_MAX_WIDTH } from '../constants/theme';
import { postAPI } from '../services/api';
import { auth } from '../config/firebase';
import { useAuthStore } from '../store/authStore';
import { POPULAR_CATEGORIES } from '../constants/categories';
import CategoryPickerModal from '../components/CategoryPickerModal';
import { uploadVideo, imageFileAsDataUri, MAX_VIDEO_SECONDS } from '../utils/videoUpload';
import { useMediaComposer } from '../hooks/useMediaComposer';
import { PickedMedia, newMediaId } from '../utils/pickMedia';
import { useUploadStore } from '../store/uploadStore';
import { useCreativeTools, buildMediaEdits, photoForUpload } from '../hooks/useCreativeTools';
import { filterStyle, hasFilter } from '../utils/filters';
import FilterTint from '../components/FilterTint';
import { bakeImageFilter, FILTERS_AVAILABLE } from '../utils/bakeFilter';
import TextOverlays from '../components/TextOverlays';
import { PromoteRequestToggle, sendPromotionRequest, NO_PROMOTION, PromoteChoice } from '../components/PromoteRequest';

const CATEGORIES = POPULAR_CATEGORIES.filter(c => c !== 'All');

// Photos and videos as they come out of the editor (photos already cropped and compressed)
type MediaItem = PickedMedia;
const MAX_ITEMS = 10;

export default function CreatePostScreen({ navigation }: any) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => getStyles(colors, insets.top), [colors, insets.top]);

    const { user, userRole, realRole } = useAuthStore();
    const isAdmin = Boolean(realRole === 'admin' || userRole === 'admin' || user?.email === 'admin@qiira.com' || user?.uid === 'v8MwaOet0ISfZAWXIDAPAGcg1td2');
    const isVendor = userRole === 'vendor' || realRole === 'vendor';

    const [postType, setPostType] = useState<'photos' | 'reels' | 'mixed'>('photos');
    const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
    const [caption, setCaption] = useState<string>('');
    const [price, setPrice] = useState<string>('');
    const [category, setCategory] = useState<string>('Food & Agriculture');
    const [showCategoryModal, setShowCategoryModal] = useState<boolean>(false);
    const [tags, setTags] = useState<string>('');
    const [loading] = useState<boolean>(false);
    const [allowDownload, setAllowDownload] = useState(true);
    const [allowRepost, setAllowRepost] = useState(true);
    // Ask Pointer to promote it (shows only when requests are switched on)
    const [promote, setPromote] = useState<PromoteChoice>(NO_PROMOTION);
    const onlyVideos = mediaItems.length > 0 ? mediaItems.every(m => m.type === 'video') : postType === 'reels';
    // "Aa" text and voice-over on each photo / video
    const creative = useCreativeTools(setMediaItems);
    const startUpload = useUploadStore(st => st.start);
    // Pick (Android's own photo picker / camera) → crop, order, trim → back here for the caption
    const media = useMediaComposer();
    const kinds = postType === 'reels' ? 'videos' as const : postType === 'mixed' ? 'both' as const : 'images' as const;

    const handlePick = async (camera = false) => {
        const room = MAX_ITEMS - mediaItems.length;
        if (room <= 0) {
            Alert.alert('Limit reached', `A post can have up to ${MAX_ITEMS} photos and videos.`);
            return;
        }
        const res = await media.pick({ kinds, max: room, wantDataUri: true, camera, doneLabel: 'Next' });
        if (res?.length) setMediaItems(prev => [...prev, ...res].slice(0, MAX_ITEMS));
    };

    // Re-open the editor on everything chosen so far (re-crop, reorder, trim)
    const handleEditAll = async () => {
        if (!mediaItems.length) return;
        const res = await media.edit(mediaItems, { kinds, max: MAX_ITEMS, wantDataUri: true, doneLabel: 'Done' });
        if (res) setMediaItems(res);
    };

    // Files app (e.g. a photo sent over WhatsApp and saved to Downloads)
    const handlePickDocument = async () => {
        try {
            const result = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'video/*'], copyToCacheDirectory: true });
            if (!result.canceled && result.assets && result.assets.length > 0) {
                const asset = result.assets[0];
                const isVideo = Boolean(asset.mimeType?.startsWith('video/')) || /\.(mp4|mov)$/i.test(asset.name);
                const picked: PickedMedia = { id: newMediaId(), uri: asset.uri, type: isVideo ? 'video' : 'image', width: 0, height: 0, mime: asset.mimeType, size: asset.size };
                const res = await media.edit([picked], { kinds, max: 1, wantDataUri: true, doneLabel: 'Add' });
                if (res?.length) setMediaItems(prev => [...prev, ...res].slice(0, MAX_ITEMS));
            }
        } catch (e) {
            console.error('Document pick error:', e);
        }
    };

    const handleRemoveMedia = (id: string) => {
        setMediaItems(prev => prev.filter(item => item.id !== id));
    };

    // Calculate clean parsed price number
    const getCleanNumericPrice = (rawPrice: string): number | undefined => {
        if (!rawPrice || !rawPrice.trim()) return undefined;
        const cleaned = rawPrice.replace(/[^0-9.]/g, '');
        const num = parseFloat(cleaned);
        return (!isNaN(num) && num > 0) ? num : undefined;
    };

    const parsedPriceNumber = getCleanNumericPrice(price);

    const handleCreatePost = async () => {
        if (mediaItems.length === 0) {
            Alert.alert('Missing Media', 'Please select at least one photo or video for your post.');
            return;
        }

        const vendorId = auth.currentUser?.uid;
        if (!vendorId) {
            Alert.alert('Authentication Error', 'You must be logged in as a vendor to create a post.');
            return;
        }

        const formattedTags = tags
            .split(',')
            .map((t) => t.trim().replace(/^#/, ''))
            .filter(Boolean);

        // Determine the post type based on content
        const hasVideo = mediaItems.some(m => m.type === 'video');
        const hasImage = mediaItems.some(m => m.type === 'image');
        const resolvedType = (hasVideo && !hasImage) ? 'reel' : 'post';

        // Clips must fit the length limit (the editor shows how to trim)
        const longVideo = mediaItems.find(m => m.type === 'video' && m.duration && (((m.edits?.end ?? m.duration) - (m.edits?.start ?? 0)) > MAX_VIDEO_SECONDS + 0.5));
        if (longVideo) {
            Alert.alert('Video too long', `Showcase videos can be up to ${MAX_VIDEO_SECONDS} seconds. Trim it in the editor.`, [
                { text: 'Trim now', onPress: handleEditAll },
            ]);
            return;
        }

        const items = [...mediaItems];
        const promoteChoice = isVendor && !isAdmin ? promote : NO_PROMOTION;
        const postCaption = caption.trim() || 'New product arrival';
        const postPrice = parsedPriceNumber;
        const postCategory = category;
        const firstVideo = items.find(m => m.type === 'video');
        const thumb = firstVideo?.edits?.coverUri || items[0]?.uri;

        startUpload(resolvedType === 'reel' ? 'Posting your showcase' : 'Posting', async (report) => {
            // Upload each video straight to storage (with progress); photos go inline
            const videos = items.filter(m => m.type === 'video');
            const allUrls: string[] = [];
            let videoNo = 0;
            for (const m of items) {
                if (m.type !== 'video') { allUrls.push(await photoForUpload(m)); continue; }
                videoNo += 1;
                const label = videos.length > 1 ? `Uploading video ${videoNo} of ${videos.length}` : 'Uploading video';
                const ref = await uploadVideo(m.uri, {
                    mime: m.mime,
                    size: m.size,
                    onProgress: (p) => report(((videoNo - 1) + p) / Math.max(1, videos.length) * 0.9, label),
                });
                allUrls.push(ref);
            }
            report(0.95, 'Publishing');

            // Edits and cover of the first video
            const edits = firstVideo?.edits;
            const mediaEdits = await buildMediaEdits(items);
            // The cover shows the video's filter too
            const coverFiltered = edits?.coverUri && hasFilter(firstVideo?.creative?.filter)
                ? await bakeImageFilter(edits.coverUri, firstVideo!.creative!.filter)
                : null;
            const thumbnailData = coverFiltered || (edits?.coverUri ? await imageFileAsDataUri(edits.coverUri).catch(() => undefined) : undefined);

            const created = await postAPI.createPost({
                vendorId,
                type: resolvedType,
                caption: postCaption,
                mediaUrl: allUrls[0],
                mediaUrls: allUrls,
                price: postPrice,
                currency: 'NGN',
                category: postCategory,
                tags: formattedTags,
                allowDownload,
                allowRepost,
                ...(mediaEdits ? { mediaEdits } : {}),
                ...(firstVideo ? {
                    videoOptions: { muted: Boolean(edits?.muted), start: edits?.start || 0, end: edits?.end ?? null },
                    ...(thumbnailData ? { thumbnailData } : {}),
                } : { thumbnailUrl: allUrls[0] }),
            });
            await sendPromotionRequest(resolvedType === 'reel' ? 'showcase' : 'post', created?.data?.post?.id, promoteChoice);
        }, thumb, 'Posted');

        navigation.goBack();
    };

    const renderMediaItem = ({ item, index }: { item: MediaItem; index: number }) => (
        <View style={styles.mediaItemContainer}>
            {item.type === 'video' ? (
                item.edits?.coverUri
                    ? <View style={[styles.mediaItemImage, { overflow: 'hidden', filter: filterStyle(item.creative?.filter) } as any]}><Image source={{ uri: item.edits.coverUri }} style={StyleSheet.absoluteFill} resizeMode="cover" /><FilterTint filter={item.creative?.filter} /></View>
                    : <View style={[styles.mediaItemImage, { backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }]}><ActivityIndicator color="#fff" /></View>
            ) : (
                <TouchableOpacity onPress={handleEditAll} accessibilityRole="button" accessibilityLabel="Crop or reorder">
                    <View style={[styles.mediaItemImage, { overflow: 'hidden', filter: filterStyle(item.creative?.filter) } as any]}>
                        <Image source={{ uri: item.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                    </View>
                    <FilterTint filter={item.creative?.filter} />
                </TouchableOpacity>
            )}
            {/* Index badge */}
            <View style={styles.mediaItemIndex}>
                <Text style={styles.mediaItemIndexText}>{index + 1}</Text>
            </View>
            {/* Type badge */}
            {item.type === 'video' && (
                <TouchableOpacity
                    style={[styles.mediaItemTypeBadge, { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, width: undefined }]}
                    onPress={handleEditAll}
                    accessibilityRole="button"
                    accessibilityLabel="Edit video"
                >
                    <Ionicons name="cut-outline" size={12} color="#fff" />
                    <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>Edit</Text>
                </TouchableOpacity>
            )}
            <TextOverlays overlays={item.creative?.overlays} aspect={item.width && item.height ? item.width / item.height : null} />
            {/* Text and voice-over */}
            <View style={styles.creativeCol}>
                <TouchableOpacity
                    style={[styles.creativeBtn, item.creative?.overlays?.length ? styles.creativeBtnOn : null]}
                    onPress={() => creative.openText(item)}
                    accessibilityRole="button"
                    accessibilityLabel="Add text"
                >
                    <Text style={[styles.creativeText, item.creative?.overlays?.length ? { color: '#000' } : null]}>Aa</Text>
                </TouchableOpacity>
                {FILTERS_AVAILABLE ? (
                    <TouchableOpacity
                        style={[styles.creativeBtn, hasFilter(item.creative?.filter) ? styles.creativeBtnOn : null]}
                        onPress={() => creative.openFilter(item)}
                        accessibilityRole="button"
                        accessibilityLabel="Filters"
                    >
                        <Ionicons name="color-filter-outline" size={15} color={hasFilter(item.creative?.filter) ? '#000' : '#fff'} />
                    </TouchableOpacity>
                ) : null}
                {Platform.OS !== 'web' ? (
                    <TouchableOpacity
                        style={[styles.creativeBtn, item.creative?.voice ? styles.creativeBtnOn : null]}
                        onPress={() => creative.openVoice(item)}
                        accessibilityRole="button"
                        accessibilityLabel="Voice-over"
                    >
                        <Ionicons name="mic" size={14} color={item.creative?.voice ? '#000' : '#fff'} />
                    </TouchableOpacity>
                ) : null}
            </View>
            {/* Remove button */}
            <TouchableOpacity style={styles.mediaItemRemove} onPress={() => handleRemoveMedia(item.id)}>
                <Ionicons name="close-circle" size={22} color="#FF4444" />
            </TouchableOpacity>
        </View>
    );

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            {media.editor}
            {creative.modals}
            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
                    <Ionicons name="arrow-back" size={24} color={colors.textPrimary} />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>Create Post</Text>
                <TouchableOpacity
                    style={[styles.publishButton, (mediaItems.length === 0 || loading) && styles.publishButtonDisabled]}
                    onPress={handleCreatePost}
                    disabled={mediaItems.length === 0 || loading}
                >
                    {loading ? (
                        <ActivityIndicator size="small" color={colors.textInverse} />
                    ) : (
                        <Text style={styles.publishButtonText}>Publish</Text>
                    )}
                </TouchableOpacity>
            </View>

            <KeyboardScroll contentContainerStyle={styles.scrollContent}>
                {/* Post Type Selector */}
                <View style={styles.typeSelector}>
                    <TouchableOpacity
                        style={[styles.typeButton, postType === 'photos' && styles.typeButtonActive]}
                        onPress={() => setPostType('photos')}
                    >
                        <Ionicons
                            name="images-outline"
                            size={16}
                            color={postType === 'photos' ? colors.textInverse : colors.textSecondary}
                        />
                        <Text style={[styles.typeButtonText, postType === 'photos' && styles.typeButtonTextActive]}>
                            Photos
                        </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                        style={[styles.typeButton, postType === 'reels' && styles.typeButtonActive]}
                        onPress={() => setPostType('reels')}
                    >
                        <Ionicons
                            name="videocam-outline"
                            size={16}
                            color={postType === 'reels' ? colors.textInverse : colors.textSecondary}
                        />
                        <Text style={[styles.typeButtonText, postType === 'reels' && styles.typeButtonTextActive]}>
                            Showcase
                        </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                        style={[styles.typeButton, postType === 'mixed' && styles.typeButtonActive]}
                        onPress={() => setPostType('mixed')}
                    >
                        <Ionicons
                            name="albums-outline"
                            size={16}
                            color={postType === 'mixed' ? colors.textInverse : colors.textSecondary}
                        />
                        <Text style={[styles.typeButtonText, postType === 'mixed' && styles.typeButtonTextActive]}>
                            Mixed
                        </Text>
                    </TouchableOpacity>
                </View>

                {/* Media Gallery Section */}
                <View style={styles.mediaSection}>
                    <View style={styles.mediaSectionHeader}>
                        <Text style={styles.mediaSectionTitle}>
                            Media ({mediaItems.length}/10)
                        </Text>
                        {mediaItems.length > 0 && (
                            <TouchableOpacity onPress={() => setMediaItems([])}>
                                <Text style={styles.clearAllText}>Clear All</Text>
                            </TouchableOpacity>
                        )}
                    </View>

                    {/* Media Preview Carousel */}
                    {mediaItems.length > 0 && (
                        <FlatList
                            data={mediaItems}
                            horizontal
                            renderItem={renderMediaItem}
                            keyExtractor={item => item.id}
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={styles.mediaCarousel}
                        />
                    )}

                    {mediaItems.length > 0 ? (
                        <TouchableOpacity style={styles.quickMediaButton} onPress={handleEditAll} accessibilityRole="button">
                            <Ionicons name="crop-outline" size={16} color={colors.primary} />
                            <Text style={styles.quickMediaButtonText}>Crop, reorder or trim</Text>
                        </TouchableOpacity>
                    ) : null}

                    {/* Add Media Buttons: Gallery & Camera */}
                    <View style={styles.addMediaRow}>
                        <TouchableOpacity style={[styles.addMediaButton, { flex: 1 }]} onPress={() => handlePick(false)}>
                            <View style={styles.addMediaIconContainer}>
                                <Ionicons name="images-outline" size={26} color={colors.primary} />
                            </View>
                            <Text style={styles.addMediaButtonTitle}>
                                {postType === 'reels' ? 'Gallery Video' : 'Gallery'}
                            </Text>
                            <Text style={styles.addMediaButtonSubtitle}>
                                Choose up to {MAX_ITEMS - mediaItems.length}
                            </Text>
                        </TouchableOpacity>

                        <TouchableOpacity style={[styles.addMediaButton, { flex: 1 }]} onPress={() => handlePick(true)}>
                            <View style={[styles.addMediaIconContainer, { backgroundColor: '#3B82F6' + '20' }]}>
                                <Ionicons name="camera-outline" size={26} color="#3B82F6" />
                            </View>
                            <Text style={styles.addMediaButtonTitle}>
                                {postType === 'reels' ? 'Record Video' : 'Camera'}
                            </Text>
                            <Text style={styles.addMediaButtonSubtitle}>
                                Take with camera
                            </Text>
                        </TouchableOpacity>
                    </View>

                    <TouchableOpacity style={[styles.quickMediaButton, { marginTop: SPACING.xs }]} onPress={handlePickDocument}>
                        <Ionicons name="document-attach-outline" size={16} color={colors.primary} />
                        <Text style={styles.quickMediaButtonText}>Browse files</Text>
                    </TouchableOpacity>
                </View>

                {/* Caption Input */}
                <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>Caption / Description *</Text>
                    <TextInput
                        style={styles.textArea}
                        placeholder="Describe your product, service, special offer or new arrival..."
                        placeholderTextColor={colors.textTertiary}
                        value={caption}
                        onChangeText={setCaption}
                        multiline
                        numberOfLines={4}
                    />
                    {/* Typing "@" suggests people to mention; they get a notification */}
                    <MentionSuggestions text={caption} onChangeText={setCaption} />
                </View>

                {/* Price Input & Realtime Formatting */}
                <View style={styles.inputGroup}>
                    <View style={styles.labelWithPreview}>
                        <Text style={styles.inputLabel}>Product Price (₦ NGN - Optional)</Text>
                        {parsedPriceNumber ? (
                            <Text style={styles.pricePreviewBadge}>
                                Preview: ₦{parsedPriceNumber.toLocaleString()}
                            </Text>
                        ) : null}
                    </View>
                    <View style={styles.priceInputWrapper}>
                        <Text style={styles.currencyPrefix}>₦</Text>
                        <TextInput
                            style={styles.priceInput}
                            placeholder="e.g. 15,000"
                            placeholderTextColor={colors.textTertiary}
                            value={price}
                            onChangeText={setPrice}
                            keyboardType="numeric"
                        />
                    </View>
                </View>

                {/* Category Picker */}
                <View style={styles.inputGroup}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={styles.inputLabel}>Category</Text>
                        <TouchableOpacity onPress={() => setShowCategoryModal(true)}>
                            <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '700' }}>
                                🔍 Browse All Categories
                            </Text>
                        </TouchableOpacity>
                    </View>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categoryScroll}>
                        {(!CATEGORIES.includes(category) ? [category, ...CATEGORIES] : CATEGORIES).map((cat) => (
                            <TouchableOpacity
                                key={cat}
                                style={[styles.categoryChip, category === cat && styles.categoryChipActive]}
                                onPress={() => setCategory(cat)}
                            >
                                <Text
                                    style={[
                                        styles.categoryChipText,
                                        category === cat && styles.categoryChipTextActive,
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
                                + More
                            </Text>
                        </TouchableOpacity>
                    </ScrollView>
                </View>

                <CategoryPickerModal
                    visible={showCategoryModal}
                    onClose={() => setShowCategoryModal(false)}
                    selectedCategory={category}
                    onSelectCategory={(catName, subName) => {
                        setCategory(subName ? `${catName} - ${subName}` : catName);
                    }}
                    title="Select Post Category"
                    subtitle="Tag your post for relevant buyers & discovery"
                    allowSubcategories={true}
                />

                {/* Tags */}
                <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>Tags (comma separated)</Text>
                    <TextInput
                        style={styles.input}
                        placeholder="e.g. sneakers, discount, luxury, fashion"
                        placeholderTextColor={colors.textTertiary}
                        value={tags}
                        onChangeText={setTags}
                    />
                </View>

                {/* What others may do with the post */}
                <View style={styles.inputGroup}>
                    <View style={styles.toggleRow}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.inputLabel}>Allow downloads</Text>
                            <Text style={styles.toggleHint}>People can save your photos and videos to their phone</Text>
                        </View>
                        <Switch value={allowDownload} onValueChange={setAllowDownload} trackColor={{ false: colors.border, true: colors.primaryLight }} thumbColor={allowDownload ? colors.primary : colors.surface} />
                    </View>
                    <View style={styles.toggleRow}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.inputLabel}>Allow reposts</Text>
                            <Text style={styles.toggleHint}>People can share your post with their followers</Text>
                        </View>
                        <Switch value={allowRepost} onValueChange={setAllowRepost} trackColor={{ false: colors.border, true: colors.primaryLight }} thumbColor={allowRepost ? colors.primary : colors.surface} />
                    </View>
                </View>

                {isVendor && !isAdmin ? (
                    <View style={styles.inputGroup}>
                        <PromoteRequestToggle type={onlyVideos ? 'showcase' : 'post'} value={promote} onChange={setPromote} />
                    </View>
                ) : null}

                {/* Bottom spacer */}
                <View style={{ height: 40 }} />
            </KeyboardScroll>
        </KeyboardAvoidingView>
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
            paddingHorizontal: SPACING.lg,
            paddingTop: statusBarHeight + SPACING.xs,
            paddingBottom: SPACING.md,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
            backgroundColor: colors.surface,
        },
        backButton: {
            padding: SPACING.xs,
        },
        headerTitle: {
            fontSize: FONT_SIZES.lg,
            fontWeight: '700',
            color: colors.textPrimary,
        },
        publishButton: {
            backgroundColor: colors.primary,
            paddingHorizontal: SPACING.lg,
            paddingVertical: SPACING.sm,
            borderRadius: BORDER_RADIUS.round,
        },
        publishButtonDisabled: {
            opacity: 0.5,
        },
        publishButtonText: {
            color: colors.textInverse,
            fontWeight: '700',
            fontSize: FONT_SIZES.sm,
        },
        scrollContent: {
            width: '100%',
            maxWidth: CONTENT_MAX_WIDTH,
            alignSelf: 'center',
            padding: SPACING.lg,
        },
        typeSelector: {
            flexDirection: 'row',
            backgroundColor: colors.surfaceLight,
            padding: 4,
            borderRadius: BORDER_RADIUS.md,
            marginBottom: SPACING.lg,
        },
        typeButton: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: SPACING.sm,
            borderRadius: BORDER_RADIUS.sm,
            gap: 4,
        },
        typeButtonActive: {
            backgroundColor: colors.primary,
        },
        typeButtonText: {
            fontSize: FONT_SIZES.xs,
            fontWeight: '600',
            color: colors.textSecondary,
        },
        typeButtonTextActive: {
            color: colors.textInverse,
        },

        // Media Gallery Section
        mediaSection: {
            marginBottom: SPACING.lg,
            backgroundColor: colors.surface,
            borderRadius: BORDER_RADIUS.lg,
            padding: SPACING.md,
            borderWidth: 1,
            borderColor: colors.border,
        },
        mediaSectionHeader: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: SPACING.sm,
        },
        mediaSectionTitle: {
            fontSize: FONT_SIZES.md,
            fontWeight: '700',
            color: colors.textPrimary,
        },
        clearAllText: {
            fontSize: FONT_SIZES.xs,
            color: colors.error,
            fontWeight: '600',
        },
        mediaCarousel: {
            paddingVertical: SPACING.xs,
        },
        mediaItemContainer: {
            width: 120,
            height: 120,
            borderRadius: BORDER_RADIUS.md,
            marginRight: SPACING.sm,
            overflow: 'hidden',
            position: 'relative',
            borderWidth: 2,
            borderColor: colors.border,
        },
        mediaItemImage: {
            width: '100%',
            height: '100%',
        },
        mediaItemIndex: {
            position: 'absolute',
            top: 4,
            left: 4,
            width: 22,
            height: 22,
            borderRadius: 11,
            backgroundColor: colors.primary,
            justifyContent: 'center',
            alignItems: 'center',
        },
        mediaItemIndexText: {
            color: '#fff',
            fontSize: 10,
            fontWeight: 'bold',
        },
        mediaItemTypeBadge: {
            position: 'absolute',
            bottom: 4,
            left: 4,
            backgroundColor: 'rgba(0,0,0,0.7)',
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: BORDER_RADIUS.round,
        },
        creativeCol: { position: 'absolute', right: 4, bottom: 4, gap: 4 },
        creativeBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center' },
        creativeBtnOn: { backgroundColor: '#fff' },
        creativeText: { color: '#fff', fontWeight: '900', fontSize: 12 },
        toggleRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, paddingVertical: 6 },
        toggleHint: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
        mediaItemRemove: {
            position: 'absolute',
            top: 2,
            right: 2,
        },
        addMediaRow: {
            flexDirection: 'row',
            gap: SPACING.sm,
            marginTop: SPACING.sm,
        },
        addMediaButton: {
            flex: 1,
            backgroundColor: colors.surfaceLight,
            borderWidth: 2,
            borderStyle: 'dashed',
            borderColor: colors.border,
            borderRadius: BORDER_RADIUS.md,
            paddingVertical: SPACING.lg,
            alignItems: 'center',
            justifyContent: 'center',
        },
        addMediaIconContainer: {
            width: 52,
            height: 52,
            borderRadius: 26,
            backgroundColor: `${colors.primary}15`,
            justifyContent: 'center',
            alignItems: 'center',
            marginBottom: SPACING.xs,
        },
        addMediaButtonTitle: {
            fontSize: FONT_SIZES.sm,
            fontWeight: '700',
            color: colors.textPrimary,
        },
        addMediaButtonSubtitle: {
            fontSize: FONT_SIZES.xs,
            color: colors.textSecondary,
            marginTop: 2,
        },
        addMediaButtonSmall: {
            backgroundColor: colors.surfaceLight,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: BORDER_RADIUS.md,
            paddingVertical: SPACING.md,
            paddingHorizontal: SPACING.sm,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            minWidth: 72,
        },
        addMediaButtonSmallText: {
            fontSize: 11,
            fontWeight: '600',
            color: colors.primary,
        },
        quickMediaBar: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginTop: SPACING.sm,
        },
        quickMediaButton: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingVertical: 4,
        },
        quickMediaButtonText: {
            fontSize: FONT_SIZES.xs,
            color: colors.primary,
            fontWeight: '600',
        },
        urlInputBox: {
            flexDirection: 'row',
            gap: SPACING.xs,
            marginTop: SPACING.xs,
            marginBottom: SPACING.xs,
        },
        urlInputField: {
            flex: 1,
            backgroundColor: colors.background,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: BORDER_RADIUS.sm,
            paddingHorizontal: SPACING.sm,
            paddingVertical: 8,
            fontSize: FONT_SIZES.xs,
            color: colors.textPrimary,
        },
        urlApplyButton: {
            backgroundColor: colors.primary,
            borderRadius: BORDER_RADIUS.sm,
            paddingHorizontal: SPACING.md,
            justifyContent: 'center',
            alignItems: 'center',
        },
        urlApplyButtonText: {
            color: colors.textInverse,
            fontSize: FONT_SIZES.xs,
            fontWeight: 'bold',
        },
        presetsWrapper: {
            marginTop: SPACING.sm,
        },
        presetsLabel: {
            fontSize: 11,
            color: colors.textTertiary,
            marginBottom: 4,
        },
        presetsScroll: {
            flexDirection: 'row',
        },
        presetChip: {
            backgroundColor: colors.surfaceLight,
            paddingHorizontal: SPACING.sm,
            paddingVertical: 4,
            borderRadius: BORDER_RADIUS.round,
            marginRight: 6,
            borderWidth: 1,
            borderColor: colors.border,
        },
        presetChipActive: {
            backgroundColor: colors.primary,
            borderColor: colors.primary,
        },
        presetChipText: {
            fontSize: 11,
            color: colors.textSecondary,
            fontWeight: '600',
        },
        presetChipTextActive: {
            color: colors.textInverse,
        },

        // Form fields
        inputGroup: {
            marginBottom: SPACING.lg,
        },
        labelWithPreview: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: SPACING.xs,
        },
        inputLabel: {
            fontSize: FONT_SIZES.sm,
            fontWeight: '600',
            color: colors.textSecondary,
        },
        pricePreviewBadge: {
            fontSize: FONT_SIZES.xs,
            fontWeight: 'bold',
            color: colors.primary,
            backgroundColor: colors.surfaceLight,
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: BORDER_RADIUS.round,
        },
        input: {
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: BORDER_RADIUS.md,
            padding: SPACING.md,
            fontSize: FONT_SIZES.md,
            color: colors.textPrimary,
        },
        textArea: {
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: BORDER_RADIUS.md,
            padding: SPACING.md,
            fontSize: FONT_SIZES.md,
            color: colors.textPrimary,
            minHeight: 100,
            textAlignVertical: 'top',
        },
        priceInputWrapper: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: BORDER_RADIUS.md,
            paddingHorizontal: SPACING.md,
        },
        currencyPrefix: {
            fontSize: FONT_SIZES.lg,
            fontWeight: 'bold',
            color: colors.primary,
            marginRight: SPACING.xs,
        },
        priceInput: {
            flex: 1,
            paddingVertical: SPACING.md,
            fontSize: FONT_SIZES.md,
            color: colors.textPrimary,
        },
        categoryScroll: {
            flexDirection: 'row',
            marginTop: 4,
        },
        categoryChip: {
            paddingHorizontal: SPACING.md,
            paddingVertical: SPACING.xs,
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
            fontSize: FONT_SIZES.xs,
            fontWeight: '600',
            color: colors.textSecondary,
        },
        categoryChipTextActive: {
            color: colors.textInverse,
        },
    });
};
