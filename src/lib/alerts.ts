/**
 * Policy alerts. Cover is armed and then left alone, so the moment it matters
 * (the barrier is touched, the claim opens) usually arrives while the trader
 * is looking at another tab. Two channels, both local to this browser:
 *
 *   - the tab title, always, while the tab is in the background
 *   - a system notification, only after the trader turns alerts on
 */
const KEY = "airbag.alerts.v1";

export const alertsSupported = (): boolean => typeof window !== "undefined" && "Notification" in window;

export function alertsOn(): boolean {
  try {
    return alertsSupported() && Notification.permission === "granted" && localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** Turn system notifications on or off. Asks the browser for permission the first time. */
export async function setAlerts(on: boolean): Promise<boolean> {
  if (!alertsSupported()) return false;
  try {
    if (!on) {
      localStorage.setItem(KEY, "0");
      return false;
    }
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    const granted = permission === "granted";
    localStorage.setItem(KEY, granted ? "1" : "0");
    return granted;
  } catch {
    return false;
  }
}

let baseTitle: string | null = null;
let listening = false;

function restoreTitle() {
  if (document.visibilityState !== "visible" || baseTitle == null) return;
  document.title = baseTitle;
  baseTitle = null;
}

/** Announce a policy event. Does nothing visible while the trader is already looking at the tab. */
export function announce(title: string, body: string, tag: string): void {
  if (typeof document === "undefined" || document.visibilityState === "visible") return;
  if (baseTitle == null) baseTitle = document.title;
  document.title = `● ${title}`;
  if (!listening) {
    listening = true;
    document.addEventListener("visibilitychange", restoreTitle);
  }
  if (alertsOn()) {
    try {
      new Notification(title, { body, tag });
    } catch {
      // some browsers only allow notifications from a service worker: the tab title still shows
    }
  }
}
