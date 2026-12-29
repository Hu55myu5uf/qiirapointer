import React, { useEffect, useMemo, useState } from 'react';
import {
    Modal, View, Text, TextInput, TouchableOpacity, ScrollView, Switch, ActivityIndicator,
    KeyboardAvoidingView, Platform, StyleSheet,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { postAPI } from '../services/api';
import { toast } from '../store/toastStore';
import CategoryPickerModal from './CategoryPickerModal';
import { MentionSuggestions } from './Mentions';
import { SPACING, FONT_SIZES, CONTENT_MAX_WIDTH } from '../constants/theme';

/**
 * Edit your own post: caption (with @mentions), price, category, tags and the download / repost
 * switches. Photos and videos stay as they are (delete and post again to change them).
 */
export default function EditPostModal({ post, onClose, onSaved }: { post: any | null; onClose: () => void; onSaved: (post: any) => void }) {
    const { colors } = useTheme();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const insets = useSafeAreaInsets();
    const isCommunity = post?.type === 'community' || post?.authorType === 'client';

    const [caption, setCaption] = useState('');
    const [price, setPrice] = useState('');
    const [category, setCategory] = useState('');
    const [tags, setTags] = useState('');
    const [allowDownload, setAllowDownload] = useState(true);
    const [allowRepost, setAllowRepost] = useState(true);
    const [showCategories, setShowCategories] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!post) return;
        setCaption(post.caption || '');
        const n = Number(post.price);
        setPrice(post.price !== null && post.price !== undefined && post.price !== '' && Number.isFinite(n) && n > 0 ? String(n) : '');
        setCategory(post.category || '');
        setTags((post.tags || []).join(', '));
        setAllowDownload(post.allowDownload !== false);
        setAllowRepost(post.allowRepost !== false);
    }, [post]);

    if (!post) return null;

    const save = async () => {
        const body: any = {
            caption: caption.trim(),
            tags: tags.split(',').map(t => t.trim().replace(/^#/, '')).filter(Boolean),
            allowDownload, allowRepost,
        };
        if (!isCommunity) {
            body.price = price.trim() ? Number(price.replace(/[^0-9.]/g, '')) : null;
            if (category) body.category = category;
        }
        setSaving(true);
        try {
            const res = await postAPI.updatePost(post.id, body);
            toast.success('Post updated');
            onSaved(res.data?.post || { ...post, ...body });
        } catch (e: any) {
            toast.error(e?.response?.data?.error || 'Could not save the post');
        } finally { setSaving(false); }
    };

    return (
        <Modal visible animationType="slide" onRequestClose={onClose}>
            <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
                    <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10}>
                        <Ionicons name="close" size={26} color={colors.textPrimary} />
                    </TouchableOpacity>
                    <Text style={styles.title}>Edit post</Text>
                    <TouchableOpacity onPress={save} disabled={saving} accessibilityRole="button" hitSlop={10}>
                        {saving ? <ActivityIndicator color={colors.primary} /> : <Text style={styles.saveText}>Save</Text>}
                    </TouchableOpacity>
                </View>
                <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled">
                    <Text style={styles.label}>Caption</Text>
                    <TextInput style={[styles.input, { minHeight: 110, textAlignVertical: 'top' }]} value={caption} onChangeText={setCaption}
                        multiline maxLength={2200} placeholder="Describe your post. Use @ to mention someone" placeholderTextColor={colors.textTertiary} />
                    <MentionSuggestions text={caption} onChangeText={setCaption} />

                    {!isCommunity ? (
                        <>
                            <Text style={styles.label}>Price (₦, optional)</Text>
                            <TextInput style={styles.input} value={price} onChangeText={t => setPrice(t.replace(/[^0-9]/g, ''))}
                                keyboardType="number-pad" maxLength={12} placeholder="Leave empty for no price" placeholderTextColor={colors.textTertiary} />

                            <Text style={styles.label}>Category</Text>
                            <TouchableOpacity style={styles.input} onPress={() => setShowCategories(true)} accessibilityRole="button">
                                <Text style={{ color: category ? colors.textPrimary : colors.textTertiary }}>{category || 'Choose a category'}</Text>
                            </TouchableOpacity>
                        </>
                    ) : null}

                    <Text style={styles.label}>Tags (comma separated)</Text>
                    <TextInput style={styles.input} value={tags} onChangeText={setTags} placeholder="e.g. bread, fresh, Lagos" placeholderTextColor={colors.textTertiary} />

                    <View style={styles.toggleRow}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.toggleTitle}>Allow downloads</Text>
                            <Text style={styles.hint}>People can save your photos and videos to their phone</Text>
                        </View>
                        <Switch value={allowDownload} onValueChange={setAllowDownload} trackColor={{ false: colors.border, true: colors.primaryLight }} thumbColor={allowDownload ? colors.primary : colors.surface} />
                    </View>
                    <View style={styles.toggleRow}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.toggleTitle}>Allow reposts</Text>
                            <Text style={styles.hint}>People can share your post with their followers</Text>
                        </View>
                        <Switch value={allowRepost} onValueChange={setAllowRepost} trackColor={{ false: colors.border, true: colors.primaryLight }} thumbColor={allowRepost ? colors.primary : colors.surface} />
                    </View>

                    <View style={styles.note}>
                        <Ionicons name="information-circle-outline" size={16} color={colors.textSecondary} />
                        <Text style={styles.hint}>Photos and videos can't be changed. To change them, delete the post and post it again.</Text>
                    </View>
                </ScrollView>
                <CategoryPickerModal visible={showCategories} onClose={() => setShowCategories(false)} selectedCategory={category}
                    onSelectCategory={(c, sub) => { setCategory(sub ? `${c} - ${sub}` : c); setShowCategories(false); }}
                    title="Post category" subtitle="Tag your post for relevant buyers" allowSubcategories />
            </KeyboardAvoidingView>
        </Modal>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SPACING.md, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
    title: { fontSize: FONT_SIZES.lg, fontWeight: '900', color: colors.textPrimary },
    saveText: { fontSize: 16, fontWeight: '900', color: colors.primary },
    content: { padding: SPACING.md, gap: 6, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
    label: { fontSize: 13, fontWeight: '900', color: colors.textPrimary, marginTop: SPACING.sm },
    input: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 10, color: colors.textPrimary, backgroundColor: colors.surface, justifyContent: 'center' },
    toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: SPACING.sm },
    toggleTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
    hint: { flex: 1, fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
    note: { flexDirection: 'row', gap: 6, alignItems: 'flex-start', marginTop: SPACING.md },
});
