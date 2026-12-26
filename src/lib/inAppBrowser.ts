// Google refuses its login inside another app's own browser (disallowed_useragent). "; wv)" is how an Android app's web view
// names itself, whatever the app is called.
const IN_APP = /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|\bLine\/|Everytime|; wv\)/i;

export const isInAppBrowser = (userAgent: string): boolean => IN_APP.test(userAgent);
