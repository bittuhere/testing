# Arcade Hub by Bittuhere - Eaglercraft 26.4 Architecture & Setup Guide

This document contains the complete end-to-end setup guide for **Arcade Hub by Bittuhere**, integrating Eaglercraft 26.4 with **Cloudflare Workers** (Multi-Account Failover), **Render Node.js + Socket.IO** (Real-Time Presence & Chat), and **Cloud Firestore** (Shared Arcade Hub Database).

---

## 1. System Architecture Overview

```
                          ┌─────────────────────────┐
                          │   Arcade Hub Website    │
                          │   (Frontend & Auth)     │
                          └────────────┬────────────┘
                                       │ iframe / token
                                       ▼
                          ┌─────────────────────────┐
                          │  Eaglercraft 26.4 HTML  │
                          │  (Mobile UI & Keyboard) │
                          └─────┬─────────────┬─────┘
                                │             │
         GET/POST /v1/*         │             │  Socket.IO (WSS)
   ┌────────────────────────────┘             └────────────────────────────┐
   ▼                                                                       ▼
┌──────────────────────────────┐                         ┌──────────────────────────────┐
│  Cloudflare Worker Gateways  │                         │   Render Socket.IO Server    │
│  - Primary: Account 1        │                         │  - Real-time Presence        │
│  - Secondary: Account 2      │                         │  - Direct Messaging          │
│  - Fallback: Zeus Cloud      │                         │  - /health Self-Ping (12m)   │
└──────────────┬───────────────┘                         └──────────────┬───────────────┘
               │ REST API                                               │
               ▼                                                        ▼
┌───────────────────────────────────────────────────────────────────────────────────────┐
│                           Cloud Firestore Database                                    │
│             Collections: users | friends | friend_requests | chats                    │
└───────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Cloudflare Worker Setup (Auth & Handshake Gateway)

The Cloudflare Worker serves as the `zeusCloud.endpoint` gateway for Eaglercraft 26.4. It handles authentication, profile metadata, and friends list queries via Firestore REST API.

### File: `cloudflare-worker.js` (Included in workspace)

### Deployment Steps (Worker Account #1 & Account #2)
1. Log in to [Cloudflare Dashboard](https://dash.cloudflare.com/).
2. Go to **Workers & Pages** -> **Create Application** -> **Create Worker**.
3. Name your worker `arcade-hub-worker-1` (or `arcade-hub-worker-2` on your second account).
4. Paste the contents of `cloudflare-worker.js`.
5. Under **Settings** -> **Variables**, add:
   - `FIRESTORE_PROJECT_ID` = `arcade-hub-bittuhere` (or your Firebase Project ID).
6. Click **Save and Deploy**.
7. Note down your worker URLs (e.g., `https://arcade-hub-worker-1.your-subdomain.workers.dev`).

### Multi-Account Failover in `index.html`
In `index.html`, the client is pre-configured with the worker failover array:

```javascript
var WORKER_GATEWAYS = [
  "https://arcade-hub-worker-1.your-subdomain.workers.dev",
  "https://arcade-hub-worker-2.your-subdomain.workers.dev",
  "https://zeus.eaglercraft.com"
];
```

If Worker 1 reaches Cloudflare's free daily limit (100,000 requests/day), the client automatically falls back to Worker 2, and then to backup Zeus.

---

## 3. Render Node.js + Socket.IO Setup (Real-Time Chat & Presence)

Render hosts the persistent Socket.IO server (`render-server/`) for instant direct messaging and live online/in-game status.

### Files: `render-server/package.json` & `render-server/server.js`

### Deployment Steps on Render
1. Log in to [Render Dashboard](https://dashboard.render.com/).
2. Click **New +** -> **Web Service**.
3. Connect your GitHub repository containing the `render-server/` folder (or select Build from Git).
4. Set:
   - **Name**: `arcade-hub-realtime`
   - **Environment**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
   - **Instance Type**: `Free`
5. Click **Create Web Service**.
6. Render will assign an HTTPS URL: `https://arcade-hub-realtime.onrender.com`.

### Preventing Free-Tier 5-Minute Disconnects & Sleeping
- Render's free tier puts services to sleep after 15 minutes of inactivity.
- `server.js` includes an automatic self-ping interval every 12 minutes to `https://arcade-hub-realtime.onrender.com/health`.
- Keep-alive pings keep the service awake with zero cold starts for online players.

---

## 4. Cloud Firestore Schema (For Database Setup)

The following Firestore collections power both the Arcade Hub website and Eaglercraft 26.4:

### Collection 1: `users`
Document ID: `{userId}` (matches Arcade Hub user UID)
```json
{
  "username": "ShadowCraft76",
  "displayName": "Shadow Craft",
  "email": "user@example.com",
  "avatarUrl": "https://your-domain.com/skins/steve.png",
  "online": true,
  "lastSeenMs": 1798443300000,
  "createdAt": "2026-12-28T08:00:00Z"
}
```

### Collection 2: `users/{userId}/friends`
Document ID: `{friendUserId}`
```json
{
  "username": "CraftHero99",
  "name": "CraftHero99",
  "avatarUrl": null,
  "online": true,
  "server": "Arcade Hub Main",
  "singleplayer": false,
  "addedAt": 1798443300000
}
```

### Collection 3: `friend_requests`
Document ID: `{requestId}`
```json
{
  "fromUserId": "user_uid_123",
  "fromUsername": "ShadowCraft76",
  "toUserId": "friend_uid_456",
  "toUsername": "CraftHero99",
  "status": "pending",
  "createdAt": 1798443300000
}
```

### Collection 4: `chats/{chatId}/messages`
Document ID: `{messageId}`
```json
{
  "senderId": "user_uid_123",
  "senderUsername": "ShadowCraft76",
  "message": "Hey! Want to play Survival?",
  "timestamp": 1798443300000
}
```

---

## 5. Connecting Custom Minecraft Servers

To connect Eaglercraft 26.4 to your own Minecraft Java Edition server:

### Option A: Using EaglerxBungee / EaglerxServer (Recommended)
1. Install [EaglerxBungee](https://github.com/lax1dude/eaglerxserver) on your BungeeCord, Velocity, or Spigot server.
2. Configure EaglerxBungee to open a WebSocket listener on a SSL domain (e.g. `wss://mc.your-domain.com`).
3. In `index.html`, add your server to `window.eaglercraftXOpts.servers`:

```javascript
window.eaglercraftXOpts.servers = [
  { addr: "wss://mc.your-domain.com", name: "Arcade Hub Server" }
];
```

### Option B: Socket.io / WebSocket TCP Proxy
If using a custom Node.js Socket.io or WebSocket proxy, ensure the bridge forwards raw Minecraft protocol packets over WebSocket frames (`wss://`).

---

## 6. Eaglercraft 26.4 Integration & Preset Enhancements

The provided `index.html` file in `builds-fixed/` and `eaglercraft-26.4-keyboard.zip` contains:
1. **Auto-Opened Edit Profile Screen**: Opens `EditProfile` on initial boot.
2. **Auto-Generated Username**: Pre-seeds a cool username while keeping `hide_default_username_warning: false` so username warning screens remain active.
3. **200% Max Sensitivity**: Pre-seeded in `eaglerfast.native.26.options.txt` for fast mobile touch-look controls.
4. **Zero Canvas Shift**: Enforced `#ef-canvas { transform: none !important; }` to eliminate black bottom bar shifts.
5. **Custom Mobile Keyboard**: Floating, draggable, resizable keyboard with glide typing, accent popups, and haptic feedback.
