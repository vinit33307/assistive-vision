// Platform layer: the same web code runs in a browser and inside the Android
// app (Capacitor). When running natively, native plugins replace the web APIs
// that Android WebView lacks or does poorly (speech synthesis and speech
// recognition), and add features a browser cannot offer (reliable haptics,
// keep-screen-on, hardware back button).
//
// Capacitor injects `window.Capacitor` into the WebView; nothing needs bundling.

const Cap = window.Capacitor;

export const isNative = !!Cap?.isNativePlatform?.();
export const platformName = Cap?.getPlatform?.() || 'web';

/** A native plugin proxy, or null in a browser / when the plugin is not installed. */
export function plugin(name) {
  if (!isNative) return null;
  if (Cap.isPluginAvailable && !Cap.isPluginAvailable(name)) return null;
  return Cap.Plugins?.[name] || Cap.registerPlugin?.(name) || null;
}

/** Haptic feedback: 'urgent' (strong double pulse), 'tap' (light), 'success'. */
export async function haptic(kind = 'tap') {
  const H = plugin('Haptics');
  try {
    if (H) {
      if (kind === 'urgent') {
        await H.vibrate({ duration: 300 });
        setTimeout(() => H.vibrate({ duration: 300 }).catch(() => {}), 450);
      } else if (kind === 'success') await H.notification({ type: 'SUCCESS' });
      else await H.impact({ style: 'LIGHT' });
      return;
    }
    // Web fallback (Android Chrome supports it; iOS Safari ignores it).
    navigator.vibrate?.(kind === 'urgent' ? [300, 150, 300] : kind === 'success' ? [40, 60, 40] : 30);
  } catch {
    /* haptics are a nice-to-have */
  }
}

/** Keep the screen on (continuous scanning) - native plugin, else Screen Wake Lock API. */
let wakeLock = null;
export async function keepAwake(on) {
  const K = plugin('KeepAwake');
  try {
    if (K) return on ? K.keepAwake() : K.allowSleep();
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {
    /* not critical */
  }
}

/**
 * Android hardware back button. `handler()` returns true if it consumed the
 * press (e.g. stopped speech); otherwise the app is sent to the background
 * instead of being closed mid-task.
 */
export function onBackButton(handler) {
  const App = plugin('App');
  if (!App) return;
  App.addListener('backButton', () => {
    if (!handler()) App.minimizeApp?.();
  });
}

/** Called when the app goes to the background / comes back (native or web). */
export function onPause(handler) {
  const App = plugin('App');
  if (App) App.addListener('appStateChange', ({ isActive }) => { if (!isActive) handler(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) handler(); });
}
