import React, { useRef } from 'react';
import { View, PanResponder, StyleSheet, StyleProp, ViewStyle } from 'react-native';

/**
 * Swiping sideways moves between Explore's side-by-side pages only:
 *
 *     Explore feed  <->  Showcase  <->  Homes  <->  Events
 *
 * Swiping never changes the bottom tab: on Discover it fought the map and the vendor
 * cards' Call/Message swipe, on Messages the category row, on profiles the post grid.
 * It is also off while a map is on screen (pass disableSwipe), so moving the map
 * never jumps to another page.
 *
 * Homes, Events and Jobs are separate screens in the Explore stack; they only swipe when
 * they were opened from Explore (not from Discover, Messages or a profile).
 */
export type ExplorePage = 'feed' | 'reels' | 'homes' | 'events' | 'jobs';

interface TabSwipeHandlerProps {
    /** Only 'Explore' swipes; any other value just renders the children. */
    currentTab: string;
    navigation: any;
    /** Which Explore page this is (feed and Showcase live in one screen). */
    activeSubTab?: ExplorePage;
    onSubTabChange?: (tab: 'feed' | 'reels') => void;
    children: React.ReactNode;
    style?: StyleProp<ViewStyle>;
    disableSwipe?: boolean;
}

const ORDER: ExplorePage[] = ['feed', 'reels', 'homes', 'events', 'jobs'];
const SCREEN: Record<'homes' | 'events' | 'jobs', string> = { homes: 'Listings', events: 'Events', jobs: 'Jobs' };

/** True when this screen sits in the Explore stack (ExploreMain is below it). */
function inExploreStack(navigation: any): boolean {
    try {
        const routes = navigation.getState?.()?.routes || [];
        return routes.some((r: any) => r.name === 'ExploreMain');
    } catch {
        return false;
    }
}

function goToPage(navigation: any, from: ExplorePage, to: ExplorePage, onSubTabChange?: (t: 'feed' | 'reels') => void) {
    // Inside the Explore screen: feed <-> Showcase is just a page switch
    if ((from === 'feed' || from === 'reels') && (to === 'feed' || to === 'reels')) {
        onSubTabChange?.(to);
        return;
    }
    const state = navigation.getState?.();
    const routes: any[] = state?.routes || [];
    const below = routes[(state?.index ?? routes.length - 1) - 1];
    if (to === 'feed' || to === 'reels') {
        // Back to the Explore screen, on the right page
        // `at` makes the page apply even if the same subTab was asked for before
        const params = { subTab: to, at: Date.now() };
        if (typeof navigation.popTo === 'function') navigation.popTo('ExploreMain', params);
        else navigation.navigate('ExploreMain', params);
        return;
    }
    const target = SCREEN[to];
    // Going back to the page underneath (Events -> Homes when Homes opened it): pop, don't stack up
    if (below?.name === target) navigation.goBack();
    else navigation.navigate(target);
}

export default function TabSwipeHandler({
    currentTab,
    navigation,
    activeSubTab = 'feed',
    onSubTabChange,
    children,
    style,
    disableSwipe = false,
}: TabSwipeHandlerProps) {
    // The pan handler is made once, so it reads the latest props through a ref
    const live = useRef({ currentTab, navigation, activeSubTab, onSubTabChange, disableSwipe });
    live.current = { currentTab, navigation, activeSubTab, onSubTabChange, disableSwipe };

    const enabled = () => {
        const p = live.current;
        if (p.disableSwipe || p.currentTab !== 'Explore') return false;
        // Homes and Events only swipe when opened from Explore
        if (p.activeSubTab === 'homes' || p.activeSubTab === 'events' || p.activeSubTab === 'jobs') return inExploreStack(p.navigation);
        return true;
    };

    const move = (step: 1 | -1) => {
        const p = live.current;
        const i = ORDER.indexOf(p.activeSubTab);
        const next = ORDER[i + step];
        if (i < 0 || !next) return;
        try {
            goToPage(p.navigation, p.activeSubTab, next, p.onSubTabChange);
        } catch (e) {
            console.warn('Explore swipe failed:', e);
        }
    };

    const panResponder = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => false,
            onStartShouldSetPanResponderCapture: () => false,
            onMoveShouldSetPanResponder: (_, g) => {
                if (!enabled()) return false;
                // Clearly sideways: over 40px and at least 2.5x the vertical movement
                const dx = Math.abs(g.dx);
                return dx > 40 && dx > Math.abs(g.dy) * 2.5;
            },
            onMoveShouldSetPanResponderCapture: (_, g) => {
                if (!enabled()) return false;
                const dx = Math.abs(g.dx);
                return dx > 50 && dx > Math.abs(g.dy) * 3;
            },
            onPanResponderRelease: (_, g) => {
                if (!enabled()) return;
                if (g.dx < -55 && Math.abs(g.vx) > 0.18) move(1);
                else if (g.dx > 55 && Math.abs(g.vx) > 0.18) move(-1);
            },
            onPanResponderTerminationRequest: () => true,
        })
    ).current;

    if (currentTab !== 'Explore') {
        return <View style={[styles.container, style]}>{children}</View>;
    }
    return (
        <View style={[styles.container, style]} {...panResponder.panHandlers}>
            {children}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
});
