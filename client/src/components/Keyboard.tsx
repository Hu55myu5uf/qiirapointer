import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
    Keyboard,
    KeyboardEvent,
    Platform,
    ScrollView,
    ScrollViewProps,
    StyleProp,
    TextInput,
    View,
    ViewProps,
    ViewStyle,
    Dimensions,
} from 'react-native';

/**
 * Keeping text boxes above the keyboard.
 *
 * The app is drawn edge to edge on Android (behind the status and navigation bars), and in that
 * mode Android no longer shrinks or moves the screen when the keyboard opens (app.json sets
 * softwareKeyboardLayoutMode "resize" so the system does not pan it either). Every screen with a
 * text box handles the keyboard itself, with two pieces:
 *
 *  - KeyboardAvoidingView: a drop-in for React Native's. It measures where it sits on screen and,
 *    while the keyboard overlaps it, adds that much space at its bottom, so a message bar or a
 *    bottom sheet rises to sit right on top of the keyboard. Works inside pop-up sheets too.
 *
 *  - KeyboardScroll: a drop-in for a vertical ScrollView holding a form. While the keyboard is
 *    up it adds room at the bottom and scrolls the box you are typing in into view (also when
 *    you tap from one box to the next).
 *
 * Both measure real positions rather than guessing header heights, so they work the same under
 * a header, in a tab, or in a modal.
 */

type KeyboardState = { shown: boolean; top: number; height: number };

let state: KeyboardState = { shown: false, top: Number.POSITIVE_INFINITY, height: 0 };
const listeners = new Set<(s: KeyboardState) => void>();
let subscribed = false;

function set(next: KeyboardState) {
    state = next;
    listeners.forEach(l => l(state));
}

function onShow(e: KeyboardEvent) {
    const h = e?.endCoordinates?.height || 0;
    const screenY = e?.endCoordinates?.screenY;
    const top = typeof screenY === 'number' && screenY > 0 ? screenY : Dimensions.get('screen').height - h;
    if (h <= 0) return set({ shown: false, top: Number.POSITIVE_INFINITY, height: 0 });
    set({ shown: true, top, height: h });
}
function onHide() {
    set({ shown: false, top: Number.POSITIVE_INFINITY, height: 0 });
}

function subscribe() {
    if (subscribed) return;
    subscribed = true;
    // iOS tells us before the keyboard moves (smoother); Android only after
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    Keyboard.addListener(showEvt, onShow);
    Keyboard.addListener(hideEvt, onHide);
    if (Platform.OS === 'ios') Keyboard.addListener('keyboardWillChangeFrame', onShow);
}

/** The keyboard right now: whether it is up, the screen y of its top edge, and its height. */
export function useKeyboard(): KeyboardState {
    subscribe();
    const [s, setS] = useState(state);
    useEffect(() => {
        listeners.add(setS);
        setS(state);
        return () => { listeners.delete(setS); };
    }, []);
    return s;
}

export const keyboardNow = () => state;

type KAVProps = ViewProps & {
    /** Accepted for compatibility with React Native's version; the space is always added at the bottom. */
    behavior?: 'height' | 'position' | 'padding';
    /** Accepted for compatibility; not needed because the real position is measured. */
    keyboardVerticalOffset?: number;
    contentContainerStyle?: StyleProp<ViewStyle>;
    enabled?: boolean;
    children?: React.ReactNode;
};

/** Adds space at its bottom equal to how far the keyboard overlaps it. See the note at the top. */
export function KeyboardAvoidingView({ children, style, enabled = true, behavior: _b, keyboardVerticalOffset: _o, contentContainerStyle: _c, onLayout, ...rest }: KAVProps) {
    const ref = useRef<any>(null);
    const kb = useKeyboard();
    const [bottom, setBottom] = useState(0);

    const measure = useCallback(() => {
        ref.current?.measureInWindow?.((_x: number, y: number, _w: number, h: number) => {
            if (h > 0) setBottom(y + h);
        });
    }, []);

    // Measure again whenever the keyboard appears or changes height (e.g. the emoji panel)
    useEffect(() => {
        if (!kb.shown) return;
        measure();
        const t = setTimeout(measure, 120);
        return () => clearTimeout(t);
    }, [kb.shown, kb.top, measure]);

    const pad = enabled && kb.shown && bottom > 0 ? Math.max(0, Math.round(bottom - kb.top)) : 0;

    return (
        <View
            ref={ref}
            style={style}
            onLayout={e => { onLayout?.(e); if (kb.shown) measure(); }}
            {...rest}
        >
            {children}
            {pad > 0 ? <View style={{ height: pad }} pointerEvents="none" /> : null}
        </View>
    );
}

type KeyboardScrollProps = ScrollViewProps & {
    /** Space kept between the box you are typing in and the keyboard. */
    extraGap?: number;
    children?: React.ReactNode;
};

/** A vertical ScrollView for forms that keeps the box you are typing in above the keyboard. */
export const KeyboardScroll = forwardRef<any, KeyboardScrollProps>(function KeyboardScroll(
    { children, extraGap = 24, onScroll, onTouchEnd, keyboardShouldPersistTaps, scrollEventThrottle, ...rest },
    forwarded,
) {
    const inner = useRef<any>(null);
    useImperativeHandle(forwarded, () => inner.current);
    const offset = useRef(0);
    const kb = useKeyboard();
    const [pad, setPad] = useState(0);

    const reveal = useCallback(() => {
        const k = keyboardNow();
        const sv: any = inner.current;
        if (!k.shown || !sv) return;
        sv.measureInWindow?.((_x: number, sy: number, _w: number, sh: number) => {
            if (!(sh > 0)) return;
            // Room at the bottom so the last box can scroll above the keyboard
            setPad(Math.max(0, Math.round(sy + sh - k.top)));
            const input: any = TextInput.State.currentlyFocusedInput?.();
            const content = sv.getInnerViewRef?.() ?? sv.getInnerViewNode?.();
            if (!input?.measureLayout || !content) return;
            const visible = Math.min(sy + sh, k.top) - sy;
            // Fails quietly when the box is not inside this scroll area (e.g. in a pop-up)
            input.measureLayout(content, (_ix: number, iy: number, _iw: number, ih: number) => {
                const needBottom = iy + ih + extraGap;
                if (needBottom > offset.current + visible) {
                    sv.scrollTo({ y: Math.max(0, needBottom - visible), animated: true });
                } else if (iy - extraGap < offset.current) {
                    sv.scrollTo({ y: Math.max(0, iy - extraGap), animated: true });
                }
            }, () => {});
        });
    }, [extraGap]);

    useEffect(() => {
        if (!kb.shown) { setPad(0); return; }
        const t = setTimeout(reveal, 80);
        return () => clearTimeout(t);
    }, [kb.shown, kb.top, reveal]);

    return (
        <ScrollView
            ref={inner}
            keyboardShouldPersistTaps={keyboardShouldPersistTaps ?? 'handled'}
            scrollEventThrottle={scrollEventThrottle ?? 16}
            onScroll={e => { offset.current = e.nativeEvent.contentOffset.y; onScroll?.(e); }}
            // Tapping another box while the keyboard is up: bring that one into view
            onTouchEnd={e => { onTouchEnd?.(e); if (keyboardNow().shown) setTimeout(reveal, 250); }}
            {...rest}
        >
            {children}
            {pad > 0 ? <View style={{ height: pad }} pointerEvents="none" /> : null}
        </ScrollView>
    );
});
