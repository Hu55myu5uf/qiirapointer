import { createNavigationContainerRef } from '@react-navigation/native';

/** The app's navigation, usable outside screens (call window, notifications). */
export const navigationRef = createNavigationContainerRef<any>();
