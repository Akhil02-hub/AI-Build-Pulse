const { JWT } = require("google-auth-library");

/* Supabase connection details are injected through environment variables (GitHub secrets):
   SUPABASE_URL and SUPABASE_ANON_KEY — same values as config.js. */
const SUPA_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPA_KEY = process.env.SUPABASE_ANON_KEY || "";

let saStr = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!saStr) {
    console.error("❌ CRASH ERROR: The GitHub Secret FIREBASE_SERVICE_ACCOUNT is empty.");
    process.exit(1);
}

saStr = saStr.trim();
if (saStr.startsWith("ewogIC")) {
    saStr = Buffer.from(saStr, 'base64').toString('utf8');
}

let sa;
try { sa = JSON.parse(saStr); }
catch (e) { console.error("❌ CRASH ERROR: Secret is not valid JSON."); process.exit(1); }

if (!sa.private_key || !sa.client_email || !sa.project_id) {
    console.error("❌ CRASH ERROR: Service account is missing private_key/client_email/project_id.");
    process.exit(1);
}
sa.private_key = sa.private_key.replace(/\\n/g, '\n');

const TITLE = process.argv[2] || "AI Pulse";
const BODY = process.argv[3] || "Update";
const LINK = process.argv[4] || "https://aibuildpulse.vercel.app/";

async function sendMessage(accessToken, message) {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message })
    });
    if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.warn(`⚠️  FCM rejected a message (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    return res.ok;
}

async function getWebTokens() {
    if (!SUPA_URL || !SUPA_KEY) {
        console.warn("⚠️  SUPABASE_URL / SUPABASE_ANON_KEY not set — skipping web push tokens.");
        return [];
    }
    try {
        const res = await fetch(`${SUPA_URL}/rest/v1/fcm_tokens?select=token&enabled=eq.true`, {
            headers: { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        return Array.isArray(data) ? data.map(r => r.token).filter(Boolean) : [];
    } catch (err) {
        console.warn("⚠️  Could not load FCM tokens:", err.message);
        return [];
    }
}

(async () => {
    try {
        const jwt = new JWT({
            email: sa.client_email,
            key: sa.private_key,
            scopes: ["https://www.googleapis.com/auth/cloud-platform"]
        });
        const { access_token } = await jwt.getAccessToken();

        const tokens = await getWebTokens();
        let sent = 0;
        for (const token of tokens) {
            const ok = await sendMessage(access_token, {
                token,
                notification: { title: TITLE, body: BODY },
                webpush: { fcmOptions: { link: LINK } }
            });
            if (ok) sent++;
        }
        if (tokens.length) console.log(`✅ Sent to ${sent}/${tokens.length} Web users.`);

        // Send to APK users via the "all" topic
        console.log("Sending to APK users...");
        const okTopic = await sendMessage(access_token, {
            topic: "all",
            notification: { title: TITLE, body: BODY }
        });
        console.log(okTopic ? "✅ Sent to APK Broadcast." : "⚠️  APK broadcast failed.");
    } catch (err) {
        console.error("❌ CRASH ERROR:", err.message);
        process.exit(1);
    }
})();
