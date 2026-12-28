import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Switch, Alert } from 'react-native';
import { signOut } from 'firebase/auth';
import { auth } from '../config/firebase';
import { useAuthStore } from '../store/authStore';
import { useTheme } from '../context/ThemeContext';
import { SPACING, FONT_SIZES, BORDER_RADIUS } from '../constants/theme';
import { confirmAction } from '../utils/alert';
import { authAPI } from '../services/api';
import ChangePasswordModal from '../components/ChangePasswordModal';
import BlockedUsersModal from '../components/BlockedUsersModal';
import { openLegalPage } from '../constants/legal';
import { useConsentStore } from '../store/consentStore';

export default function SettingsScreen() {
    const { theme, colors, toggleTheme } = useTheme();
    const { setUser, setUserRole } = useAuthStore();
    const [passwordModalVisible, setPasswordModalVisible] = useState(false);
    const [blockedModalVisible, setBlockedModalVisible] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const styles = getStyles(colors);
    const consent = useConsentStore(st => st.summary);
    const isTeen = consent?.ageStatus === 'teen';
    const consentStatus = consent?.consent?.status;

    // "Promotional notifications": offers from businesses, sent by Pointer (at most one a day).
    // On unless turned off; only for signed-in users.
    const uid = auth.currentUser?.uid;
    const [promoPush, setPromoPush] = useState(true);
    const [promoLoaded, setPromoLoaded] = useState(false);
    useEffect(() => {
        if (!uid) return;
        authAPI.getUser(uid)
            .then(res => { setPromoPush(!res.data?.user?.promoPushOptOut); setPromoLoaded(true); })
            .catch(() => setPromoLoaded(true));
    }, [uid]);
    const togglePromoPush = async (on: boolean) => {
        if (!uid) return;
        setPromoPush(on);
        try { await authAPI.updateProfile(uid, { promoPushOptOut: !on }); }
        catch { setPromoPush(!on); Alert.alert('Not saved', 'Please check your connection and try again.'); }
    };

    const handleLogout = () => {
        confirmAction('Log Out', 'Are you sure you want to log out?', async () => {
            try {
                await signOut(auth);
                setUser(null);
                setUserRole(null);
            } catch (error: any) {
                console.error('Logout error:', error);
            }
        }, 'Log Out');
    };

    const handleDeleteAccount = () => {
        Alert.alert(
            'Delete Account Permanently ⚠️',
            'Are you sure you want to permanently delete your Pointer account?\n\nAll your profile information, listings, reviews, posts, chat history, and uploaded documents will be irreversibly erased from our servers.\n\nThis action cannot be undone.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Yes, Delete My Account',
                    style: 'destructive',
                    onPress: async () => {
                        setIsDeleting(true);
                        try {
                            await authAPI.deleteAccount();
                            await signOut(auth);
                            setUser(null);
                            setUserRole(null);
                            Alert.alert('Account Deleted', 'Your account and personal data have been completely deleted.');
                        } catch (error: any) {
                            console.error('Delete account error:', error);
                            Alert.alert('Error', error.response?.data?.message || 'Failed to delete account. Please try again.');
                        } finally {
                            setIsDeleting(false);
                        }
                    }
                }
            ]
        );
    };

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.headerTitle}>Settings</Text>
            </View>

            <View style={styles.content}>
                <View style={styles.settingRow}>
                    <View style={styles.settingInfo}>
                        <Text style={styles.settingTitle}>Dark Mode</Text>
                        <Text style={styles.settingDescription}>
                            Toggle between light and dark theme
                        </Text>
                    </View>
                    <Switch
                        value={theme === 'dark'}
                        onValueChange={toggleTheme}
                        trackColor={{ false: colors.border, true: colors.primaryLight }}
                        thumbColor={theme === 'dark' ? colors.primary : colors.surface}
                    />
                </View>

                {uid ? (
                    <View style={styles.settingRow}>
                        <View style={styles.settingInfo}>
                            <Text style={styles.settingTitle}>Promotional notifications</Text>
                            <Text style={styles.settingDescription}>
                                Offers from businesses on Pointer, at most one a day. Messages, calls and orders are not affected.
                            </Text>
                        </View>
                        <Switch
                            value={promoPush}
                            disabled={!promoLoaded}
                            onValueChange={togglePromoPush}
                            trackColor={{ false: colors.border, true: colors.primaryLight }}
                            thumbColor={promoPush ? colors.primary : colors.surface}
                            accessibilityLabel="Promotional notifications"
                        />
                    </View>
                ) : null}

                {uid ? (
                    <TouchableOpacity
                        style={styles.actionRow}
                        onPress={() => isTeen ? useConsentStore.getState().openPrompt() : useConsentStore.getState().openParent()}
                        accessibilityRole="button"
                    >
                        <View style={styles.settingInfo}>
                            <Text style={styles.settingTitle}>👪 Parent or guardian consent</Text>
                            <Text style={styles.settingDescription}>
                                {isTeen
                                    ? (consentStatus === 'granted' ? `Approved by ${consent?.consent?.parentName || 'your parent or guardian'}`
                                        : consentStatus === 'pending' ? 'Waiting for your parent or guardian to answer'
                                        : 'Ask a parent or guardian so you can chat, call and share location')
                                    : 'Requests from teenagers who asked you, and teens you have approved'}
                            </Text>
                        </View>
                        <Text style={styles.chevron}>›</Text>
                    </TouchableOpacity>
                ) : null}

                <TouchableOpacity
                    style={styles.actionRow}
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

                <TouchableOpacity
                    style={styles.actionRow}
                    onPress={() => setBlockedModalVisible(true)}
                >
                    <View style={styles.settingInfo}>
                        <Text style={styles.settingTitle}>🚫 Blocked Users</Text>
                        <Text style={styles.settingDescription}>
                            View and unblock accounts you have blocked
                        </Text>
                    </View>
                    <Text style={styles.chevron}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.actionRow}
                    onPress={() => {
                        Alert.alert(
                            'Community Guidelines & Safety 🛡️',
                            'Pointer is committed to a safe, trustworthy marketplace. We maintain a zero-tolerance policy for harassment, hate speech, inappropriate content, fake stores, and scam behavior. Any reported content violating these standards is investigated within 24 hours.'
                        );
                    }}
                >
                    <View style={styles.settingInfo}>
                        <Text style={styles.settingTitle}>🛡️ Community Guidelines</Text>
                        <Text style={styles.settingDescription}>
                            Learn about our safety and content standards
                        </Text>
                    </View>
                    <Text style={styles.chevron}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.actionRow} onPress={() => openLegalPage('privacy')} accessibilityRole="link">
                    <View style={styles.settingInfo}>
                        <Text style={styles.settingTitle}>🔐 Privacy Policy</Text>
                        <Text style={styles.settingDescription}>What we collect, who can see it, your choices</Text>
                    </View>
                    <Text style={styles.chevron}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.actionRow} onPress={() => openLegalPage('terms')} accessibilityRole="link">
                    <View style={styles.settingInfo}>
                        <Text style={styles.settingTitle}>📄 Terms of Service</Text>
                        <Text style={styles.settingDescription}>The rules for using Pointer</Text>
                    </View>
                    <Text style={styles.chevron}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.logoutButton} onPress={handleLogout}>
                    <Text style={styles.logoutButtonText}>Log Out</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.deleteAccountButton}
                    onPress={handleDeleteAccount}
                    disabled={isDeleting}
                >
                    <Text style={styles.deleteAccountButtonText}>
                        {isDeleting ? 'Deleting Account...' : '🗑️ Delete Account'}
                    </Text>
                </TouchableOpacity>
            </View>

            <ChangePasswordModal
                visible={passwordModalVisible}
                onClose={() => setPasswordModalVisible(false)}
            />

            <BlockedUsersModal
                visible={blockedModalVisible}
                onClose={() => setBlockedModalVisible(false)}
            />
        </View>
    );
}

const getStyles = (colors: any) => StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: colors.background,
    },
    header: {
        backgroundColor: colors.primary,
        paddingTop: 50,
        paddingBottom: SPACING.md,
        paddingHorizontal: SPACING.lg,
    },
    headerTitle: {
        fontSize: FONT_SIZES.xl,
        fontWeight: 'bold',
        color: colors.textInverse,
    },
    content: {
        padding: SPACING.lg,
    },
    settingRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: colors.surface,
        padding: SPACING.md,
        borderRadius: BORDER_RADIUS.md,
        borderWidth: 1,
        borderColor: colors.border,
        marginBottom: SPACING.md,
    },
    settingInfo: {
        flex: 1,
        marginRight: SPACING.md,
    },
    settingTitle: {
        fontSize: FONT_SIZES.md,
        fontWeight: '600',
        color: colors.textPrimary,
        marginBottom: 4,
    },
    settingDescription: {
        fontSize: FONT_SIZES.sm,
        color: colors.textSecondary,
    },
    actionRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: colors.surface,
        padding: SPACING.md,
        borderRadius: BORDER_RADIUS.md,
        borderWidth: 1,
        borderColor: colors.border,
        marginBottom: SPACING.md,
    },
    chevron: {
        fontSize: FONT_SIZES.xl,
        color: colors.textTertiary,
        fontWeight: 'bold',
    },
    logoutButton: {
        backgroundColor: colors.error || '#FF3B30',
        padding: SPACING.md,
        borderRadius: BORDER_RADIUS.md,
        alignItems: 'center',
        marginTop: SPACING.lg,
    },
    logoutButtonText: {
        color: '#FFFFFF',
        fontSize: FONT_SIZES.md,
        fontWeight: 'bold',
    },
    deleteAccountButton: {
        backgroundColor: 'transparent',
        padding: SPACING.md,
        borderRadius: BORDER_RADIUS.md,
        alignItems: 'center',
        marginTop: SPACING.sm,
        borderWidth: 1,
        borderColor: '#D9534F',
    },
    deleteAccountButtonText: {
        color: '#D9534F',
        fontSize: FONT_SIZES.sm,
        fontWeight: '600',
    },
});
