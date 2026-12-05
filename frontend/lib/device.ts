import {
  browserName,
  isAndroid,
  isDesktop,
  isIOS,
  isMacOs,
  isMobile,
  isSafari,
  osName,
} from "react-device-detect";

// All browsers on iOS (Safari, Chrome, Edge, etc.) use Apple WebKit, which
// drops transient user activation across async network boundaries and does not
// support `navigator.permissions.query({ name: "clipboard-read" })`.
export function usesWebKitClipboardGesture(
  isIOSDevice: boolean,
  currentBrowserName: string,
): boolean {
  return isIOSDevice || currentBrowserName.includes("Safari");
}

export interface ClientDevice {
  isDesktop: boolean;
  isMacOs: boolean;
  isSafari: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isMobile: boolean;
  osName: string;
  browserName: string;
  needsWebKitClipboardGesture: boolean;
}

export const SSR_DEFAULT_DEVICE: ClientDevice = {
  isDesktop: false,
  isMacOs: false,
  isSafari: false,
  isIOS: false,
  isAndroid: false,
  isMobile: false,
  osName: "",
  browserName: "",
  needsWebKitClipboardGesture: false,
};

export function getClientDevice(): ClientDevice {
  return {
    isDesktop,
    isMacOs,
    isSafari,
    isIOS,
    isAndroid,
    isMobile,
    osName,
    browserName,
    needsWebKitClipboardGesture: usesWebKitClipboardGesture(isIOS, browserName),
  };
}
