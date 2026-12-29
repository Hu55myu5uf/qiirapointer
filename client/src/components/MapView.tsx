import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MAP_TILES } from '../constants/mapTiles';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Platform } from 'react-native';
import { WebView } from 'react-native-webview';
import Constants from 'expo-constants';

/**
 * Android uses native Google Maps once the app is built with a Google Maps key
 * (app.json: android.config.googleMaps.apiKey and extra.googleMaps = true). Until then, and on
 * iPhone for now, the map below (Leaflet + MapTiler in a WebView) is used.
 */
const USE_GOOGLE_MAPS = Platform.OS === 'android' && (Constants.expoConfig?.extra as any)?.googleMaps === true;
const GoogleMap = USE_GOOGLE_MAPS ? require('./GoogleMap').default : null;

export const Marker: React.FC<any> = ({ children, title, description, coordinate }) => {
    return (
        <View style={styles.markerCard}>
            <View style={styles.markerHeader}>
                <Text style={styles.pinIcon}>📍</Text>
                <View style={styles.markerInfo}>
                    <Text style={styles.markerTitle}>{title || 'Vendor'}</Text>
                    {description ? <Text style={styles.markerDesc}>{description}</Text> : null}
                    {coordinate ? (
                        <Text style={styles.markerCoords}>
                            ({coordinate.latitude.toFixed(4)}, {coordinate.longitude.toFixed(4)})
                        </Text>
                    ) : null}
                </View>
            </View>
            {children}
        </View>
    );
};

export const Callout: React.FC<any> = ({ children, onPress }) => (
    <TouchableOpacity onPress={onPress} activeOpacity={0.7} style={styles.calloutWrapper}>
        {children}
    </TouchableOpacity>
);

interface MapViewProps {
    children?: React.ReactNode;
    style?: any;
    initialRegion?: {
        latitude: number;
        longitude: number;
        latitudeDelta?: number;
        longitudeDelta?: number;
    };
    showsUserLocation?: boolean;
    showsMyLocationButton?: boolean;
    /** The user started dragging or zooming (to slide the screen's search bar away) */
    onMoveStart?: () => void;
    /** The user tapped an empty spot on the map (to bring it back) */
    onMapTap?: () => void;
    /**
     * Set when the screen's search bar floats over the map: how far down it reaches. The map then
     * fills the whole area and its tabs and buttons sit below the bar.
     */
    topInset?: number;
    /** Hide the Map / List tabs (while the screen's search bar is slid away) */
    chromeHidden?: boolean;
}

const MapView: React.FC<MapViewProps> = ({
    children,
    style,
    initialRegion,
    showsUserLocation = true,
    onMoveStart,
    onMapTap,
    topInset,
    chromeHidden = false,
}) => {
    const [viewTab, setViewTab] = useState<'map' | 'cards'>('map');
    const overlay = topInset !== undefined;
    const [tabBarHeight, setTabBarHeight] = useState(0);
    const tabsShown = !(overlay && chromeHidden);
    // Space the map's own buttons leave at the top
    const mapTop = overlay ? (topInset || 0) + (tabsShown ? tabBarHeight : 0) : 0;
    const webRef = useRef<any>(null);
    const moveRef = useRef(onMoveStart); moveRef.current = onMoveStart;
    const tapRef = useRef(onMapTap); tapRef.current = onMapTap;

    // Extract marker data from children
    const { markers, calloutHandlers } = useMemo(() => {
        const markersList: any[] = [];
        const handlers: Array<(() => void) | undefined> = [];

        React.Children.forEach(children, (child: any) => {
            if (!child) return;
            const props = child.props || {};
            if (props.coordinate && props.coordinate.latitude && props.coordinate.longitude) {
                let calloutPress: (() => void) | undefined = undefined;
                if (props.children) {
                    React.Children.forEach(props.children, (subChild: any) => {
                        if (subChild && subChild.props && subChild.props.onPress) {
                            calloutPress = subChild.props.onPress;
                        }
                    });
                }

                handlers.push(calloutPress);
                markersList.push({
                    title: props.title || 'Vendor',
                    description: props.description || '',
                    latitude: Number(props.coordinate.latitude),
                    longitude: Number(props.coordinate.longitude),
                    index: markersList.length,
                });
            }
        });

        return { markers: markersList, calloutHandlers: handlers };
    }, [children]);

    const handleWebViewMessage = (event: any) => {
        try {
            const data = JSON.parse(event.nativeEvent.data);
            if (data && data.type === 'QIIRA_MAP_MOVE') { moveRef.current?.(); return; }
            if (data && data.type === 'QIIRA_MAP_TAP') { tapRef.current?.(); return; }
            if (data && data.type === 'QIIRA_MAP_MARKER_CLICK') {
                const idx = Number(data.index);
                const handler = calloutHandlers[idx];
                if (handler) {
                    handler();
                }
            }
        } catch (e) {
            // ignore
        }
    };

    const centerLat = initialRegion?.latitude || (markers.length > 0 ? markers[0].latitude : 6.5244);
    const centerLng = initialRegion?.longitude || (markers.length > 0 ? markers[0].longitude : 3.3792);

    const mapHtml = useMemo(() => {
        // Vendor-controlled text (names, descriptions) is embedded as JSON with "<" escaped so it can
        // never close the <script> tag, and is later inserted with textContent — never as HTML.
        const safeJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
        const markersJson = safeJson(markers.map((m: any) => ({
            latitude: Number(m.latitude),
            longitude: Number(m.longitude),
            title: String(m.title || 'Vendor'),
            description: m.description ? String(m.description) : '',
            index: Number(m.index),
        })));
        const userLocJson = initialRegion
            ? safeJson({ latitude: Number(initialRegion.latitude), longitude: Number(initialRegion.longitude) })
            : 'null';

        return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
    <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
    <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        html, body, #map { width: 100%; height: 100%; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .custom-pin {
            width: 34px; height: 34px; border-radius: 50% 50% 50% 0;
            background: linear-gradient(135deg, #0D9488 0%, #115E59 100%);
            transform: rotate(-45deg); display: flex; align-items: center; justify-content: center;
            box-shadow: 0 4px 12px rgba(13, 148, 136, 0.4); border: 2px solid #ffffff;
        }
        .pin-inner { transform: rotate(45deg); color: #fff; font-size: 14px; font-weight: bold; }
        .user-pin {
            width: 18px; height: 18px; border-radius: 50%;
            background: #2563EB; border: 3px solid #ffffff;
            box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.35);
        }
        .leaflet-popup-content-wrapper {
            border-radius: 14px; padding: 4px; box-shadow: 0 10px 25px rgba(0,0,0,0.15);
        }
        .popup-card { padding: 8px 12px; }
        .popup-title { font-weight: 700; font-size: 14px; color: #111827; margin-bottom: 2px; }
        .popup-desc { font-size: 12px; color: #4B5563; margin-bottom: 8px; }
        .popup-btn {
            display: inline-block; background: #0D9488; color: #ffffff !important;
            padding: 5px 12px; border-radius: 8px; font-size: 11px; font-weight: 700;
            text-decoration: none; cursor: pointer;
        }
    </style>
</head>
<body>
    <div id="map"></div>
    <script>
        var map = L.map('map', { zoomControl: true }).setView([${Number(centerLat)}, ${Number(centerLng)}], 13);
        L.tileLayer(${JSON.stringify(MAP_TILES.url)}, {
            maxZoom: ${MAP_TILES.maxZoom},
            attribution: ${JSON.stringify(MAP_TILES.attribution)}
        }).addTo(map);

        var markers = ${markersJson};
        var userLoc = ${userLocJson};

        if (userLoc && ${showsUserLocation ? 'true' : 'false'}) {
            var userIcon = L.divIcon({ className: 'user-pin-wrap', html: '<div class="user-pin"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
            L.marker([userLoc.latitude, userLoc.longitude], { icon: userIcon }).addTo(map).bindPopup('<b>Your Location</b>');
        }

        var bounds = [];
        if (userLoc) bounds.push([userLoc.latitude, userLoc.longitude]);

        markers.forEach(function(m) {
            var pinIcon = L.divIcon({
                className: 'pin-wrap',
                html: '<div class="custom-pin"><span class="pin-inner">★</span></div>',
                iconSize: [34, 34],
                iconAnchor: [17, 34],
                popupAnchor: [0, -32]
            });

            // Build the popup with DOM nodes + textContent so vendor text is shown, never executed
            var popupContent = document.createElement('div');
            popupContent.className = 'popup-card';
            var titleEl = document.createElement('div');
            titleEl.className = 'popup-title';
            titleEl.textContent = m.title || 'Vendor';
            popupContent.appendChild(titleEl);
            if (m.description) {
                var descEl = document.createElement('div');
                descEl.className = 'popup-desc';
                descEl.textContent = m.description;
                popupContent.appendChild(descEl);
            }
            var btn = document.createElement('a');
            btn.className = 'popup-btn';
            btn.textContent = 'View Details →';
            (function(idx) { btn.addEventListener('click', function() { sendMarkerClick(idx); }); })(m.index);
            popupContent.appendChild(btn);

            L.marker([m.latitude, m.longitude], { icon: pinIcon })
                .addTo(map)
                .bindPopup(popupContent);

            bounds.push([m.latitude, m.longitude]);
        });

        if (bounds.length > 1) {
            map.fitBounds(bounds, { padding: [40, 40] });
        }

        // Tell the app when the user moves the map or taps an empty spot (after the first fit)
        var ready = false;
        setTimeout(function() { ready = true; }, 1200);
        function post(type) { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify({ type: type })); }
        map.on('dragstart', function() { post('QIIRA_MAP_MOVE'); });
        map.on('zoomstart', function() { if (ready) post('QIIRA_MAP_MOVE'); });
        map.on('click', function() { post('QIIRA_MAP_TAP'); });
        window.__setTopInset = function(px) {
            var el = document.querySelector('.leaflet-top');
            if (el) el.style.marginTop = px + 'px';
            var r = document.querySelector('.leaflet-top.leaflet-right');
            if (r) r.style.marginTop = px + 'px';
        };
        function sendMarkerClick(index) {
            var msg = JSON.stringify({ type: 'QIIRA_MAP_MARKER_CLICK', index: index });
            if (window.ReactNativeWebView) {
                window.ReactNativeWebView.postMessage(msg);
            }
        }
    </script>
</body>
</html>`;
    }, [centerLat, centerLng, markers, initialRegion, showsUserLocation]);

    // Keep the web map's zoom buttons below the search bar
    useEffect(() => {
        webRef.current?.injectJavaScript(`window.__setTopInset && window.__setTopInset(${mapTop}); true;`);
    }, [mapTop]);

    return (
        <View style={[styles.container, style, overlay && { borderRadius: 0 }]}>
            {/* View Selector Tabs */}
            <View
                style={[styles.tabBar, overlay && { position: 'absolute', top: topInset || 0, left: 0, right: 0, zIndex: 5, elevation: 3 }, !tabsShown && { display: 'none' }]}
                onLayout={e => setTabBarHeight(Math.round(e.nativeEvent.layout.height))}
            >
                <TouchableOpacity
                    style={[styles.tabButton, viewTab === 'map' && styles.tabButtonActive]}
                    onPress={() => setViewTab('map')}
                >
                    <Text style={[styles.tabText, viewTab === 'map' && styles.tabTextActive]}>
                        🗺️ Live Interactive Map
                    </Text>
                </TouchableOpacity>
                <TouchableOpacity
                    style={[styles.tabButton, viewTab === 'cards' && styles.tabButtonActive]}
                    onPress={() => setViewTab('cards')}
                >
                    <Text style={[styles.tabText, viewTab === 'cards' && styles.tabTextActive]}>
                        📋 Locations List ({markers.length})
                    </Text>
                </TouchableOpacity>
            </View>

            {viewTab === 'map' && GoogleMap ? (
                <View style={styles.mapFrame}>
                    <GoogleMap
                        pins={markers}
                        center={{ latitude: Number(centerLat), longitude: Number(centerLng) }}
                        showsUserLocation={Boolean(initialRegion) && showsUserLocation}
                        onOpen={(i: number) => calloutHandlers[i]?.()}
                        onMoveStart={onMoveStart}
                        onMapTap={onMapTap}
                        topInset={mapTop}
                    />
                </View>
            ) : viewTab === 'map' ? (
                <View style={styles.mapFrame}>
                    <WebView
                        ref={webRef}
                        originWhitelist={['*']}
                        source={{ html: mapHtml }}
                        onLoadEnd={() => { webRef.current?.injectJavaScript(`window.__setTopInset && window.__setTopInset(${mapTop}); true;`); }}
                        style={styles.webview}
                        onMessage={handleWebViewMessage}
                        javaScriptEnabled={true}
                        domStorageEnabled={true}
                    />
                </View>
            ) : (
                <ScrollView style={styles.cardsScrollView} contentContainerStyle={[styles.cardsContent, overlay && { paddingTop: mapTop + 12 }]}>
                    {children}
                </ScrollView>
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#F9FAFB',
        borderRadius: 16,
        overflow: 'hidden',
    },
    tabBar: {
        flexDirection: 'row',
        backgroundColor: '#FFFFFF',
        borderBottomWidth: 1,
        borderBottomColor: '#E5E7EB',
        padding: 6,
        gap: 8,
    },
    tabButton: {
        flex: 1,
        paddingVertical: 8,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
        backgroundColor: '#F3F4F6',
    },
    tabButtonActive: {
        backgroundColor: '#0D9488',
    },
    tabText: {
        fontSize: 12,
        fontWeight: '600',
        color: '#4B5563',
    },
    tabTextActive: {
        color: '#FFFFFF',
    },
    mapFrame: {
        flex: 1,
        width: '100%',
        minHeight: 350,
    },
    webview: {
        flex: 1,
        backgroundColor: 'transparent',
    },
    cardsScrollView: {
        flex: 1,
    },
    cardsContent: {
        padding: 12,
    },
    markerCard: {
        backgroundColor: '#FFFFFF',
        borderRadius: 12,
        padding: 12,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: '#E5E7EB',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 3,
        elevation: 2,
    },
    markerHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 8,
    },
    pinIcon: {
        fontSize: 22,
        marginRight: 10,
    },
    markerInfo: {
        flex: 1,
    },
    markerTitle: {
        fontSize: 15,
        fontWeight: '700',
        color: '#111827',
    },
    markerDesc: {
        fontSize: 13,
        color: '#6B7280',
        marginTop: 2,
    },
    markerCoords: {
        fontSize: 11,
        color: '#9CA3AF',
        marginTop: 2,
    },
    calloutWrapper: {
        marginTop: 4,
    },
});

export default MapView;
