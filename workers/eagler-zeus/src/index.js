/**
 * Cloudflare Worker Gateway for Arcade Hub by Bittuhere (Eaglercraft 26.4 zeusCloud)
 * ---------------------------------------------------------------------------------
 * Handles Auth, Profile & Handshake requests from Eaglercraft 26.4.
 * Interacts with Cloud Firestore via REST API for persistent Arcade Hub data.
 */

export default {
  async fetch(request, env, ctx) {
    // Handle CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type, Zeus-Client",
          "Access-Control-Max-Age": "86400"
        }
      });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/v1\//, "/");
    const authHeader = request.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();

    const headers = {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store"
    };

    // Health check endpoint
    if (path === "/health" || path === "/v1/health") {
      return new Response(JSON.stringify({ status: "ok", worker: "active", timestamp: Date.now() }), { status: 200, headers });
    }

    // 1. Account Info (/account)
    if (path === "/account" && request.method === "GET") {
      const user = await resolveUserFromToken(token, env);
      if (!user) {
        return new Response(JSON.stringify({ error: "UNAUTHORIZED" }), { status: 401, headers });
      }
      return new Response(JSON.stringify({
        account: {
          id: user.uid,
          name: user.username || user.displayName || "ArcadePlayer",
          username: user.username || "ArcadePlayer",
          email: user.email || ""
        }
      }), { status: 200, headers });
    }

    // 2. Profile (/social/profile)
    if (path === "/social/profile" && request.method === "GET") {
      const user = await resolveUserFromToken(token, env);
      if (!user) {
        return new Response(JSON.stringify({ error: "UNAUTHORIZED" }), { status: 401, headers });
      }
      return new Response(JSON.stringify({
        username: user.username || "ArcadePlayer",
        firstName: user.firstName || "Arcade",
        lastName: user.lastName || "Player",
        nameVisibility: "everyone",
        avatarUrl: user.avatarUrl || null,
        usernameChangeAvailableAtMs: null
      }), { status: 200, headers });
    }

    // 3. Update Profile (/social/profile)
    if (path === "/social/profile" && (request.method === "PUT" || request.method === "PATCH")) {
      const user = await resolveUserFromToken(token, env);
      if (!user) {
        return new Response(JSON.stringify({ error: "UNAUTHORIZED" }), { status: 401, headers });
      }
      try {
        const body = await request.json();
        if (body.username) {
          await updateFirestoreUser(user.uid, { username: body.username }, env);
        }
        return new Response(JSON.stringify({ status: "success" }), { status: 200, headers });
      } catch (e) {
        return new Response(JSON.stringify({ error: "BAD_REQUEST" }), { status: 400, headers });
      }
    }

    // 4. Friends List (/social/friends)
    if (path === "/social/friends" && request.method === "GET") {
      const user = await resolveUserFromToken(token, env);
      if (!user) {
        return new Response(JSON.stringify({ error: "UNAUTHORIZED" }), { status: 401, headers });
      }
      const friends = await fetchFirestoreFriends(user.uid, env);
      return new Response(JSON.stringify({ friends }), { status: 200, headers });
    }

    // Default 404 fallback
    return new Response(JSON.stringify({ error: "NOT_FOUND" }), { status: 404, headers });
  }
};

/**
 * Resolves user from Arcade Hub session token / Firestore REST API
 */
async function resolveUserFromToken(token, env) {
  if (!token) {
    // Guest fallback for demo/testing
    return { uid: "guest_user", username: "ArcadeGuest", displayName: "Arcade Guest" };
  }
  const project = env.FIRESTORE_PROJECT_ID || "arcade-hub-bittuhere";
  try {
    const res = await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${token}`);
    if (!res.ok) return { uid: token, username: "Player_" + token.slice(0, 6) };
    const doc = await res.json();
    const fields = doc.fields || {};
    return {
      uid: token,
      username: fields.username?.stringValue || "ArcadePlayer",
      displayName: fields.displayName?.stringValue || "Arcade Player",
      email: fields.email?.stringValue || ""
    };
  } catch (e) {
    return { uid: token, username: "ArcadePlayer" };
  }
}

/**
 * Fetch friends from Firestore REST API
 */
async function fetchFirestoreFriends(uid, env) {
  const project = env.FIRESTORE_PROJECT_ID || "arcade-hub-bittuhere";
  try {
    const res = await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/friends`);
    if (!res.ok) return [];
    const data = await res.json();
    const docs = data.documents || [];
    return docs.map(d => {
      const f = d.fields || {};
      const fUid = d.name.split("/").pop();
      return {
        person: {
          userId: fUid,
          username: f.username?.stringValue || "Friend",
          name: f.name?.stringValue || "Friend",
          avatarUrl: f.avatarUrl?.stringValue || null,
          hasProfile: true,
          presence: {
            status: f.online?.booleanValue ? "online" : "offline",
            lastSeenMs: Number(f.lastSeenMs?.integerValue || Date.now()),
            server: f.server?.stringValue || null,
            singleplayer: f.singleplayer?.booleanValue || false
          }
        }
      };
    });
  } catch (e) {
    return [];
  }
}

/**
 * Update user document in Firestore REST API
 */
async function updateFirestoreUser(uid, data, env) {
  const project = env.FIRESTORE_PROJECT_ID || "arcade-hub-bittuhere";
  const fields = {};
  if (data.username) fields.username = { stringValue: data.username };
  try {
    await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}?updateMask.fieldPaths=username`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields })
    });
  } catch (e) {}
}
