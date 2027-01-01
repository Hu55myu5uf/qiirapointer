import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, FlatList, Modal, ActivityIndicator, StyleSheet, Alert } from 'react-native';
import { KeyboardAvoidingView, useKeyboard } from './Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from './CachedImage';
import { useTheme } from '../context/ThemeContext';
import { useAuthStore } from '../store/authStore';
import { auth } from '../config/firebase';
import { postAPI } from '../services/api';
import { PLACEHOLDER_AVATARS } from '../assets';
import { VerificationBadgeInline } from './VerificationBadge';
import { MentionText, MentionSuggestions } from './Mentions';
import { canDeleteComment, confirmDeleteComment } from '../utils/comments';
import { SPACING, FONT_SIZES, BORDER_RADIUS } from '../constants/theme';

type Row = { key: string; kind: 'comment' | 'reply' | 'toggle'; item?: any; parentId?: string; count?: number; open?: boolean };

/**
 * A post's comments as a bottom sheet: threads one level deep (Instagram style), Reply on
 * every comment, "View N replies", @mention suggestions, and delete for the comment's author,
 * the post's owner or an admin. Used by Explore, Showcase and store pages.
 *
 * onCountChange(postId, delta) lets the screen keep the post's comment count in step.
 */
export default function CommentsSheet({ visible, post, onClose, onCountChange, navigation }: {
    visible: boolean;
    post: any | null;
    onClose: () => void;
    onCountChange?: (postId: string, delta: number) => void;
    navigation: any;
}) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const kb = useKeyboard();
    const styles = useMemo(() => getStyles(colors), [colors]);
    const { user, userRole } = useAuthStore();
    const currentUserId = user?.uid || auth.currentUser?.uid || null;

    const [comments, setComments] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
    const [openThreads, setOpenThreads] = useState<Record<string, boolean>>({});
    const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

    useEffect(() => {
        if (!visible || !post?.id) return;
        let alive = true;
        setComments([]);
        setReplyTo(null);
        setOpenThreads({});
        setText('');
        setLoading(true);
        postAPI.getComments(post.id)
            .then(res => { if (alive) setComments(res.data?.comments || []); })
            .catch(e => console.error('Fetch comments error:', e))
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [visible, post?.id]);

    // Each comment, then "View N replies" (or its open replies, oldest first)
    const rows = useMemo<Row[]>(() => {
        const replies = new Map<string, any[]>();
        for (const c of comments) {
            if (!c.parentId) continue;
            const list = replies.get(c.parentId) || [];
            list.push(c);
            replies.set(c.parentId, list);
        }
        const out: Row[] = [];
        for (const c of comments) {
            if (c.parentId) continue;
            out.push({ key: c.id, kind: 'comment', item: c });
            const list = (replies.get(c.id) || []).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
            if (!list.length) continue;
            const open = Boolean(openThreads[c.id]);
            if (open) list.forEach(r => out.push({ key: r.id, kind: 'reply', item: r }));
            out.push({ key: `${c.id}__toggle`, kind: 'toggle', parentId: c.id, count: list.length, open });
        }
        return out;
    }, [comments, openThreads]);

    const startReply = (c: any) => {
        if (!currentUserId) {
            Alert.alert('Sign In Required', 'Please sign in to reply.');
            return;
        }
        setReplyTo({ id: c.id, name: c.userName || 'this comment' });
        setText(c.username && c.userId !== currentUserId ? `@${c.username} ` : '');
        setTimeout(() => inputRef.current?.focus(), 50);
    };

    const send = async () => {
        const body = text.trim();
        if (!body || !post?.id) return;
        if (!currentUserId) {
            Alert.alert('Sign In Required', 'Please sign in to comment.');
            return;
        }
        setSending(true);
        try {
            const authUser = auth.currentUser;
            const res = await postAPI.addComment(post.id, {
                userId: currentUserId,
                userName: authUser?.displayName || (user as any)?.displayName || authUser?.email?.split('@')[0] || 'User',
                userAvatar: authUser?.photoURL || (user as any)?.photoURL || '',
                text: body,
                ...(replyTo ? { parentId: replyTo.id } : {}),
            });
            const added = res.data?.comment;
            if (added?.parentId) {
                setComments(prev => [
                    ...prev.map(c => c.id === added.parentId ? { ...c, replyCount: (c.replyCount || 0) + 1 } : c),
                    added,
                ]);
                setOpenThreads(t => ({ ...t, [added.parentId]: true }));
            } else if (added) {
                setComments(prev => [added, ...prev]);
            }
            setText('');
            setReplyTo(null);
            onCountChange?.(post.id, 1);
        } catch (e: any) {
            console.error('Add comment error:', e);
            Alert.alert('Error', e?.response?.data?.error || 'Failed to post comment');
        } finally {
            setSending(false);
        }
    };

    // A comment takes its replies with it; a reply lowers its thread's count
    const removeLocally = (id: string) => {
        const target = comments.find(c => c.id === id);
        const isTop = Boolean(target && !target.parentId);
        const gone = isTop ? 1 + comments.filter(c => c.parentId === id).length : 1;
        setComments(prev => prev
            .filter(c => c.id !== id && !(isTop && c.parentId === id))
            .map(c => (target?.parentId && c.id === target.parentId) ? { ...c, replyCount: Math.max(0, (c.replyCount || 1) - 1) } : c));
        if (replyTo?.id === id) setReplyTo(null);
        if (post?.id) onCountChange?.(post.id, -gone);
    };

    const renderRow = ({ item: row }: { item: Row }) => {
        if (row.kind === 'toggle') {
            return (
                <TouchableOpacity
                    style={styles.threadToggle}
                    onPress={() => setOpenThreads(t => ({ ...t, [row.parentId!]: !row.open }))}
                    accessibilityRole="button"
                >
                    <View style={styles.threadLine} />
                    <Text style={styles.threadToggleText}>
                        {row.open ? 'Hide replies' : `View ${row.count} ${row.count === 1 ? 'reply' : 'replies'}`}
                    </Text>
                </TouchableOpacity>
            );
        }
        const c = row.item;
        const isReply = row.kind === 'reply';
        return (
            <View style={[styles.commentItem, isReply && styles.replyItem]}>
                <Image
                    source={c.userAvatar ? { uri: c.userAvatar } : PLACEHOLDER_AVATARS.client}
                    style={[styles.avatar, isReply && styles.replyAvatar]}
                />
                <View style={styles.bubble}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Text style={[styles.userName, { flexShrink: 1 }]}>{c.userName}</Text>
                        <VerificationBadgeInline isVerified={Boolean(c.isVerified ?? c.is_verified)} isAdmin={c.role === 'admin' || c.isAdmin} size={12} />
                    </View>
                    <MentionText style={styles.body} text={c.text} mentions={c.mentions} navigation={navigation} />
                    <TouchableOpacity
                        onPress={() => startReply(c)}
                        accessibilityRole="button"
                        accessibilityLabel={`Reply to ${c.userName}`}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                        <Text style={styles.replyLink}>Reply</Text>
                    </TouchableOpacity>
                </View>
                {canDeleteComment(c, post, currentUserId, userRole === 'admin') ? (
                    <TouchableOpacity
                        onPress={() => confirmDeleteComment(post.id, c.id, removeLocally)}
                        accessibilityRole="button"
                        accessibilityLabel={isReply ? 'Delete reply' : 'Delete comment'}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        style={{ padding: 6, alignSelf: 'flex-start' }}
                    >
                        <Ionicons name="trash-outline" size={16} color={colors.textTertiary} />
                    </TouchableOpacity>
                ) : null}
            </View>
        );
    };

    return (
        <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
            <KeyboardAvoidingView style={{ flex: 1 }}>
            <View style={styles.overlay}>
                <View style={[styles.sheet, { paddingBottom: kb.shown ? 0 : insets.bottom }]}>
                    <View style={styles.header}>
                        <Text style={styles.title}>Comments</Text>
                        <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close comments">
                            <Ionicons name="close" size={24} color={colors.textPrimary} />
                        </TouchableOpacity>
                    </View>

                    {loading ? (
                        <View style={styles.center}><ActivityIndicator size="small" color={colors.primary} /></View>
                    ) : comments.length === 0 ? (
                        <View style={styles.center}><Text style={styles.empty}>No comments yet. Be the first to comment!</Text></View>
                    ) : (
                        <FlatList
                            data={rows}
                            keyExtractor={r => r.key}
                            renderItem={renderRow}
                            style={styles.list}
                            contentContainerStyle={{ paddingBottom: SPACING.md }}
                            keyboardShouldPersistTaps="handled"
                        />
                    )}

                    {/* Typing "@" suggests people to mention */}
                    <View style={{ paddingHorizontal: SPACING.md }}>
                        <MentionSuggestions text={text} onChangeText={setText} max={4} />
                    </View>
                    {replyTo ? (
                        <View style={styles.replyingBar}>
                            <Text style={styles.replyingText} numberOfLines={1}>Replying to {replyTo.name}</Text>
                            <TouchableOpacity
                                onPress={() => { setReplyTo(null); setText(''); }}
                                accessibilityRole="button"
                                accessibilityLabel="Cancel reply"
                                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                            >
                                <Ionicons name="close" size={18} color={colors.textSecondary} />
                            </TouchableOpacity>
                        </View>
                    ) : null}
                    <View style={styles.inputRow}>
                        <TextInput
                            ref={inputRef}
                            style={styles.input}
                            placeholder={replyTo ? 'Write a reply...' : 'Add a comment...'}
                            placeholderTextColor={colors.textTertiary}
                            value={text}
                            onChangeText={setText}
                            multiline
                            maxLength={1000}
                        />
                        <TouchableOpacity
                            style={[styles.sendBtn, !text.trim() && { opacity: 0.5 }]}
                            onPress={send}
                            disabled={!text.trim() || sending}
                            accessibilityRole="button"
                            accessibilityLabel={replyTo ? 'Send reply' : 'Send comment'}
                        >
                            {sending ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="send" size={20} color={colors.primary} />}
                        </TouchableOpacity>
                    </View>
                </View>
            </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
    sheet: {
        // Full width on phones, a centred sheet on tablets / landscape
        width: '100%',
        maxWidth: 640,
        alignSelf: 'center',
        backgroundColor: colors.surface,
        borderTopLeftRadius: BORDER_RADIUS.lg,
        borderTopRightRadius: BORDER_RADIUS.lg,
        maxHeight: '85%',
        minHeight: '50%',
    },
    header: {
        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
        padding: SPACING.md, borderBottomWidth: 1, borderBottomColor: colors.border,
    },
    title: { fontSize: FONT_SIZES.md, fontWeight: 'bold', color: colors.textPrimary },
    center: { flex: 1, padding: SPACING.xl, alignItems: 'center' },
    empty: { color: colors.textSecondary, fontSize: FONT_SIZES.sm },
    list: { paddingHorizontal: SPACING.md, paddingTop: SPACING.md },
    commentItem: { flexDirection: 'row', marginBottom: SPACING.md },
    replyItem: { paddingLeft: 40, marginBottom: SPACING.sm },
    avatar: { width: 32, height: 32, borderRadius: 16, marginRight: SPACING.sm },
    replyAvatar: { width: 26, height: 26, borderRadius: 13 },
    bubble: { flex: 1, minWidth: 0, backgroundColor: colors.surfaceLight, padding: SPACING.sm, borderRadius: BORDER_RADIUS.md },
    userName: { fontSize: FONT_SIZES.xs, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 2 },
    body: { fontSize: FONT_SIZES.sm, color: colors.textPrimary },
    replyLink: { fontSize: 12, fontWeight: '700', color: colors.textSecondary, marginTop: 4 },
    threadToggle: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 40, paddingBottom: SPACING.md },
    threadLine: { width: 22, height: 1, backgroundColor: colors.border },
    threadToggleText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
    replyingBar: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: SPACING.md, paddingVertical: 6, backgroundColor: colors.surfaceLight,
    },
    replyingText: { flex: 1, fontSize: 12, color: colors.textSecondary, fontWeight: '600' },
    inputRow: {
        flexDirection: 'row', alignItems: 'center', padding: SPACING.md,
        borderTopWidth: 1, borderTopColor: colors.border, gap: SPACING.sm,
    },
    input: {
        flex: 1, maxHeight: 110, backgroundColor: colors.surfaceLight,
        paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm,
        borderRadius: BORDER_RADIUS.round, color: colors.textPrimary, fontSize: FONT_SIZES.sm,
    },
    sendBtn: { padding: SPACING.xs },
});
