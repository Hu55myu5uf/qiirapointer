import React, { useCallback, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import NativeMap, { Marker as NativeMarker, PROVIDER_GOOGLE } from 'react-native-maps';

/**
 * Native Google Maps (Android). Used by MapView when the app was built with a Google Maps key;
 * otherwise MapView keeps the web map. Same pins and "tap for details" as before.
 */
export interface MapPin {
    title: string;
    description: string;
    latitude: number;
    longitude: number;
    index: number;
}

export default function GoogleMap({ pins, onOpen, center, showsUserLocation, onMoveStart, onMapTap, topInset = 0 }: {
    pins: MapPin[];
    onOpen: (index: number) => void;
    center: { latitude: number; longitude: number };
    showsUserLocation: boolean;
    /** The user started dragging or zooming the map */
    onMoveStart?: () => void;
    /** The user tapped an empty spot (not a pin) */
    onMapTap?: () => void;
    /** Space covered at the top (the screen's search bar), so the map's own buttons sit below it */
    topInset?: number;
}) {
    const ref = useRef<NativeMap>(null);

    // Show every pin (and you) on screen when the map opens
    const fit = useCallback(() => {
        const points = pins.map(p => ({ latitude: p.latitude, longitude: p.longitude }));
        if (showsUserLocation) points.push(center);
        if (points.length > 1) {
            ref.current?.fitToCoordinates(points, {
                edgePadding: { top: 60, right: 40, bottom: 60, left: 40 },
                animated: false,
            });
        }
    }, [pins, center, showsUserLocation]);

    return (
        <View style={styles.wrap}>
            <NativeMap
                ref={ref}
                provider={PROVIDER_GOOGLE}
                style={StyleSheet.absoluteFill}
                initialRegion={{ ...center, latitudeDelta: 0.12, longitudeDelta: 0.12 }}
                showsUserLocation={showsUserLocation}
                showsMyLocationButton={showsUserLocation}
                showsCompass
                toolbarEnabled={false}
                onMapReady={fit}
                mapPadding={{ top: Math.round(topInset), right: 0, bottom: 0, left: 0 }}
                onPanDrag={onMoveStart ? () => onMoveStart() : undefined}
                onRegionChange={onMoveStart ? (_r: any, details: any) => { if (details?.isGesture) onMoveStart(); } : undefined}
                onPress={onMapTap ? (e: any) => { if (e?.nativeEvent?.action !== 'marker-press') onMapTap(); } : undefined}
            >
                {pins.map(p => (
                    <NativeMarker
                        key={`${p.index}_${p.latitude}_${p.longitude}`}
                        coordinate={{ latitude: p.latitude, longitude: p.longitude }}
                        title={p.title}
                        description={p.description ? `${p.description} · Tap for details` : 'Tap for details'}
                        pinColor="#B28A45"
                        onCalloutPress={() => onOpen(p.index)}
                    />
                ))}
            </NativeMap>
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: { flex: 1, minHeight: 350 },
});
