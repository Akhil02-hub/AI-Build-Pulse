import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getMessaging, getToken, onMessage, isSupported } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging.js";

/* Firebase web config is public by design (it identifies the project, it is not a secret).
   The VAPID key is read from config.js so the repo ships with no dead placeholder. */
const firebaseConfig = {
    apiKey: "AIzaSyBCMMrxLCzl7A157ulUF8KHUHZKtimVSIw",
    authDomain: "sanjanaias-dc2ce.firebaseapp.com",
    projectId: "sanjanaias-dc2ce",
    storageBucket: "sanjanaias-dc2ce.firebasestorage.app",
    messagingSenderId: "552428288490",
    appId: "1:552428288490:android:b66d0a61fc3b5498e49a93"
};

/** Read the VAPID key from APP_CONFIG (config.js loads before this module). */
function getVapidKey() {
    try {
        return (window.APP_CONFIG && window.APP_CONFIG.firebaseVapidKey) || "";
    } catch {
        return "";
    }
}

// Relative to the page so sub-path deployments (e.g. GitHub Pages /repo/) work too.
const SW_PATH = "firebase-messaging-sw.js";

let app = null;
let messaging = null;
let notificationsEnabled = false;

function ensureApp() {
    if (!app) app = initializeApp(firebaseConfig);
    return app;
}

function showForegroundNotification(payload) {
    const title = payload.notification?.title || "AI-Build-Pulse";
    const body = payload.notification?.body || "";
    const link = payload.fcmOptions?.link || payload.data?.link || "/";

    navigator.serviceWorker.ready.then((registration) => {
        registration.showNotification(title, {
            body,
            icon: "logo.png",
            badge: "logo.png",
            data: { link },
        });
    });
}

async function enableNotifications() {
    try {
        const vapidKey = getVapidKey();
        if (!vapidKey) {
            console.info("Push notifications are not configured (missing firebaseVapidKey in config.js).");
            return false;
        }
        if (!("Notification" in window) || !("serviceWorker" in navigator)) {
            throw new Error("Browser does not support push.");
        }
        if (!(await isSupported())) throw new Error("Firebase Messaging not supported.");

        const permission = await Notification.requestPermission();
        if (permission !== "granted") return false;

        const registration = await navigator.serviceWorker.register(new URL(SW_PATH, window.location.href), { scope: "./" });
        await new Promise((resolve, reject) => {
            const worker = registration.installing || registration.waiting || registration.active;
            if (!worker) return reject(new Error("SW has no worker."));
            if (worker.state === "activated") return resolve();
            worker.addEventListener("statechange", () => { if (worker.state === "activated") resolve(); });
        });

        messaging = getMessaging(ensureApp());
        const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
        if (!token) throw new Error("No FCM token.");

        // Save to Supabase (best effort — the token is still usable locally if this fails).
        if (window.sb) {
            try {
                await window.sb.from("fcm_tokens").upsert({ token, platform: "web" }, { onConflict: "token" });
            } catch (e) {
                console.warn("Could not store push token:", e);
            }
        }

        notificationsEnabled = true;
        onMessage(messaging, (payload) => showForegroundNotification(payload));
        return true;
    } catch (error) {
        console.error("Notification error:", error);
        return false;
    }
}

// Ask once per week, never nag, and only when push is actually configured.
function checkNotificationPrompt() {
    if (!getVapidKey()) return;
    if (!("Notification" in window) || Notification.permission !== "default") return;
    if (document.getElementById("pushPrompt")) return;
    const dismissedAt = Number(localStorage.getItem("pulse.push_prompt_dismissed") || 0);
    if (dismissedAt && Date.now() - dismissedAt < 7 * 24 * 60 * 60 * 1000) return;

    const promptHTML = `
        <div id="pushPrompt" role="dialog" aria-label="Enable notifications" style="position: fixed; bottom: 88px; right: 20px; background: var(--surface); border: 1px solid var(--border); padding: 16px; border-radius: 12px; box-shadow: var(--shadow-lg); z-index: 9000; max-width: min(320px, calc(100vw - 32px)); display: flex; flex-direction: column; gap: 12px;">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                <strong style="color: var(--text); font-size: 1rem;">🔔 Stay Updated</strong>
                <button id="closePushPrompt" aria-label="Dismiss notifications prompt" style="background: none; border: none; cursor: pointer; font-size: 1.2rem; color: var(--muted); padding: 0 4px;">&times;</button>
            </div>
            <p style="font-size: 0.85rem; color: var(--muted); margin: 0;">Get daily AI engineering and founder news directly on your device.</p>
            <button id="enablePushPrompt" style="padding: 8px 16px; font-size: 0.9rem; width: 100%; cursor: pointer; border-radius: 8px; background: var(--accent); color: white; border: none;">Enable Notifications</button>
        </div>
    `;
    document.body.insertAdjacentHTML("beforeend", promptHTML);

    const dismiss = () => {
        document.getElementById("pushPrompt")?.remove();
        try { localStorage.setItem("pulse.push_prompt_dismissed", String(Date.now())); } catch { /* ignore */ }
    };
    document.getElementById("closePushPrompt")?.addEventListener("click", dismiss);
    document.getElementById("enablePushPrompt")?.addEventListener("click", async () => {
        document.getElementById("pushPrompt")?.remove();
        const ok = await enableNotifications();
        if (!ok) try { localStorage.setItem("pulse.push_prompt_dismissed", String(Date.now())); } catch { /* ignore */ }
    });
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(checkNotificationPrompt, 3000));
} else {
    setTimeout(checkNotificationPrompt, 3000);
}

// Expose for manual testing / future settings UI.
window.pulseEnableNotifications = enableNotifications;
