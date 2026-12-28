import React from 'react';
import { StyleSheet, View } from 'react-native';
import { filterTint } from '../utils/filters';

/** The see-through colour some filters add (e.g. Cool); goes on top of the filtered picture. */
export default function FilterTint({ filter }: { filter?: string | null }) {
    const color = filterTint(filter);
    return color ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: color }]} /> : null;
}
