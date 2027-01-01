import { useTheme, ThemeProvider } from './src/context/ThemeContext';
import React, { useEffect, useMemo, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer, createNavigationContainerRef, getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { onAuthStateChanged } from 'firebase/auth';
import { ActivityIndicator, View, Text, Alert, Platform, TouchableOpacity, AppState } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { auth } from './src/config/firebase';
import { useAuthStore } from './src/store/authStore';
import { useChatStore } from './src/store/chatStore';
import { authAPI } from './src/services/api';
import { registerForPushNotifications, savePushToken, addNotificationListeners, onNotificationReceived } from './src/services/notifications';
import { getCachedProfile, fetchProfileWithRetry, clearCachedProfile } from './src/services/session';
import { subscribeToIncomingCalls } from './src/services/realtime';
import * as SplashScreen from 'expo-splash-screen';
import * as Sentry from '@sentry/react-native';

// Screens
import LoginScreen from './src/screens/LoginScreen';
import RegisterScreen from './src/screens/RegisterScreen';
import HomeScreen from './src/screens/HomeScreen';
import VendorDetailsScreen from './src/screens/VendorDetailsScreen';
import VendorProfileScreen from './src/screens/VendorProfileScreen';
import VendorVerificationScreen from './src/screens/VendorVerificationScreen';
import AdminDashboardScreen from './src/screens/AdminDashboardScreen';
import VendorProfileCompletionScreen from './src/screens/VendorProfileCompletionScreen';
import UserManagementScreen from './src/screens/UserManagementScreen';
import FavoritesScreen from './src/screens/FavoritesScreen';
import WriteReviewScreen from './src/screens/WriteReviewScreen';
import ChatScreen from './src/screens/ChatScreen';
import ConversationsScreen from './src/screens/ConversationsScreen';
import ClientProfileScreen from './src/screens/ClientProfileScreen';
import VendorReviewsScreen from './src/screens/VendorReviewsScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import UserProfileViewScreen from './src/screens/UserProfileViewScreen';
import ExploreScreen from './src/screens/ExploreScreen';
import CreatePostScreen from './src/screens/CreatePostScreen';
import CartScreen from './src/screens/CartScreen';
import CallScreen from './src/screens/CallScreen';
import SignInRequiredScreen from './src/screens/SignInRequiredScreen';
import NotificationsScreen from './src/screens/NotificationsScreen';
import CommunitiesScreen from './src/screens/CommunitiesScreen';
import CommunityDetailScreen from './src/screens/CommunityDetailScreen';
import ListingsScreen from './src/screens/ListingsScreen';
import ListingDetailScreen from './src/screens/ListingDetailScreen';
import ListingFormScreen from './src/screens/ListingFormScreen';
import MyListingsScreen from './src/screens/MyListingsScreen';
import EventsScreen from './src/screens/EventsScreen';
import EventDetailScreen from './src/screens/EventDetailScreen';
import EventFormScreen from './src/screens/EventFormScreen';
import MyTicketsScreen from './src/screens/MyTicketsScreen';
import JobsScreen from './src/screens/JobsScreen';
import JobDetailScreen from './src/screens/JobDetailScreen';
import JobFormScreen from './src/screens/JobFormScreen';
import MyEventsScreen from './src/screens/MyEventsScreen';
import EventManageScreen from './src/screens/EventManageScreen';
import ScanTicketScreen from './src/screens/ScanTicketScreen';
import AdminEventsScreen from './src/screens/AdminEventsScreen';
import AdminPromotionsScreen from './src/screens/AdminPromotionsScreen';
import AdminAnnouncementsScreen from './src/screens/AdminAnnouncementsScreen';
import { useNotificationStore } from './src/store/notificationStore';
import { useFonts } from 'expo-font';
import { Montserrat_900Black } from '@expo-google-fonts/montserrat/900Black';
import IncomingCallModal from './src/components/IncomingCallModal';
import CallLayer from './src/components/CallLayer';
import ThemedAlertModal from './src/components/ThemedAlertModal';
import ToastHost from './src/components/ToastHost';
import TermsGate from './src/components/TermsGate';
import AnnouncementGate from './src/components/AnnouncementGate';
import { needsTermsAgreement, needsBirthDate, takeAgreedAtSignUp } from './src/constants/legal';
import { IS_ADMIN_SITE, ADMIN_IDLE_MINUTES, hideFromSearchEngines } from './src/config/adminSite';
hideFromSearchEngines();
import { ConsentPromptModal, ParentRequestsModal } from './src/components/ParentConsent';
import { useConsentStore } from './src/store/consentStore';
import UploadBanner from './src/components/UploadBanner';
import AdminPreviewBanner from './src/components/AdminPreviewBanner';
import { useCallStore } from './src/store/callStore';
import { initGlobalAlertPatch } from './src/store/alertStore';

import { navigationRef } from './src/navigation/navigationRef';
export { navigationRef };

// Chats and calls use the whole screen (no tab bar), like other messaging apps
const FULL_SCREEN_ROUTES = ['Chat', 'CallScreen', 'Call'];
function hideTabBar(route: any) {
  return FULL_SCREEN_ROUTES.includes(getFocusedRouteNameFromRoute(route) ?? '');
}

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

// Auth Stack (Login/Register)
function AuthStack() {
  const { colors } = useTheme();
  const authEntry = useAuthStore(s => s.authEntry);
  return (
    <Stack.Navigator
      initialRouteName={authEntry}
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="Login" component={LoginScreen} />
      <Stack.Screen name="Register" component={RegisterScreen} />
      <Stack.Screen
        name="VendorProfileCompletion"
        component={VendorProfileCompletionScreen}
        options={{ title: 'Complete Profile' }}
      />
    </Stack.Navigator>
  );
}

// Home Stack (Home -> Vendor Details)
function HomeStack() {
  const isGuest = useAuthStore(s => s.isGuest);
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
        headerTitleStyle: { fontWeight: 'bold' },
      }}
    >
      <Stack.Screen
        name="HomeMain"
        component={HomeScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Events"
        component={EventsScreen}
        options={{ title: 'Events' }}
      />
      <Stack.Screen
        name="Jobs"
        component={JobsScreen}
        options={{ title: 'Jobs' }}
      />
      <Stack.Screen
        name="JobDetail"
        component={JobDetailScreen}
        options={{ title: 'Job' }}
      />
      <Stack.Screen
        name="JobForm"
        component={isGuest ? SignInRequiredScreen : JobFormScreen}
        options={({ route }: any) => ({ title: route?.params?.job ? 'Edit job' : 'Post a job' })}
      />
      <Stack.Screen
        name="EventDetail"
        component={EventDetailScreen}
        options={{ title: 'Event' }}
      />
      <Stack.Screen
        name="EventForm"
        component={isGuest ? SignInRequiredScreen : EventFormScreen}
        options={{ title: 'Create an event' }}
      />
      <Stack.Screen
        name="MyTickets"
        component={isGuest ? SignInRequiredScreen : MyTicketsScreen}
        options={{ title: 'My tickets' }}
      />
      <Stack.Screen
        name="MyEvents"
        component={isGuest ? SignInRequiredScreen : MyEventsScreen}
        options={{ title: 'My events' }}
      />
      <Stack.Screen
        name="EventManage"
        component={isGuest ? SignInRequiredScreen : EventManageScreen}
        options={{ title: 'Manage event' }}
      />
      <Stack.Screen
        name="ScanTicket"
        component={isGuest ? SignInRequiredScreen : ScanTicketScreen}
        options={{ title: 'Scan tickets' }}
      />
      <Stack.Screen
        name="Listings"
        component={isGuest ? SignInRequiredScreen : ListingsScreen}
        options={{ title: 'Homes & Spaces' }}
      />
      <Stack.Screen
        name="ListingDetail"
        component={isGuest ? SignInRequiredScreen : ListingDetailScreen}
        options={{ title: 'Listing' }}
      />
      <Stack.Screen
        name="ListingForm"
        component={isGuest ? SignInRequiredScreen : ListingFormScreen}
        options={{ title: 'List a place' }}
      />
      <Stack.Screen
        name="Notifications"
        component={isGuest ? SignInRequiredScreen : NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
      <Stack.Screen
        name="VendorDetails"
        component={VendorDetailsScreen}
        options={{ title: 'Vendor Details' }}
      />
      <Stack.Screen
        name="UserProfileView"
        component={UserProfileViewScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="WriteReview"
        component={isGuest ? SignInRequiredScreen : WriteReviewScreen}
        options={{ title: 'Write a Review' }}
      />
      <Stack.Screen
        name="Chat"
        component={isGuest ? SignInRequiredScreen : ChatScreen}
        options={{ title: 'Chat' }}
      />
      <Stack.Screen
        name="CreatePost"
        component={isGuest ? SignInRequiredScreen : CreatePostScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Cart"
        component={isGuest ? SignInRequiredScreen : CartScreen}
        options={{ title: 'Saved Cart' }}
      />
      <Stack.Screen
        name="CallScreen"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Call"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
    </Stack.Navigator>

  );
}

// Explore Stack (Explore Feed -> Post / Vendor Details)
function ExploreStack() {
  const isGuest = useAuthStore(s => s.isGuest);
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
        headerTitleStyle: { fontWeight: 'bold' },
      }}
    >
      <Stack.Screen
        name="ExploreMain"
        component={ExploreScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Events"
        component={EventsScreen}
        options={{ title: 'Events' }}
      />
      <Stack.Screen
        name="Jobs"
        component={JobsScreen}
        options={{ title: 'Jobs' }}
      />
      <Stack.Screen
        name="JobDetail"
        component={JobDetailScreen}
        options={{ title: 'Job' }}
      />
      <Stack.Screen
        name="JobForm"
        component={isGuest ? SignInRequiredScreen : JobFormScreen}
        options={({ route }: any) => ({ title: route?.params?.job ? 'Edit job' : 'Post a job' })}
      />
      <Stack.Screen
        name="EventDetail"
        component={EventDetailScreen}
        options={{ title: 'Event' }}
      />
      <Stack.Screen
        name="EventForm"
        component={isGuest ? SignInRequiredScreen : EventFormScreen}
        options={{ title: 'Create an event' }}
      />
      <Stack.Screen
        name="MyTickets"
        component={isGuest ? SignInRequiredScreen : MyTicketsScreen}
        options={{ title: 'My tickets' }}
      />
      <Stack.Screen
        name="MyEvents"
        component={isGuest ? SignInRequiredScreen : MyEventsScreen}
        options={{ title: 'My events' }}
      />
      <Stack.Screen
        name="EventManage"
        component={isGuest ? SignInRequiredScreen : EventManageScreen}
        options={{ title: 'Manage event' }}
      />
      <Stack.Screen
        name="ScanTicket"
        component={isGuest ? SignInRequiredScreen : ScanTicketScreen}
        options={{ title: 'Scan tickets' }}
      />
      <Stack.Screen
        name="Listings"
        component={isGuest ? SignInRequiredScreen : ListingsScreen}
        options={{ title: 'Homes & Spaces' }}
      />
      <Stack.Screen
        name="ListingDetail"
        component={isGuest ? SignInRequiredScreen : ListingDetailScreen}
        options={{ title: 'Listing' }}
      />
      <Stack.Screen
        name="ListingForm"
        component={isGuest ? SignInRequiredScreen : ListingFormScreen}
        options={{ title: 'List a place' }}
      />
      <Stack.Screen
        name="Notifications"
        component={isGuest ? SignInRequiredScreen : NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
      <Stack.Screen
        name="Communities"
        component={isGuest ? SignInRequiredScreen : CommunitiesScreen}
        options={{ title: 'Communities' }}
      />
      <Stack.Screen
        name="CommunityDetail"
        component={isGuest ? SignInRequiredScreen : CommunityDetailScreen}
        options={{ title: 'Community' }}
      />
      <Stack.Screen
        name="CreatePost"
        component={isGuest ? SignInRequiredScreen : CreatePostScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="VendorDetails"
        component={VendorDetailsScreen}
        options={{ title: 'Vendor Details' }}
      />
      <Stack.Screen
        name="Chat"
        component={isGuest ? SignInRequiredScreen : ChatScreen}
        options={{ title: 'Chat' }}
      />
      <Stack.Screen
        name="UserProfileView"
        component={UserProfileViewScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="WriteReview"
        component={isGuest ? SignInRequiredScreen : WriteReviewScreen}
        options={{ title: 'Write a Review' }}
      />
      <Stack.Screen
        name="Cart"
        component={isGuest ? SignInRequiredScreen : CartScreen}
        options={{ title: 'Saved Cart' }}
      />
      <Stack.Screen
        name="CallScreen"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Call"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
    </Stack.Navigator>
  );
}

// Client Profile Stack (for navigating to GetVerified from profile)
function ClientProfileStack() {
  const isGuest = useAuthStore(s => s.isGuest);
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
      }}
    >
      <Stack.Screen
        name="ClientProfileMain"
        component={ClientProfileScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Notifications"
        component={isGuest ? SignInRequiredScreen : NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
      <Stack.Screen
        name="GetVerified"
        component={VendorVerificationScreen}
        options={{ title: 'Get Verified' }}
      />
      <Stack.Screen
        name="CallScreen"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Call"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
    </Stack.Navigator>
  );
}

// Admin's own profile: photo, name, password, theme and shortcuts to the admin tools
function AdminProfileStack() {
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
      }}
    >
      <Stack.Screen name="AdminProfileMain" component={ClientProfileScreen} options={{ headerShown: false }} />
      <Stack.Screen name="Notifications" component={NotificationsScreen} options={{ title: 'Notifications' }} />
    </Stack.Navigator>
  );
}

// Favorites tab (client)
function FavoritesStack() {
  const isGuest = useAuthStore(s => s.isGuest);
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
      }}
    >
      <Stack.Screen
        name="FavoritesMain"
        component={FavoritesScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Notifications"
        component={isGuest ? SignInRequiredScreen : NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
    </Stack.Navigator>
  );
}

// Reviews tab (vendor)
function VendorReviewsStack() {
  const isGuest = useAuthStore(s => s.isGuest);
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
      }}
    >
      <Stack.Screen
        name="VendorReviewsMain"
        component={VendorReviewsScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Notifications"
        component={isGuest ? SignInRequiredScreen : NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
    </Stack.Navigator>
  );
}

// Client Tabs
function ClientTabs() {
  const isGuest = useAuthStore(s => s.isGuest);
  const { theme, colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuthStore();
  const unreadCount = useChatStore(s => s.unreadCount);

  const bottomInset = insets.bottom > 0 ? insets.bottom : (Platform.OS === 'ios' ? 12 : 8);
  const barHeight = Platform.OS === 'ios'
    ? (insets.bottom > 0 ? 60 + insets.bottom : 68)
    : 66 + (insets.bottom > 0 ? insets.bottom : 0);

  // Unread badge comes from the app-wide live chat subscription (see MainApp)

  return (
    <Tab.Navigator
      initialRouteName="Explore"
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: hideTabBar(route) ? { display: 'none' } : {
          borderTopColor: colors.border,
          backgroundColor: colors.surface,
          paddingBottom: bottomInset,
          paddingTop: 8,
          height: barHeight,
          elevation: 8,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.06,
          shadowRadius: 4,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
          justifyContent: 'center',
          alignItems: 'center',
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          marginTop: 2,
        },
        tabBarIconStyle: {
          width: 44,
          height: 30,
        },
        tabBarIcon: ({ focused }) => {
          let iconName: any = 'ellipse';
          if (route.name === 'Home') iconName = focused ? 'compass' : 'compass-outline';
          else if (route.name === 'Explore') iconName = focused ? 'sparkles' : 'sparkles-outline';
          else if (route.name === 'Favorites') iconName = focused ? 'heart' : 'heart-outline';
          else if (route.name === 'Messages') iconName = focused ? 'chatbubble' : 'chatbubble-outline';
          else if (route.name === 'Profile') iconName = focused ? 'person' : 'person-outline';

          const iconColor = focused
            ? (theme === 'dark' ? '#000000' : '#FFFFFF')
            : colors.primary;

          return (
            <View
              style={{
                width: 42,
                height: 28,
                borderRadius: 14,
                backgroundColor: focused ? colors.primary : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name={iconName} size={20} color={iconColor} />
            </View>
          );
        },
      })}
    >
      <Tab.Screen
        name="Home"
        component={HomeStack}
        options={{
          tabBarLabel: 'Discover',
        }}
      />
      <Tab.Screen
        name="Explore"
        component={ExploreStack}
        options={{
          tabBarLabel: 'Explore',
        }}
      />
      <Tab.Screen
        name="Favorites"
        component={isGuest ? SignInRequiredScreen : FavoritesStack}
        options={{
          tabBarLabel: 'Favorites',
        }}
      />
      <Tab.Screen
        name="Messages"
        component={isGuest ? SignInRequiredScreen : ClientMessagesStack}
        options={{
          tabBarLabel: 'Messages',
          tabBarBadge: unreadCount > 0 ? unreadCount : undefined,
          tabBarBadgeStyle: {
            backgroundColor: colors.primary,
            fontSize: 10,
          },
        }}
      />
      <Tab.Screen
        name="Profile"
        component={isGuest ? SignInRequiredScreen : ClientProfileStack}
        options={{
          headerShown: false,
          tabBarLabel: 'Profile',
        }}
      />
    </Tab.Navigator>
  );
}

// Client Messages Stack (for navigating from Messages tab to Chat)
function ClientMessagesStack() {
  const isGuest = useAuthStore(s => s.isGuest);
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
      }}
    >
      <Stack.Screen
        name="ConversationsList"
        component={ConversationsScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Notifications"
        component={isGuest ? SignInRequiredScreen : NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
      <Stack.Screen
        name="Chat"
        component={isGuest ? SignInRequiredScreen : ChatScreen}
        options={{ title: 'Chat' }}
        // Each conversation is its own screen, so opening another chat doesn't overwrite this one
        getId={({ params }: any) => params?.conversationId || params?.otherUserId || params?.receiverId}
      />
      <Stack.Screen
        name="UserProfileView"
        component={UserProfileViewScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="VendorDetails"
        component={VendorDetailsScreen}
        options={{ title: 'Vendor Details' }}
      />
      <Stack.Screen
        name="Listings"
        component={isGuest ? SignInRequiredScreen : ListingsScreen}
        options={{ title: 'Homes & Spaces' }}
      />
      <Stack.Screen
        name="ListingDetail"
        component={isGuest ? SignInRequiredScreen : ListingDetailScreen}
        options={{ title: 'Listing' }}
      />
      <Stack.Screen
        name="Cart"
        component={isGuest ? SignInRequiredScreen : CartScreen}
        options={{ title: 'Saved Cart' }}
      />
      <Stack.Screen
        name="CallScreen"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Call"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
    </Stack.Navigator>
  );
}

// Vendor Messages Stack (includes Chat screen)
function VendorMessagesStack() {
  const isGuest = useAuthStore(s => s.isGuest);
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
      }}
    >
      <Stack.Screen
        name="ConversationsList"
        component={ConversationsScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Notifications"
        component={isGuest ? SignInRequiredScreen : NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
      <Stack.Screen
        name="Chat"
        component={isGuest ? SignInRequiredScreen : ChatScreen}
        options={{ title: 'Chat' }}
        // Each conversation is its own screen, so opening another chat doesn't overwrite this one
        getId={({ params }: any) => params?.conversationId || params?.otherUserId || params?.receiverId}
      />
      <Stack.Screen
        name="UserProfileView"
        component={UserProfileViewScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="VendorDetails"
        component={VendorDetailsScreen}
        options={{ title: 'Vendor Details' }}
      />
      <Stack.Screen
        name="Listings"
        component={isGuest ? SignInRequiredScreen : ListingsScreen}
        options={{ title: 'Homes & Spaces' }}
      />
      <Stack.Screen
        name="ListingDetail"
        component={isGuest ? SignInRequiredScreen : ListingDetailScreen}
        options={{ title: 'Listing' }}
      />
      <Stack.Screen
        name="Cart"
        component={isGuest ? SignInRequiredScreen : CartScreen}
        options={{ title: 'Saved Cart' }}
      />
      <Stack.Screen
        name="CallScreen"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Call"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
    </Stack.Navigator>
  );
}

// Vendor Profile Stack (to allow navigating to CreatePost, Cart, CallScreen, etc.)
function VendorProfileStack() {
  const isGuest = useAuthStore(s => s.isGuest);
  const { colors } = useTheme();
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
      }}
    >
      <Stack.Screen
        name="VendorProfileMain"
        component={VendorProfileScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="MyListings"
        component={isGuest ? SignInRequiredScreen : MyListingsScreen}
        options={{ title: 'My listings' }}
      />
      <Stack.Screen
        name="ListingDetail"
        component={isGuest ? SignInRequiredScreen : ListingDetailScreen}
        options={{ title: 'Listing' }}
      />
      <Stack.Screen
        name="ListingForm"
        component={isGuest ? SignInRequiredScreen : ListingFormScreen}
        options={{ title: 'List a place' }}
      />
      <Stack.Screen
        name="Notifications"
        component={isGuest ? SignInRequiredScreen : NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
      <Stack.Screen
        name="CreatePost"
        component={isGuest ? SignInRequiredScreen : CreatePostScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Cart"
        component={isGuest ? SignInRequiredScreen : CartScreen}
        options={{ title: 'Saved Cart' }}
      />
      <Stack.Screen
        name="CallScreen"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Call"
        component={isGuest ? SignInRequiredScreen : CallScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="UserProfileView"
        component={UserProfileViewScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="GetVerified"
        component={VendorVerificationScreen}
        options={{ title: 'Get Verified' }}
      />
    </Stack.Navigator>
  );
}

// Vendor Tabs
function VendorTabs() {
  const { theme, colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuthStore();
  const unreadCount = useChatStore(s => s.unreadCount);

  const bottomInset = insets.bottom > 0 ? insets.bottom : (Platform.OS === 'ios' ? 12 : 8);
  const barHeight = Platform.OS === 'ios'
    ? (insets.bottom > 0 ? 60 + insets.bottom : 68)
    : 66 + (insets.bottom > 0 ? insets.bottom : 0);

  // Unread badge comes from the app-wide live chat subscription (see MainApp)

  return (
    <Tab.Navigator
      initialRouteName="Explore"
      screenOptions={({ route }) => ({
        headerShown: true,
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: hideTabBar(route) ? { display: 'none' } : {
          borderTopColor: colors.border,
          backgroundColor: colors.surface,
          paddingBottom: bottomInset,
          paddingTop: 8,
          height: barHeight,
          elevation: 8,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.06,
          shadowRadius: 4,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
          justifyContent: 'center',
          alignItems: 'center',
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          marginTop: 2,
        },
        tabBarIconStyle: {
          width: 44,
          height: 30,
        },
        tabBarIcon: ({ focused }) => {
          let iconName: any = 'ellipse';
          if (route.name === 'Profile') iconName = focused ? 'person' : 'person-outline';
          else if (route.name === 'Explore') iconName = focused ? 'sparkles' : 'sparkles-outline';
          else if (route.name === 'Reviews') iconName = focused ? 'star' : 'star-outline';
          else if (route.name === 'Messages') iconName = focused ? 'chatbubble' : 'chatbubble-outline';

          const iconColor = focused
            ? (theme === 'dark' ? '#000000' : '#FFFFFF')
            : colors.primary;

          return (
            <View
              style={{
                width: 42,
                height: 28,
                borderRadius: 14,
                backgroundColor: focused ? colors.primary : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name={iconName} size={20} color={iconColor} />
            </View>
          );
        },
      })}
    >
      <Tab.Screen
        name="Profile"
        component={VendorProfileStack}
        options={{
          headerShown: false,
          tabBarLabel: 'Profile',
        }}
      />
      <Tab.Screen
        name="Explore"
        component={ExploreStack}
        options={{
          headerShown: false,
          tabBarLabel: 'Explore',
        }}
      />
      <Tab.Screen
        name="Reviews"
        component={VendorReviewsStack}
        options={{
          headerShown: false,
          tabBarLabel: 'Reviews',
        }}
      />
      <Tab.Screen
        name="Messages"
        component={VendorMessagesStack}
        options={{
          headerShown: false,
          tabBarLabel: 'Messages',
          tabBarBadge: unreadCount > 0 ? unreadCount : undefined,
          tabBarBadgeStyle: {
            backgroundColor: colors.primary,
            fontSize: 10,
          },
        }}
      />
    </Tab.Navigator>
  );
}

// Admin Dashboard Stack (includes Chat and Profile view for Support Queue)
function AdminDashboardStack({ route }: any) {
  const isGuest = useAuthStore(s => s.isGuest);
  const { colors } = useTheme();
  // Admin website menu: each section opens this stack at its own screen
  const start = route?.params?.start || 'AdminDashboardMain';
  return (
    <Stack.Navigator
      initialRouteName={start}
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerTintColor: colors.textInverse,
      }}
    >
      <Stack.Screen
        name="AdminDashboardMain"
        component={AdminDashboardScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="Events"
        component={EventsScreen}
        options={{ title: 'Events' }}
      />
      <Stack.Screen
        name="Jobs"
        component={JobsScreen}
        options={{ title: 'Jobs' }}
      />
      <Stack.Screen
        name="JobDetail"
        component={JobDetailScreen}
        options={{ title: 'Job' }}
      />
      <Stack.Screen
        name="JobForm"
        component={isGuest ? SignInRequiredScreen : JobFormScreen}
        options={({ route }: any) => ({ title: route?.params?.job ? 'Edit job' : 'Post a job' })}
      />
      <Stack.Screen
        name="EventDetail"
        component={EventDetailScreen}
        options={{ title: 'Event' }}
      />
      <Stack.Screen
        name="EventForm"
        component={isGuest ? SignInRequiredScreen : EventFormScreen}
        options={{ title: 'Create an event' }}
      />
      <Stack.Screen
        name="MyTickets"
        component={isGuest ? SignInRequiredScreen : MyTicketsScreen}
        options={{ title: 'My tickets' }}
      />
      <Stack.Screen
        name="MyEvents"
        component={isGuest ? SignInRequiredScreen : MyEventsScreen}
        options={{ title: 'My events' }}
      />
      <Stack.Screen
        name="EventManage"
        component={isGuest ? SignInRequiredScreen : EventManageScreen}
        options={{ title: 'Manage event' }}
      />
      <Stack.Screen
        name="ScanTicket"
        component={isGuest ? SignInRequiredScreen : ScanTicketScreen}
        options={{ title: 'Scan tickets' }}
      />
      <Stack.Screen
        name="AdminEvents"
        component={isGuest ? SignInRequiredScreen : AdminEventsScreen}
        options={{ title: 'Events' }}
      />
      <Stack.Screen
        name="Notifications"
        component={isGuest ? SignInRequiredScreen : NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
      <Stack.Screen
        name="AdminPromotions"
        component={isGuest ? SignInRequiredScreen : AdminPromotionsScreen}
        options={{ title: 'Promotions' }}
      />
      <Stack.Screen
        name="AdminAnnouncements"
        component={isGuest ? SignInRequiredScreen : AdminAnnouncementsScreen}
        options={{ title: 'Announcements' }}
      />
      <Stack.Screen
        name="Communities"
        component={isGuest ? SignInRequiredScreen : CommunitiesScreen}
        options={{ title: 'Communities' }}
      />
      <Stack.Screen
        name="CommunityDetail"
        component={isGuest ? SignInRequiredScreen : CommunityDetailScreen}
        options={{ title: 'Community' }}
      />
      <Stack.Screen
        name="Chat"
        component={isGuest ? SignInRequiredScreen : ChatScreen}
        options={{ title: 'Chat' }}
        // Each conversation is its own screen, so opening another chat doesn't overwrite this one
        getId={({ params }: any) => params?.conversationId || params?.otherUserId || params?.receiverId}
      />
      <Stack.Screen
        name="UserProfileView"
        component={UserProfileViewScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="VendorDetails"
        component={VendorDetailsScreen}
        options={{ title: 'Vendor Details' }}
      />
      <Stack.Screen
        name="Listings"
        component={isGuest ? SignInRequiredScreen : ListingsScreen}
        options={{ title: 'Homes & Spaces' }}
      />
      <Stack.Screen
        name="ListingDetail"
        component={isGuest ? SignInRequiredScreen : ListingDetailScreen}
        options={{ title: 'Listing' }}
      />
    </Stack.Navigator>
  );
}

// Admin Tabs
function AdminTabs() {
  const { theme, colors } = useTheme();
  const insets = useSafeAreaInsets();

  const bottomInset = insets.bottom > 0 ? insets.bottom : (Platform.OS === 'ios' ? 12 : 8);
  const barHeight = Platform.OS === 'ios'
    ? (insets.bottom > 0 ? 60 + insets.bottom : 68)
    : 66 + (insets.bottom > 0 ? insets.bottom : 0);

  // Admin website: a menu down the left side with every admin section
  const side = IS_ADMIN_SITE;

  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        ...(side ? {
          tabBarPosition: 'left' as const,
          tabBarLabelPosition: 'beside-icon' as const,
          tabBarStyle: { width: 240, backgroundColor: colors.surface, borderRightColor: colors.border, paddingTop: 20 },
          tabBarItemStyle: { height: 48, justifyContent: 'flex-start', paddingHorizontal: 14, borderRadius: 12, marginHorizontal: 8, marginVertical: 2 },
          tabBarLabelStyle: { fontSize: 14, fontWeight: '600', marginLeft: 12 },
          tabBarActiveBackgroundColor: colors.surfaceLight,
        } : {}),
        ...(side ? {} : {
        tabBarStyle: hideTabBar(route) ? { display: 'none' } : {
          borderTopColor: colors.border,
          backgroundColor: colors.surface,
          paddingBottom: bottomInset,
          paddingTop: 8,
          height: barHeight,
          elevation: 8,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.06,
          shadowRadius: 4,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
          justifyContent: 'center',
          alignItems: 'center',
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          marginTop: 2,
        },
        tabBarIconStyle: {
          width: 44,
          height: 30,
        },
        }),
        tabBarIcon: ({ focused }) => {
          let iconName: any = 'ellipse';
          if (route.name === 'Dashboard') iconName = focused ? 'bar-chart' : 'bar-chart-outline';
          else if (route.name === 'Discover') iconName = focused ? 'compass' : 'compass-outline';
          else if (route.name === 'Users') iconName = focused ? 'people' : 'people-outline';
          else if (route.name === 'PromotionsTab') iconName = focused ? 'megaphone' : 'megaphone-outline';
          else if (route.name === 'AnnouncementsTab') iconName = focused ? 'notifications' : 'notifications-outline';
          else if (route.name === 'EventsTab') iconName = focused ? 'calendar' : 'calendar-outline';
          else if (route.name === 'CommunitiesTab') iconName = focused ? 'people-circle' : 'people-circle-outline';
          else if (route.name === 'AdminProfile') iconName = focused ? 'person-circle' : 'person-circle-outline';

          const iconColor = focused
            ? (theme === 'dark' ? '#000000' : '#FFFFFF')
            : colors.primary;

          return (
            <View
              style={{
                width: 42,
                height: 28,
                borderRadius: 14,
                backgroundColor: focused ? colors.primary : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name={iconName} size={20} color={iconColor} />
            </View>
          );
        },
      })}
    >
      <Tab.Screen
        name="Dashboard"
        component={AdminDashboardStack}
        options={{
          tabBarLabel: 'Dashboard',
        }}
      />
      {side ? (
        <>
          <Tab.Screen name="Users" component={UserManagementScreen} options={{ tabBarLabel: 'Users' }} />
          <Tab.Screen name="PromotionsTab" component={AdminDashboardStack} initialParams={{ start: 'AdminPromotions' }} options={{ tabBarLabel: 'Promotions & push' }} />
          <Tab.Screen name="AnnouncementsTab" component={AdminDashboardStack} initialParams={{ start: 'AdminAnnouncements' }} options={{ tabBarLabel: 'Announcements' }} />
          <Tab.Screen name="EventsTab" component={AdminDashboardStack} initialParams={{ start: 'AdminEvents' }} options={{ tabBarLabel: 'Events' }} />
          <Tab.Screen name="CommunitiesTab" component={AdminDashboardStack} initialParams={{ start: 'Communities' }} options={{ tabBarLabel: 'Communities' }} />
          <Tab.Screen name="Discover" component={HomeStack} options={{ tabBarLabel: 'Discover vendors' }} />
          <Tab.Screen name="AdminProfile" component={AdminProfileStack} options={{ tabBarLabel: 'My profile' }} />
        </>
      ) : (
        <>
          <Tab.Screen
            name="Discover"
            component={HomeStack}
            options={{
              tabBarLabel: 'Discover Vendors',
            }}
          />
          <Tab.Screen
            name="Users"
            component={UserManagementScreen}
            options={{
              tabBarLabel: 'Users',
            }}
          />
          <Tab.Screen
            name="AdminProfile"
            component={AdminProfileStack}
            options={{
              tabBarLabel: 'Profile',
            }}
          />
        </>
      )}
    </Tab.Navigator>
  );
}

function MainApp() {
  const { colors } = useTheme();
  const { user, setUser, setUserRole, setRealRole, realRole, setLoading, isLoading, isAuthenticated, userRole, isGuest } = useAuthStore();
  const { checkForIncomingCall } = useCallStore();
  const [initializing, setInitializing] = useState(true);

  // Incoming calls arrive instantly through a live listener. If it can't be used, fall back to
  // checking every 5 seconds — but only while the app is in the foreground.
  const setIncomingCall = useCallStore(s => s.setIncomingCall);
  useEffect(() => {
    if (!user?.uid) return;
    const uid = user.uid;
    let fallback: ReturnType<typeof setInterval> | null = null;
    let appState = AppState.currentState;

    const unsubscribe = subscribeToIncomingCalls(
      uid,
      (call) => {
        // Don't interrupt a call that's already connected
        const current = useCallStore.getState().currentCall;
        if (current && current.status === 'connected') return;
        setIncomingCall(call);
      },
      () => {
        if (!fallback) {
          fallback = setInterval(() => {
            if (appState === 'active') checkForIncomingCall(uid);
          }, 5000);
        }
      },
    );
    const sub = AppState.addEventListener('change', (next) => { appState = next; });

    return () => {
      unsubscribe();
      sub.remove();
      if (fallback) clearInterval(fallback);
    };
  }, [user?.uid]);

  // Tapping a notification: open the conversation. (A call notification just opens the app —
  // the live incoming-call listener then shows the ringing call.)
  useEffect(() => {
    if (!user?.uid) return;
    return addNotificationListeners((target) => {
      const go = (fn: () => void) => {
        const run = () => (navigationRef.isReady() ? fn() : setTimeout(run, 300));
        run();
      };
      const role = useAuthStore.getState().userRole;
      const nav: any = navigationRef;
      if (target.type === 'message' && target.conversationId) {
        go(() => nav.navigate('Messages', {
          screen: 'Chat',
          params: { conversationId: target.conversationId, otherUserId: target.senderId },
          initial: false,
        }));
      } else if ((target.type === 'mention' || target.type === 'reply' || target.type === 'repost') && target.postId && role !== 'admin') {
        // "X mentioned you" / "X replied to your comment": open the post's comments
        go(() => nav.navigate('Explore', { screen: 'ExploreMain', params: { openPostId: target.postId } }));
      } else if (target.type === 'event' && target.eventId) {
        // Event reminders, announcements, review results
        go(() => nav.navigate(role === 'admin' ? 'Dashboard' : 'Explore', { screen: 'EventDetail', params: { eventId: target.eventId }, initial: false }));
      } else if (target.type === 'job' && target.jobId) {
        // "New job near you" / "X is interested in your job" / "Your job was removed"
        go(() => nav.navigate(role === 'admin' ? 'Dashboard' : 'Explore', { screen: 'JobDetail', params: { jobId: target.jobId }, initial: false }));
      } else if (target.type === 'admin' && role === 'admin' && target.screen) {
        // "New promotion request" / "New event to review": open that admin screen and tab
        go(() => nav.navigate('Dashboard', { screen: target.screen, params: { tab: target.tab }, initial: false }));
      } else if (target.type === 'consent') {
        // A teenager asked for consent (open the approval window) or an answer came back
        if (target.requestId) useConsentStore.getState().openParent();
        else useConsentStore.getState().load();
      } else if (target.type === 'promotion' && target.linkId) {
        // A promotional push: open the store or event it is about
        const hub = role === 'admin' ? 'Dashboard' : 'Explore';
        if (target.linkKind === 'vendor') go(() => nav.navigate(hub, { screen: 'VendorDetails', params: { vendorId: target.linkId }, initial: false }));
        else if (target.linkKind === 'event') go(() => nav.navigate(hub, { screen: 'EventDetail', params: { eventId: target.linkId }, initial: false }));
      } else if (target.type === 'review' && target.vendorId && role !== 'vendor') {
        // "Business replied to your review"
        const params = { vendorId: target.vendorId, initialTab: 'reviews' };
        go(() => nav.navigate(role === 'admin' ? 'Dashboard' : 'Explore', { screen: 'VendorDetails', params, initial: false }));
      }
    });
  }, [user?.uid]);

  // One real-time chat subscription for the whole app (inbox, unread badge, chat screens)
  const startChats = useChatStore(s => s.start);
  const stopChats = useChatStore(s => s.stop);
  useEffect(() => {
    if (user?.uid) startChats(user.uid);
    else stopChats();
  }, [user?.uid]);

  // Notifications bell: unread count for the signed-in user
  const startNotifications = useNotificationStore(s => s.start);
  const stopNotifications = useNotificationStore(s => s.stop);
  useEffect(() => {
    if (user?.uid && !isGuest) startNotifications();
    else stopNotifications();
    return () => stopNotifications();
  }, [user?.uid, isGuest]);
  useEffect(() => onNotificationReceived(() => useNotificationStore.getState().refresh()), []);

  // Initialize themed alert patch safely inside component lifecycle
  useEffect(() => {
    try {
      initGlobalAlertPatch();
    } catch (e) {
      console.warn('initGlobalAlertPatch failed:', e);
    }
  }, []);

  // 'connecting' while waiting for the server, 'offline' when it couldn't be reached
  const [connection, setConnection] = useState<'ok' | 'connecting' | 'offline'>('ok');
  const [retryKey, setRetryKey] = useState(0);
  // Signed in but hasn't agreed to the current Terms and Privacy Policy
  const [needsTerms, setNeedsTerms] = useState(false);
  // Account made after the 13+ rule without a date of birth yet: the agreement screen asks for it
  const [askBirthDate, setAskBirthDate] = useState(false);

  const applyProfile = (firebaseUser: any, dbUser: any) => {
    setRealRole(dbUser?.role === 'admin' || dbUser?.role === 'vendor' ? dbUser.role : 'client');
    const resolvedPhoto = dbUser?.profileImage || dbUser?.businessImage || firebaseUser.photoURL || '';
    const resolvedName = dbUser?.fullName || dbUser?.businessName || firebaseUser.displayName || '';
    setUser({
      ...firebaseUser,
      uid: firebaseUser.uid,
      displayName: resolvedName || firebaseUser.displayName,
      photoURL: resolvedPhoto || firebaseUser.photoURL,
    } as any);
  };

  const signOutLocally = async (uid?: string) => {
    if (uid) await clearCachedProfile(uid);
    await auth.signOut().catch(() => {});
    setUser(null);
    setUserRole(null);
    setRealRole(null);
  };

  // Admin website: log out after a while with no activity
  useEffect(() => {
    if (!IS_ADMIN_SITE || !isAuthenticated) return;
    const w: any = globalThis as any;
    if (!w.addEventListener) return;
    let timer: any;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        signOutLocally(auth.currentUser?.uid);
        Alert.alert('Logged out', `You were logged out after ${ADMIN_IDLE_MINUTES} minutes without activity.`);
      }, ADMIN_IDLE_MINUTES * 60 * 1000);
    };
    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'wheel'];
    events.forEach(e => w.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach(e => w.removeEventListener(e, reset));
    };
  }, [isAuthenticated]);

  // Listen for Firebase auth state changes
  useEffect(() => {
    let cancelled = false;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setNeedsTerms(false);
        useConsentStore.getState().clear();
        setUser(null);
        setUserRole(null);
        setRealRole(null);
        setConnection('ok');
        setLoading(false);
        setInitializing(false);
        return;
      }

      // 1. Instant start from the profile cached on this device (if any)
      const cached = await getCachedProfile(firebaseUser.uid);
      if (cached && !cancelled && (!IS_ADMIN_SITE || cached.role === 'admin')) {
        applyProfile(firebaseUser, cached);
        setLoading(false);
        setInitializing(false);
      }

      // 2. Fresh profile from the server, retrying patiently through slow networks / wake-up
      setConnection('connecting');
      const result = await fetchProfileWithRetry(firebaseUser.uid);
      if (cancelled) return;

      if (result.status === 'ok' && IS_ADMIN_SITE && result.user?.role !== 'admin') {
        // The admin website is for admin accounts only
        Alert.alert('Admins only', 'This website is for Pointer administrators. Please use the Pointer app.');
        await signOutLocally(firebaseUser.uid);
        setConnection('ok');
      } else if (result.status === 'ok') {
        applyProfile(firebaseUser, result.user);
        setConnection('ok');
        const missingBirthDate = needsBirthDate(result.user);
        setAskBirthDate(missingBirthDate);
        if (missingBirthDate) {
          takeAgreedAtSignUp();
          setNeedsTerms(true);
        } else if (needsTermsAgreement(result.user)) {
          // Ticked the box on the sign-up screen and then used Google: record it, don't ask again
          if (takeAgreedAtSignUp()) authAPI.acceptTerms().catch(() => setNeedsTerms(true));
          else setNeedsTerms(true);
        } else {
          setNeedsTerms(false);
        }
        // Age and parent/guardian consent (13–17: chats, calls, location)
        useConsentStore.getState().load();
        registerForPushNotifications()
          .then(token => { if (token) return savePushToken(firebaseUser.uid, token); })
          .catch(() => {});
      } else if (result.status === 'suspended') {
        Alert.alert(
          'Account Suspended',
          result.message || 'Your account has been suspended by an administrator. Please contact Pointer support for assistance.'
        );
        await signOutLocally(firebaseUser.uid);
        setConnection('ok');
      } else if (result.status === 'not-found') {
        await signOutLocally(firebaseUser.uid);
        setConnection('ok');
      } else {
        // Couldn't reach the server: keep the user signed in and offer a retry
        setConnection('offline');
      }
      setLoading(false);
      setInitializing(false);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [retryKey]);

  // Hide native splash screen once initial load finishes
  useEffect(() => {
    if (!initializing) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [initializing]);

  if (initializing) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background, padding: 24 }}>
        <ActivityIndicator size="large" color={colors.primary} />
        {connection === 'connecting' ? (
          <Text style={{ marginTop: 16, color: colors.textSecondary, textAlign: 'center' }}>
            Connecting to Pointer… this can take up to a minute.
          </Text>
        ) : null}
      </View>
    );
  }

  // Signed in, never loaded a profile on this device, and the server can't be reached
  if (connection === 'offline' && !isAuthenticated && auth.currentUser) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background, padding: 24 }}>
        <Ionicons name="cloud-offline-outline" size={56} color={colors.textSecondary} />
        <Text style={{ marginTop: 16, fontSize: 18, fontWeight: '700', color: colors.textPrimary, textAlign: 'center' }}>
          Can't reach Pointer
        </Text>
        <Text style={{ marginTop: 8, color: colors.textSecondary, textAlign: 'center' }}>
          Check your internet connection and try again.
        </Text>
        <TouchableOpacity
          onPress={() => { setConnection('connecting'); setInitializing(true); setRetryKey(k => k + 1); }}
          accessibilityRole="button"
          style={{ marginTop: 24, backgroundColor: colors.primary, paddingVertical: 12, paddingHorizontal: 32, borderRadius: 10 }}
        >
          <Text style={{ color: colors.textInverse, fontWeight: '700' }}>Retry</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => signOutLocally(auth.currentUser?.uid)} style={{ marginTop: 16, padding: 8 }}>
          <Text style={{ color: colors.textSecondary }}>Sign out</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <AppFrame offline={connection === 'offline'} onRetry={() => setRetryKey(k => k + 1)}>
        <NavigationContainer ref={navigationRef}>
          {IS_ADMIN_SITE ? (
            isAuthenticated ? <AdminTabs /> : <AuthStack />
          ) : !isAuthenticated ? (
            isGuest ? <ClientTabs /> : <AuthStack />
          ) : userRole === 'admin' ? (
            <AdminTabs />
          ) : userRole === 'vendor' ? (
            <VendorTabs />
          ) : (
            <ClientTabs />
          )}
          {/* The call window: full screen or floating, above every screen */}
          {isAuthenticated && <CallLayer />}
          <IncomingCallModal navigation={navigationRef} />
          <ThemedAlertModal />
          <UploadBanner />
          <ToastHost />
          <TermsGate
            visible={needsTerms && isAuthenticated}
            askBirthDate={askBirthDate}
            onAgreed={() => { setNeedsTerms(false); setAskBirthDate(false); useConsentStore.getState().load(); }}
            onLogOut={() => { setNeedsTerms(false); setAskBirthDate(false); signOutLocally(auth.currentUser?.uid); }}
          />
          <ConsentPromptModal />
          <ParentRequestsModal />
          <AnnouncementGate
            enabled={(isAuthenticated || isGuest) && !needsTerms}
            userKey={`${user?.uid || 'guest'}:${realRole || ''}`}
          />
        </NavigationContainer>
    </AppFrame>
  );
}

/**
 * Lays the app out around the device's safe areas:
 * - pads left/right for camera cut-outs and rounded corners (landscape, foldables, tablets)
 * - a top banner (offline / admin preview) takes the status-bar space itself, and the screens
 *   below it are told the top inset is already covered, so there is no double gap
 */
function AppFrame({ offline, onRetry, children }: { offline: boolean; onRetry: () => void; children: React.ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const realRole = useAuthStore(s => s.realRole);
  const userRole = useAuthStore(s => s.userRole);
  const adminPreview = realRole === 'admin' && !!userRole && userRole !== 'admin';
  const hasBanner = offline || adminPreview;

  const childInsets = useMemo(
    () => ({ top: hasBanner ? 0 : insets.top, bottom: insets.bottom, left: 0, right: 0 }),
    [hasBanner, insets.top, insets.bottom]
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.background, paddingLeft: insets.left, paddingRight: insets.right }}>
      {hasBanner ? (
        <View style={{ paddingTop: insets.top, backgroundColor: offline ? '#B45309' : '#1A1814' }}>
          {offline ? (
            <TouchableOpacity
              onPress={onRetry}
              accessibilityRole="button"
              style={{ backgroundColor: '#B45309', paddingVertical: 6, paddingHorizontal: 12 }}
            >
              <Text style={{ color: '#FFFFFF', textAlign: 'center', fontSize: 13 }}>
                You're offline — showing saved data. Tap to retry.
              </Text>
            </TouchableOpacity>
          ) : null}
          <AdminPreviewBanner />
        </View>
      ) : null}
      <SafeAreaInsetsContext.Provider value={childInsets}>
        {children}
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('RootErrorBoundary caught an error:', error, errorInfo);
    // Report to Sentry (does nothing when crash reporting isn't configured)
    try { Sentry.captureException(error, { extra: { componentStack: errorInfo?.componentStack } }); } catch (_) {}
  }

  handleRestart = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: '#FAF8F5' }}>
          <Text style={{ fontSize: 28, fontWeight: 'bold', color: '#B28A45', marginBottom: 12 }}>
            Pointer
          </Text>
          <Text style={{ fontSize: 16, fontWeight: '600', color: '#1A1A1A', marginBottom: 8, textAlign: 'center' }}>
            Application Error
          </Text>
          <Text style={{ fontSize: 13, color: '#666666', marginBottom: 20, textAlign: 'center' }}>
            {this.state.error?.message || 'An unexpected issue occurred while starting the app.'}
          </Text>
          <TouchableOpacity
            onPress={this.handleRestart}
            activeOpacity={0.8}
            style={{
              backgroundColor: '#B28A45',
              paddingVertical: 12,
              paddingHorizontal: 28,
              borderRadius: 8,
            }}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 }}>Restart App</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  useFonts({ Montserrat_900Black });
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <RootErrorBoundary>
          <ThemeProvider>
            <MainApp />
          </ThemeProvider>
        </RootErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

