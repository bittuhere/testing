# Arcade Hub by Bittuhere - Eaglercraft 26.4 Architecture & Setup Guide

This document contains the complete end-to-end setup guide for **Arcade Hub by Bittuhere**, integrating Eaglercraft 26.4 with **Cloudflare Workers** (Multi-Account Failover), **Render Node.js + Socket.IO** (Real-Time Presence & Chat), and **Cloud Firestore** (Shared Arcade Hub Database).

---

## 1. System Architecture Overview

Do not deploy the upstream Eaglercraft worker or unvetted gateways without a security audit. Deploy the Arcade Hub Cloudflare Worker Gateway using `wrangler@4 deploy` or through the Cloudflare Dashboard.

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

The Cloudflare Worker serves as the `zeusCloud.endpoint` gateway for Eaglercraft 26.4. Deploy using `wrangler@4 deploy` or the Cloudflare Dashboard.

### File: `workers/eagler-zeus/src/index.js`

### Deployment Steps
1. Install Wrangler CLI: `npm install -g wrangler@4`
2. Run deployment: `wrangler@4 deploy`
3. Under **Settings** -> **Variables**, set `FIRESTORE_PROJECT_ID` and `FIREBASE_WEB_API_KEY`.

---

## 3. Render Node.js + Socket.IO Setup (Real-Time Chat & Presence)

Render hosts the persistent Socket.IO server (`server/`) for instant direct messaging and live online/in-game status.

### Deployment Steps on Render
1. Log in to [Render Dashboard](https://dashboard.render.com/).
2. Click **New +** -> **Web Service**.
3. Connect your GitHub repository containing the `server/` folder.
4. Set **Start Command**: `node server.js`.

---

## 4. Cloud Firestore Schema

Collections: `users`, `friends`, `friend_requests`, `chats`.
