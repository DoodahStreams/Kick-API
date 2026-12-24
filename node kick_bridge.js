async function getCentrifugoAuth() {
    const baseHeaders = {
        'Accept': 'application/json',
        'Origin': 'https://kick.com',
        'Referer': `https://kick.com/${CHANNEL_NAME}`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    };

    const attempts = [
        { method: 'GET', url: 'https://web.kick.com/api/v1/realtime/auth/connection', headers: baseHeaders },
        { method: 'POST', url: 'https://web.kick.com/api/v1/realtime/auth/connection', headers: baseHeaders },
        {
            method: 'POST',
            url: 'https://web.kick.com/api/v1/realtime/auth/connection',
            headers: { ...baseHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ channel_id: BROADCASTER_USER_ID, chatroom_id: CHATROOM_ID })
        }
    ];

    let lastErr = '';
    for (const attempt of attempts) {
        const res = await fetch(attempt.url, {
            method: attempt.method,
            headers: attempt.headers,
            body: attempt.body
        });

        const text = await res.text().catch(() => '');
        if (!res.ok) {
            lastErr = `${attempt.method} HTTP ${res.status}: ${text.slice(0, 160)}`;
            console.log(`[Kick] Auth attempt failed (${lastErr})`);
            continue;
        }

        let json;
        try {
            json = JSON.parse(text);
        } catch {
            lastErr = `Invalid JSON: ${text.slice(0, 160)}`;
            continue;
        }

        const token = json?.data?.token || json?.token;
        const url =
            json?.data?.url ||
            json?.url ||
            json?.data?.websocket_url ||
            'wss://realtime.kick.com/connection/websocket';

        if (token) {
            console.log(`[Kick] Auth succeeded via ${attempt.method}!`);
            return { token, url };
        }
        lastErr = `No token in response: ${text.slice(0, 180)}`;
    }

    throw new Error(lastErr || 'All auth attempts failed');
}