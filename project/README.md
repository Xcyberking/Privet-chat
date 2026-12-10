# Privet Chat

React + Vite chat application using Firebase Authentication and Cloud Firestore.

## 1. Configure Firebase

Create a Firebase Web App and add the following variables to a local `.env` file in this `project/` directory. For Vercel, add them under **Project → Settings → Environment Variables**, then redeploy.

```env
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_DATABASE_URL=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_MEASUREMENT_ID=
VITE_ADMIN_EMAIL=admin@example.com
```

Only the first six values (API key, auth domain, project ID, storage bucket, sender ID and app ID) are required by this app. Database URL and measurement ID are optional.

## 2. Enable sign-in providers

In Firebase Console → Authentication → Sign-in method, enable:
- Email/Password
- Google

For Google sign-in, add your deployed hostname (for example, `your-project.vercel.app`) to Authentication → Settings → Authorized domains. Also configure the OAuth consent screen / support email in the Google provider settings.

## 3. Firestore

Create a Cloud Firestore database and configure rules for the app's `users`, `chats`, `requests`, and message data. The client requires authenticated users to read/write only the records they are permitted to access. Do not use open production rules such as `allow read, write: if true`.

## 4. Run locally

```bash
npm install
cp .env.example .env
# Fill in the Firebase values in .env
npm run dev
```

Build with `npm run build`; check code with `npm run lint`.

## Security note

Firebase web configuration is client-side configuration, not a server secret. The `VITE_` variables are exposed to the browser at build time. Never place Firebase Admin SDK credentials, service-account JSON, private keys, or other server secrets in these variables.


## 5. Admin panel and chat auto-delete

Set `VITE_ADMIN_EMAIL` in the Vercel environment variables to the exact admin sign-in email. This displays the ADMIN badge and the admin panel entry in the UI. The same email must be configured on the trusted Cloud Functions side; the frontend variable alone does not grant permissions.

Deploy the secure backend from the `project/` directory:

```bash
npm install -g firebase-tools
cd project/functions
npm install
cp .env.example .env
# Edit .env and set ADMIN_EMAIL to the same address as VITE_ADMIN_EMAIL
cd ..
firebase login
firebase use --add
firebase deploy --only functions
```

The Cloud Functions use Firebase Admin SDK to enable/disable Authentication accounts and permanently delete a user's Auth account, profile, chats, nested messages, and requests. Admin actions are verified server-side against `ADMIN_EMAIL`; the configured admin account cannot be disabled or deleted from the panel.

Users can set a chat auto-delete timer in Settings (0 turns it off; 1–8760 hours sets it). Expiry is stored in Firestore and processed by an hourly scheduled Cloud Function, so it runs even when the user is offline. Scheduled Functions require a Firebase project on the Blaze billing plan and may incur Google Cloud charges. Check Firebase/Google Cloud pricing before deploying.

## 6. Firestore security

Use production Firestore rules that restrict profile, chat, request and message access to authenticated users and chat participants. Cloud Functions bypass client rules using the Admin SDK. Never expose service-account credentials in Vite variables or the browser.

## 7. Internal bot platform

Privet-chat includes an in-app bot manager. These bots run **only inside Privet-chat**; this feature does not connect to Telegram or send messages to external services.

- Every signed-in user can create and manage their own bots.
- The configured admin sees the **BotFather** owner panel and can view/manage all bots.
- Bot usernames are unique. Bot tokens are generated on creation and regeneration; only a SHA-256 hash is stored server-side, and the raw token is shown once.
- Bots support `/start`, `/help`, custom text commands, keyword auto-replies, welcome messages, and a fallback response.
- Users can discover active public bots and test/chat with them inside the Bots screen.
- Server-side Cloud Functions enforce bot ownership and admin permissions. Do not add client-side Firestore write access to the `internalBots` collection.

Set the same admin email in both places:
- Vercel: `VITE_ADMIN_EMAIL`
- `project/functions/.env`: `ADMIN_EMAIL`

Then deploy the updated functions from `project/`:

```bash
cd project/functions
npm install
cd ..
firebase deploy --only functions
```

The frontend deploy is handled by the existing Vercel project. Bot operations will show a Functions deployment error until the updated Cloud Functions are deployed.

## 8. External Bot API (Python / JavaScript / PHP / any HTTP client)

Every internal bot has its own private API token. Any program that can make HTTPS POST requests can receive messages and reply: Python, Node.js, PHP, Java, Go, Ruby, or another language. The external worker can be hosted on any public hosting provider. The bot itself and its user conversations remain inside Privet-chat.

This is Privet-chat's own API; it is not the Telegram Bot API and Telegram tokens or Telegram SDKs are not interchangeable.

### API base URL

```text
https://us-central1-<FIREBASE_PROJECT_ID>.cloudfunctions.net/internalBotApi/v1
```

Every method is an HTTPS POST endpoint. Send JSON in the request body and the bot token in this header:

```text
Authorization: Bearer <YOUR_PRIVET_CHAT_BOT_TOKEN>
Content-Type: application/json
```

### Supported methods

- `getMe` — validate token and activate external-worker mode.
- `getUpdates` — polling mode; read queued user messages. Pass `offset` as the last processed `update_id + 1`.
- `setWebhook` — switch to webhook mode using a public HTTPS endpoint. Optional `secret_token` is sent in `X-Privet-Secret-Token`.
- `deleteWebhook` — disable webhook and return to polling.
- `getWebhookInfo` — inspect webhook delivery status.
- `sendMessage` — send a text reply to a `chat_id` received in an update.
- `sendPhoto` — send an image from a public HTTPS URL.
- `sendDocument` — send a document from a public HTTPS URL.
- `setMyCommands` / `getMyCommands` — save and read bot command descriptions.
- `getBotStats` — read basic message/start statistics.

A polling update has this shape:

```json
{
  "update_id": 1780000000000000,
  "message": {
    "message_id": "message-document-id",
    "date": 1780000000,
    "chat": { "id": "opaque-chat-id", "type": "private" },
    "from": { "id": "opaque-chat-id", "is_bot": false },
    "text": "Hello bot"
  }
}
```

### Python polling example

```python
import time
import requests

API = "https://us-central1-<FIREBASE_PROJECT_ID>.cloudfunctions.net/internalBotApi/v1"
TOKEN = "<YOUR_PRIVET_CHAT_BOT_TOKEN>"
HEADERS = {"Authorization": f"Bearer {TOKEN}"}
offset = 0

while True:
    response = requests.post(
        f"{API}/getUpdates",
        headers=HEADERS,
        json={"offset": offset, "limit": 50},
        timeout=25,
    )
    response.raise_for_status()
    for update in response.json()["result"]:
        message = update["message"]
        chat_id = message["chat"]["id"]
        text = message.get("text", "")
        requests.post(
            f"{API}/sendMessage",
            headers=HEADERS,
            json={"chat_id": chat_id, "text": f"You said: {text}"},
            timeout=15,
        ).raise_for_status()
        offset = update["update_id"] + 1
    time.sleep(2)
```

### JavaScript / Node.js example

```js
const API = "https://us-central1-<FIREBASE_PROJECT_ID>.cloudfunctions.net/internalBotApi/v1";
const TOKEN = process.env.PRIVET_BOT_TOKEN;

async function api(method, body = {}) {
  const response = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.description || response.statusText);
  return data.result;
}

async function run() {
  let offset = 0;
  while (true) {
    const updates = await api("getUpdates", { offset, limit: 50 });
    for (const update of updates) {
      const message = update.message;
      await api("sendMessage", {
        chat_id: message.chat.id,
        text: `You said: ${message.text || ""}`
      });
      offset = update.update_id + 1;
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}
run().catch(console.error);
```

### PHP cURL example

```php
<?php
$api = "https://us-central1-<FIREBASE_PROJECT_ID>.cloudfunctions.net/internalBotApi/v1";
$token = getenv("PRIVET_BOT_TOKEN");

function botApi($api, $token, $method, $payload = []) {
    $ch = curl_init("$api/$method");
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => [
            "Authorization: Bearer $token",
            "Content-Type: application/json"
        ],
        CURLOPT_POSTFIELDS => json_encode($payload),
        CURLOPT_TIMEOUT => 20
    ]);
    $raw = curl_exec($ch);
    if ($raw === false) throw new RuntimeException(curl_error($ch));
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $data = json_decode($raw, true);
    if ($status >= 400 || empty($data["ok"])) {
        throw new RuntimeException($data["description"] ?? "Bot API request failed");
    }
    return $data["result"];
}

$updates = botApi($api, $token, "getUpdates", ["offset" => 0, "limit" => 50]);
foreach ($updates as $update) {
    $message = $update["message"];
    botApi($api, $token, "sendMessage", [
        "chat_id" => $message["chat"]["id"],
        "text" => "You said: " . ($message["text"] ?? "")
    ]);
}
?>
```

### Security and operation notes

- Keep bot tokens in server-side environment variables or secret managers. Never put them in browser JavaScript, GitHub commits, or public repositories.
- Tokens are stored as SHA-256 hashes and can be regenerated from the bot manager; regeneration invalidates the old token.
- API access is limited to 120 requests per bot per minute.
- Webhooks require public HTTPS and are blocked if the hostname resolves to a private/local IP. Webhook redirects are not followed.
- Webhook requests include `X-Privet-Bot-Id`, `X-Privet-Signature` and optional `X-Privet-Secret-Token` headers.
- The signature is HMAC-SHA256 of the raw JSON body, keyed by SHA-256 of the bot token. Verify it on your webhook server.
- The bot's first `getMe` or `getUpdates` request activates external-worker mode. After that, the in-app chat queues incoming messages for the external bot instead of generating the built-in fallback reply.
- Polling and webhook modes cannot be active simultaneously. Use `deleteWebhook` before switching back to polling.
