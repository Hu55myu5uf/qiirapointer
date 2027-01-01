import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ImageSourcePropType } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from './CachedImage';
import { useTheme } from '../context/ThemeContext';
import { VerificationBadgeInline, AvatarVerificationBadge } from './VerificationBadge';
import { SPACING, FONT_SIZES, BORDER_RADIUS } from '../constants/theme';

/**
 * The top of a profile, laid out like the vendor profile: a cover band, the round photo
 * overlapping it on the left, the page's buttons on the right, then name, @username, a role
 * chip and whatever the page adds underneath (details, short bio). Client, admin and
 * "someone else's profile" pages use it so every profile looks like one family; each page
 * passes only the buttons that belong to that kind of account.
 */
export const HERO = { bannerHeight: 150, avatarSize: 84 };

export function ProfileHero({
    banner,
    avatar,
    onAvatarPress,
    avatarEditing,
    isVerified,
    isAdmin,
    name,
    username,
    role,
    actions,
    children,
}: {
    banner?: string | null;
    avatar: ImageSourcePropType;
    onAvatarPress?: () => void;
    /** Shows a camera mark on the photo (edit mode) */
    avatarEditing?: boolean;
    isVerified?: boolean;
    isAdmin?: boolean;
    name: string;
    username?: string;
    role?: { label: string; icon: string };
    actions?: React.ReactNode;
    children?: React.ReactNode;
}) {
    const { colors } = useTheme();
    const styles = getStyles(colors);
    return (
        <View>
            <View style={styles.banner}>
                {banner ? (
                    <Image source={{ uri: banner }} style={StyleSheet.absoluteFill} contentFit="cover" />
                ) : (
                    <LinearGradient colors={[colors.primary, colors.primaryLight]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
                )}
            </View>
            <View style={styles.body}>
                <TouchableOpacity
                    style={styles.avatarWrap}
                    onPress={onAvatarPress}
                    disabled={!onAvatarPress}
                    activeOpacity={0.85}
                    accessibilityRole={onAvatarPress ? 'button' : undefined}
                    accessibilityLabel={onAvatarPress ? 'Change profile photo' : undefined}
                >
                    <Image source={avatar} style={styles.avatar} />
                    <AvatarVerificationBadge isVerified={Boolean(isVerified || isAdmin)} isAdmin={isAdmin} size={24} />
                    {avatarEditing ? (
                        <View style={styles.camera}><Ionicons name="camera" size={14} color="#fff" /></View>
                    ) : null}
                </TouchableOpacity>
                {actions ? <View style={styles.actions}>{actions}</View> : null}

                <View style={styles.info}>
                    <View style={styles.nameRow}>
                        <Text style={styles.name} numberOfLines={2} accessibilityRole="header">{name}</Text>
                        <VerificationBadgeInline isVerified={Boolean(isVerified || isAdmin)} isAdmin={isAdmin} size={20} />
                    </View>
                    {username ? <Text style={styles.username}>@{username}</Text> : null}
                    {role ? (
                        <View style={styles.roleChip}>
                            <Ionicons name={role.icon as any} size={12} color={colors.primary} />
                            <Text style={styles.roleText}>{role.label}</Text>
                        </View>
                    ) : null}
                    {children}
                </View>
            </View>
        </View>
    );
}

/** Round outline button for the hero's button row (share, settings, message…). */
export function HeroIconButton({ icon, label, onPress, color }: { icon: string; label: string; onPress: () => void; color?: string }) {
    const { colors } = useTheme();
    return (
        <TouchableOpacity
            onPress={onPress}
            style={[heroButtonStyles.outline, { borderColor: colors.border, backgroundColor: colors.surface }]}
            accessibilityRole="button"
            accessibilityLabel={label}
            hitSlop={4}
        >
            <Ionicons name={icon as any} size={17} color={color || colors.textPrimary} />
        </TouchableOpacity>
    );
}

/** The solid main button in the hero row ("Edit", "Message"). */
export function HeroMainButton({ label, onPress, icon }: { label: string; onPress: () => void; icon?: string }) {
    const { colors } = useTheme();
    return (
        <TouchableOpacity
            onPress={onPress}
            style={[heroButtonStyles.solid, { backgroundColor: colors.textPrimary, borderColor: colors.textPrimary }]}
            accessibilityRole="button"
        >
            {icon ? <Ionicons name={icon as any} size={15} color={colors.textInverse} /> : null}
            <Text style={{ color: colors.textInverse, fontWeight: 'bold', fontSize: FONT_SIZES.sm }}>{label}</Text>
        </TouchableOpacity>
    );
}

const heroButtonStyles = StyleSheet.create({
    outline: { width: 36, height: 34, borderRadius: BORDER_RADIUS.round, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
    solid: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: SPACING.md, height: 34, borderRadius: BORDER_RADIUS.round, borderWidth: 1 },
});

const getStyles = (colors: any) => StyleSheet.create({
    banner: { height: HERO.bannerHeight, width: '100%', overflow: 'hidden', backgroundColor: colors.primary },
    body: { paddingHorizontal: SPACING.md },
    avatarWrap: {
        marginTop: -(HERO.avatarSize / 2),
        marginBottom: SPACING.sm,
        width: HERO.avatarSize,
        height: HERO.avatarSize,
        borderRadius: HERO.avatarSize / 2,
        borderWidth: 4,
        borderColor: colors.background,
        backgroundColor: colors.surface,
    },
    avatar: { width: '100%', height: '100%', borderRadius: HERO.avatarSize / 2 - 4 },
    camera: { position: 'absolute', left: 0, bottom: 0, width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.background },
    actions: { position: 'absolute', top: SPACING.sm, right: SPACING.md, flexDirection: 'row', gap: SPACING.sm },
    info: { marginBottom: SPACING.md, gap: 2 },
    nameRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
    name: { fontSize: FONT_SIZES.xl, fontWeight: '900', color: colors.textPrimary, flexShrink: 1 },
    username: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
    roleChip: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: 4, marginBottom: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: `${colors.primary}15` },
    roleText: { fontSize: 12, fontWeight: '700', color: colors.primary },
});
