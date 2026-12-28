const ANDROID_APP_MARKER = /(?:^|\\s)ZencaAndroid\\/\\d+(?:\\.\\d+)*(?:\\s|$)/;

export const getDevicePlatform = (
  userAgent = globalThis.navigator?.userAgent ?? '',
) => (ANDROID_APP_MARKER.test(userAgent) ? 'android' : 'web');

export const isNativeAndroid = () => getDevicePlatform() === 'android';
