import React, { useEffect, useState } from 'react';
import {
    Modal,
    View,
    Text,
    TextInput,
    TouchableOpacity,
    StyleSheet,
    TouchableWithoutFeedback,
    ActivityIndicator,
    Platform,
    Alert,
} from 'react-native';
import { KeyboardAvoidingView } from './Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { Image } from './CachedImage';
import { postAPI } from '../services/api';
import { SPACING, FONT_SIZES, BORDER_RADIUS } from '../constants/theme';

const MAX_COMMENT = 500;

/**
 * Repost someone's post to your followers, straight away or with your own comment.
 * If you already reposted it: change your comment or undo the repost.
 */
export default function RepostSheet({ post, onClose, onChanged }: {
    post: any | null;
    onClose: () => void;
    /** After a change: the post id, whether it is now reposted, and the new count */
    onChanged: (postId: string, reposted: boolean, count: number) => void;
}) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = getStyles(colors);
    const [comment, setComment] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => { setComment(''); setBusy(false); }, [post?.id]);
    if (!post) return null;

    const thumb = post.thumbnailUrl || post.mediaUrl;
    const already = Boolean(post.isReposted);
    const count = Number(post.repostsCount) || 0;

    const send = async () => {
        setBusy(true);
        try {
            const res = await postAPI.repost(post.id, comment.trim() || undefined);
            onChanged(post.id, true, res.data?.repostsCount ?? (already ? count : count + 1));
            onClose();
            if (!already) Alert.alert('Reposted', 'Your followers will see it in their feed.');
        } catch (e: any) {
            Alert.alert('Could not repost', e?.response?.data?.error || 'Please try again.');
        } finally {
            setBusy(false);
        }
    };

    const undo = async () => {
        setBusy(true);
        try {
            await postAPI.undoRepost(post.id);
            onChanged(post.id, false, Math.max(0, count - 1));
            onClose();
        } catch (e: any) {
            Alert.alert('Could not undo', e?.response?.data?.error || 'Please try again.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <Modal visible transparent animationType="slide" onRequestClose={onClose}>
            <TouchableWithoutFeedback onPress={onClose}>
                <View style={styles.backdrop}>
                    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                        <TouchableWithoutFeedback>
                            <View style={[styles.sheet, { paddingBottom: insets.bottom + SPACING.md }]}>
                                <View style={styles.handle} />
                                <Text style={styles.title}>{already ? 'You reposted this' : 'Repost'}</Text>

                                <View style={styles.preview}>
                                    {thumb ? <Image source={{ uri: thumb }} style={styles.thumb} /> : <View style={[styles.thumb, styles.thumbEmpty]}><Ionicons name="document-text-outline" size={20} color={colors.textTertiary} /></View>}
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.name} numberOfLines={1}>{post.vendorName || 'Pointer user'}</Text>
                                        {post.caption ? <Text style={styles.caption} numberOfLines={2}>{post.caption}</Text> : null}
                                    </View>
                                </View>

                                <TextInput
                                    style={styles.input}
                                    value={comment}
                                    onChangeText={t => setComment(t.slice(0, MAX_COMMENT))}
                                    placeholder={already ? 'Change your comment (optional)' : 'Add your thoughts (optional)'}
                                    placeholderTextColor={colors.textTertiary}
                                    multiline
                                    maxLength={MAX_COMMENT}
                                />

                                <TouchableOpacity style={styles.primary} onPress={send} disabled={busy} accessibilityRole="button">
                                    {busy ? <ActivityIndicator color={colors.textInverse} /> : (
                                        <>
                                            <Ionicons name="repeat" size={18} color={colors.textInverse} />
                                            <Text style={styles.primaryText}>{already ? 'Update' : comment.trim() ? 'Repost with comment' : 'Repost'}</Text>
                                        </>
                                    )}
                                </TouchableOpacity>
                                {already ? (
                                    <TouchableOpacity style={styles.secondary} onPress={undo} disabled={busy} accessibilityRole="button">
                                        <Text style={styles.undoText}>Undo repost</Text>
                                    </TouchableOpacity>
                                ) : null}
                                <TouchableOpacity style={styles.secondary} onPress={onClose} disabled={busy} accessibilityRole="button">
                                    <Text style={styles.cancelText}>Cancel</Text>
                                </TouchableOpacity>
                            </View>
                        </TouchableWithoutFeedback>
                    </KeyboardAvoidingView>
                </View>
            </TouchableWithoutFeedback>
        </Modal>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
    sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: SPACING.lg, gap: SPACING.sm },
    handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: SPACING.sm },
    title: { fontSize: FONT_SIZES.lg, fontWeight: '900', color: colors.textPrimary },
    preview: { flexDirection: 'row', gap: SPACING.sm, alignItems: 'center', padding: SPACING.sm, borderRadius: BORDER_RADIUS.md, backgroundColor: colors.surfaceLight, borderWidth: 1, borderColor: colors.border },
    thumb: { width: 52, height: 52, borderRadius: 8, backgroundColor: colors.border },
    thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
    name: { fontWeight: '800', color: colors.textPrimary },
    caption: { color: colors.textSecondary, fontSize: FONT_SIZES.sm, marginTop: 2 },
    input: { minHeight: 70, maxHeight: 140, borderRadius: BORDER_RADIUS.md, borderWidth: 1, borderColor: colors.border, padding: SPACING.sm, color: colors.textPrimary, textAlignVertical: 'top', fontSize: FONT_SIZES.md },
    primary: { flexDirection: 'row', gap: 8, height: 50, borderRadius: 25, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginTop: SPACING.xs },
    primaryText: { color: colors.textInverse, fontWeight: '900', fontSize: FONT_SIZES.md },
    secondary: { height: 44, alignItems: 'center', justifyContent: 'center' },
    undoText: { color: colors.error, fontWeight: '800' },
    cancelText: { color: colors.textSecondary, fontWeight: '700' },
});
