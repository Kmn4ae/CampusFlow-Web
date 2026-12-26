import { describe, expect, it } from "vitest";
import { isInAppBrowser } from "../inAppBrowser";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko)";

describe("isInAppBrowser", () => {
  it.each([
    ["카카오톡(iPhone)", `${IPHONE} Mobile/15E148 KAKAOTALK 11.2.0`],
    ["카카오톡(Android)", "Mozilla/5.0 (Linux; Android 15; SM-S921N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36;KAKAOTALK 2411020"],
    ["네이버 앱", `${IPHONE} Mobile/15E148 Safari/604.1 NAVER(inapp; search; 2000; 12.8.1)`],
    ["인스타그램", `${IPHONE} Mobile/22B83 Instagram 360.0.0.30.109`],
    ["페이스북(iPhone)", `${IPHONE} Mobile/22B83 [FBAN/FBIOS;FBAV/490.0.0.50.80]`],
    ["페이스북(Android)", `${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.50.80;]`],
    ["라인", `${IPHONE} Mobile/15E148 Safari Line/14.19.0`],
    ["에브리타임", `${IPHONE} Mobile/15E148 everytimeApp`],
    ["이름을 밝히지 않는 Android 앱", "Mozilla/5.0 (Linux; Android 15; SM-S921N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36"],
  ])("%s 안의 브라우저를 알아본다", (_, ua) => {
    expect(isInAppBrowser(ua)).toBe(true);
  });

  it.each([
    ["iPhone Safari", `${IPHONE} Version/18.1 Mobile/15E148 Safari/604.1`],
    ["iPhone Chrome", `${IPHONE} CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1`],
    ["Android Chrome", `${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36`],
    ["삼성 인터넷", `${ANDROID} SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36`],
    ["네이버 웨일", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Whale/4.29.282.14 Safari/537.36"],
    ["Mac Chrome", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"],
    ["다른 낱말 속의 line/", `${ANDROID} Chrome/131.0.0.0 Safari/537.36 Online/1.0`],
    ["빈 값", ""],
  ])("%s에는 걸리지 않는다", (_, ua) => {
    expect(isInAppBrowser(ua)).toBe(false);
  });
});
