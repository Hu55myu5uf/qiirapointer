import React, { useEffect } from 'react';
import { View } from 'react-native';
import { useCallStore } from '../store/callStore';

/**
 * Calls now show in the call window above every screen (see CallLayer), so they keep going while
 * you use the app. Anything that still opens this screen hands the call to that window and
 * steps back to where it was.
 */
export default function CallScreen({ route, navigation }: any) {
    useEffect(() => {
        const params = route?.params || {};
        if (params.callId) useCallStore.getState().showCall(params);
        if (navigation.canGoBack()) navigation.goBack();
    }, []);
    return <View style={{ flex: 1, backgroundColor: '#0A0C10' }} />;
}
