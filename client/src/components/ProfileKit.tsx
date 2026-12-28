import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, TouchableWithoutFeedback, ScrollView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { SPACING, FONT_SIZES, BORDER_RADIUS } from '../constants/theme';

/**
 * Shared building blocks for every profile page (store, own vendor profile, client profiles):
 *  - AboutCard: one rectangular section with the description (given room and a larger type
 *    size) and, inside it, the info tiles
 *  - InfoTiles: small rectangular tiles (Verified, Location, Hours, …); tapping one opens a
 *    sheet with the details and any actions, so the page itself stays short.
 */

export type Tone = 'good' | 'warn' | 'bad' | 'neutral';

export interface TileAction {
    label: string;
    icon?: string;
    onPress: () => void;
    primary?: boolean;
}

export interface InfoTile {
    key: string;
    icon: string;
    label: string;
    value: string;
    tone?: Tone;
    /** Go straight somewhere instead of opening a sheet */
    onPress?: () => void;
    sheet?: {
        title: string;
        body?: string;
        rows?: Array<{ label: string; value: string; muted?: boolean }>;
        content?: React.ReactNode;
        actions?: TileAction[];
    };
}

const toneColor = (tone: Tone | undefined, colors: any) =>
    tone === 'good' ? colors.success || '#10B981'
        : tone === 'warn' ? colors.warning || '#F59E0B'
        : tone === 'bad' ? colors.error || '#EF4444'
        : colors.primary;

export function AboutCard({ title = 'About', text, emptyText, onEdit, children, style }: {
    title?: string;
    text?: string | null;
    /** Shown when there's no text; leave out to show only the tiles */
    emptyText?: string;
    onEdit?: () => void;
    /** Usually <InfoTiles embedded … /> */
    children?: React.ReactNode;
    /** e.g. no side margin when the parent is already padded */
    style?: any;
}) {
    const { colors } = useTheme();
    const styles = getStyles(colors);
    const [expanded, setExpanded] = useState(false);
    const [long, setLong] = useState(false);
    const body = (text || '').trim();

    return (
        <View style={[styles.aboutCard, style]}>
            <View style={styles.aboutHead}>
                <Text style={styles.aboutTitle}>{title}</Text>
                {onEdit ? (
                    <TouchableOpacity onPress={onEdit} accessibilityRole="button" accessibilityLabel={`Edit ${title}`} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Ionicons name="create-outline" size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                ) : null}
            </View>
            {body ? (
                <>
                    <Text
                        style={styles.aboutText}
                        numberOfLines={expanded ? undefined : 4}
                        onTextLayout={e => { if (!long && e.nativeEvent.lines.length > 4) setLong(true); }}
                    >
                        {body}
                    </Text>
                    {long ? (
                        <TouchableOpacity onPress={() => setExpanded(x => !x)} accessibilityRole="button" hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                            <Text style={styles.more}>{expanded ? 'Show less' : 'Read more'}</Text>
                        </TouchableOpacity>
                    ) : null}
                </>
            ) : emptyText ? (
                <Text style={styles.aboutEmpty}>{emptyText}</Text>
            ) : null}
            {children}
        </View>
    );
}

/**
 * Short bio under the name and category (no box): up to 3 lines with "more", and a small pencil
 * on your own profile.
 */
export function ProfileBio({ text, emptyText, onEdit }: { text?: string | null; emptyText?: string; onEdit?: () => void }) {
    const { colors } = useTheme();
    const styles = getStyles(colors);
    const [expanded, setExpanded] = useState(false);
    const [long, setLong] = useState(false);
    const body = (text || '').trim();
    if (!body && !emptyText) return null;
    return (
        <View style={styles.bioRow}>
            <View style={{ flex: 1 }}>
                {body ? (
                    <>
                        <Text
                            style={styles.bioText}
                            numberOfLines={expanded ? undefined : 3}
                            onTextLayout={e => { if (!long && e.nativeEvent.lines.length > 3) setLong(true); }}
                        >
                            {body}
                        </Text>
                        {long ? (
                            <Text style={styles.bioMore} onPress={() => setExpanded(x => !x)} accessibilityRole="button">
                                {expanded ? 'less' : 'more'}
                            </Text>
                        ) : null}
                    </>
                ) : (
                    <Text style={styles.bioEmpty} onPress={onEdit}>{emptyText}</Text>
                )}
            </View>
            {onEdit ? (
                <TouchableOpacity onPress={onEdit} accessibilityRole="button" accessibilityLabel="Edit description" hitSlop={10} style={styles.bioEdit}>
                    <Ionicons name="create-outline" size={17} color={colors.textTertiary} />
                </TouchableOpacity>
            ) : null}
        </View>
    );
}

export function InfoTiles({ tiles, embedded = false, inline = false }: {
    tiles: Array<InfoTile | null | false | undefined>;
    embedded?: boolean;
    /** Under the name/category in a padded header: scrolls edge to edge, no extra margins */
    inline?: boolean;
}) {
    const { colors } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = getStyles(colors);
    // The open sheet is looked up by key, so it shows the tile's latest state (e.g. a switch inside it)
    const [openKey, setOpenKey] = useState<string | null>(null);

    const shown = tiles.filter(Boolean) as InfoTile[];
    const open = openKey ? shown.find(t => t.key === openKey) || null : null;
    if (!shown.length) return null;

    return (
        <View style={inline ? styles.tilesInline : embedded ? styles.tilesEmbedded : styles.tilesWrap}>
            {/* Small rounded pills in two rows; swipe sideways for more */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.pillGrid, (embedded || inline) && { paddingHorizontal: SPACING.md }]}>
                {[shown.slice(0, Math.ceil(shown.length / 2)), shown.slice(Math.ceil(shown.length / 2))].map((row, r) => (row.length ? (
                    <View key={r} style={styles.pillRow}>
                        {row.map(t => {
                            const c = toneColor(t.tone, colors);
                            const alert = t.tone === 'warn' || t.tone === 'bad';
                            return (
                                <TouchableOpacity
                                    key={t.key}
                                    style={[styles.pill, alert ? { borderColor: c } : null]}
                                    onPress={() => (t.onPress ? t.onPress() : t.sheet ? setOpenKey(t.key) : undefined)}
                                    activeOpacity={0.75}
                                    hitSlop={{ top: 3, bottom: 3, left: 2, right: 2 }}
                                    accessibilityRole="button"
                                    accessibilityLabel={`${t.label}: ${t.value}`}
                                >
                                    <Ionicons name={t.icon as any} size={14} color={c} />
                                    <Text style={styles.pillLabel} numberOfLines={1}>{t.label}</Text>
                                    <Text style={[styles.pillValue, t.tone && t.tone !== 'neutral' ? { color: c } : null]} numberOfLines={1}>{t.value}</Text>
                                    {alert ? <View style={[styles.dot, { backgroundColor: c }]} /> : null}
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                ) : null))}
            </ScrollView>

            <Modal visible={Boolean(open)} transparent animationType="slide" onRequestClose={() => setOpenKey(null)}>
                <TouchableWithoutFeedback onPress={() => setOpenKey(null)}>
                    <View style={styles.backdrop}>
                        <TouchableWithoutFeedback>
                            <View style={[styles.sheet, { paddingBottom: SPACING.lg + insets.bottom }]}>
                                <View style={styles.handle} />
                                {open?.sheet ? (
                                    <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ gap: SPACING.sm }}>
                                        <View style={styles.sheetHead}>
                                            <Ionicons name={open.icon as any} size={20} color={toneColor(open.tone, colors)} />
                                            <Text style={styles.sheetTitle}>{open.sheet.title}</Text>
                                        </View>
                                        {open.sheet.body ? <Text style={styles.sheetBody}>{open.sheet.body}</Text> : null}
                                        {open.sheet.rows?.length ? (
                                            <View style={styles.rows}>
                                                {open.sheet.rows.map((r, i) => (
                                                    <View key={`${r.label}_${i}`} style={styles.row}>
                                                        <Text style={styles.rowLabel}>{r.label}</Text>
                                                        <Text style={[styles.rowValue, r.muted && { color: colors.textTertiary }]}>{r.value}</Text>
                                                    </View>
                                                ))}
                                            </View>
                                        ) : null}
                                        {open.sheet.content}
                                        {open.sheet.actions?.length ? (
                                            <View style={styles.actions}>
                                                {open.sheet.actions.map(a => (
                                                    <TouchableOpacity
                                                        key={a.label}
                                                        style={[styles.actionBtn, a.primary ? styles.actionPrimary : styles.actionGhost]}
                                                        onPress={() => { setOpenKey(null); a.onPress(); }}
                                                        accessibilityRole="button"
                                                    >
                                                        {a.icon ? <Ionicons name={a.icon as any} size={16} color={a.primary ? colors.textInverse : colors.textPrimary} /> : null}
                                                        <Text style={[styles.actionText, { color: a.primary ? colors.textInverse : colors.textPrimary }]}>{a.label}</Text>
                                                    </TouchableOpacity>
                                                ))}
                                            </View>
                                        ) : null}
                                    </ScrollView>
                                ) : null}
                            </View>
                        </TouchableWithoutFeedback>
                    </View>
                </TouchableWithoutFeedback>
            </Modal>
        </View>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    aboutCard: {
        marginHorizontal: SPACING.md,
        marginTop: SPACING.md,
        padding: SPACING.md,
        borderRadius: BORDER_RADIUS.lg,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
        gap: 6,
    },
    aboutHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    aboutTitle: { fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary },
    aboutText: { fontSize: 16, lineHeight: 24, color: colors.textPrimary },
    aboutEmpty: { fontSize: 14, lineHeight: 20, color: colors.textTertiary },
    more: { fontSize: 13, fontWeight: '700', color: colors.primary },

    tilesWrap: { marginHorizontal: SPACING.md, marginTop: SPACING.sm },
    // Pills scroll edge to edge inside the About card
    tilesEmbedded: { marginTop: SPACING.sm, marginHorizontal: -SPACING.md },
    tilesInline: { marginTop: 8, marginHorizontal: -SPACING.md },
    bioRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 8 },
    bioText: { fontSize: 15, lineHeight: 22, color: colors.textPrimary },
    bioMore: { fontSize: 14, fontWeight: '700', color: colors.textSecondary, marginTop: 1 },
    bioEmpty: { fontSize: 14, lineHeight: 20, color: colors.textTertiary },
    bioEdit: { paddingTop: 2 },
    pillGrid: { flexDirection: 'column', gap: 6, paddingRight: 4 },
    pillRow: { flexDirection: 'row', gap: 6 },
    pill: {
        flexDirection: 'row', alignItems: 'center', gap: 5,
        height: 26, paddingHorizontal: 10, borderRadius: 13,
        backgroundColor: colors.surfaceLight || colors.background, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
        maxWidth: 220,
    },
    pillLabel: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
    pillValue: { fontSize: 12, fontWeight: '800', color: colors.textPrimary, flexShrink: 1 },
    dot: { width: 6, height: 6, borderRadius: 3 },

    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
    sheet: {
        backgroundColor: colors.surface,
        borderTopLeftRadius: 20,
        borderTopRightRadius: 20,
        paddingHorizontal: SPACING.lg,
        paddingTop: SPACING.sm,
        width: '100%',
        maxWidth: 640,
        alignSelf: 'center',
    },
    handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, alignSelf: 'center', marginBottom: SPACING.md },
    sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    sheetTitle: { flex: 1, fontSize: FONT_SIZES.lg, fontWeight: '800', color: colors.textPrimary },
    sheetBody: { fontSize: 14, lineHeight: 21, color: colors.textSecondary },
    rows: { borderRadius: 12, backgroundColor: colors.surfaceLight, paddingHorizontal: SPACING.md, paddingVertical: 4 },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: SPACING.md, paddingVertical: 8 },
    rowLabel: { fontSize: 14, color: colors.textSecondary },
    rowValue: { flexShrink: 1, textAlign: 'right', fontSize: 14, fontWeight: '600', color: colors.textPrimary },
    actions: { gap: 8, marginTop: SPACING.xs },
    actionBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 46, borderRadius: 12 },
    actionPrimary: { backgroundColor: colors.primary },
    actionGhost: { borderWidth: 1, borderColor: colors.border },
    actionText: { fontSize: 15, fontWeight: '800' },
});
