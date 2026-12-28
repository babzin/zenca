const ANDROID_APP_MARKER = /(?:^|\s)ZencaAndroid\/\d+(?:\.\d+)*(?:\s|$)/;

export const getDevicePlatform = (
  userAgent = globalThis.navigator?.userAgent ?? '',
) => (ANDROID_APP_MARKER.test(userAgent) ? 'android' : 'web');

export const isNativeAndroid = () => getDevicePlatform() === 'android';

export const getNativeFcmToken = () => {
  if (globalThis.__ZencaNativeFcmDisabled === true) return null;
  const token = globalThis.__ZencaNativeFcmToken;
  return typeof token === 'string' && token.length >= 20 ? token : null;
};

export const isNativeFcmDisabled = () => globalThis.__ZencaNativeFcmDisabled === true;
