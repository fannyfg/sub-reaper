const MAX_BODY_BYTES = 1_000_000;
const VAULT_ID_PATTERN = /^[a-f0-9]{32}$/;

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "https://fannyfg.github.io,http://localhost:8000,http://127.0.0.1:8000")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
    "Access-Control-Allow-Methods": "GET,PUT,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

function json(request, env, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(request, env),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i += 1) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function bearerToken(request) {
  const header = request.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const match = url.pathname.match(/^\/vaults\/([a-f0-9]{32})$/);
    if (!match || !VAULT_ID_PATTERN.test(match[1])) {
      return json(request, env, { error: "Not found" }, 404);
    }

    const vaultId = match[1];
    const authToken = bearerToken(request);
    if (authToken.length < 32 || authToken.length > 256) {
      return json(request, env, { error: "Unauthorized" }, 401);
    }
    const authHash = await sha256Hex(authToken);

    if (request.method === "GET") {
      const row = await env.DB.prepare(
        "SELECT auth_hash, iv, ciphertext, version, updated_at FROM vaults WHERE id = ?"
      ).bind(vaultId).first();

      if (!row) return json(request, env, { error: "Vault not found" }, 404);
      if (!timingSafeEqual(row.auth_hash, authHash)) {
        return json(request, env, { error: "Unauthorized" }, 401);
      }

      return json(request, env, {
        vaultId,
        iv: row.iv,
        ciphertext: row.ciphertext,
        version: row.version,
        updatedAt: row.updated_at
      });
    }

    if (request.method === "PUT") {
      const contentLength = Number(request.headers.get("Content-Length") || 0);
      if (contentLength > MAX_BODY_BYTES) {
        return json(request, env, { error: "Vault too large" }, 413);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return json(request, env, { error: "Invalid JSON" }, 400);
      }

      const iv = typeof body.iv === "string" ? body.iv : "";
      const ciphertext = typeof body.ciphertext === "string" ? body.ciphertext : "";
      const expectedVersion = Number(body.expectedVersion || 0);
      if (!iv || !ciphertext || iv.length > 100 || ciphertext.length > MAX_BODY_BYTES) {
        return json(request, env, { error: "Invalid vault" }, 400);
      }
      if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
        return json(request, env, { error: "Invalid version" }, 400);
      }

      const existing = await env.DB.prepare(
        "SELECT auth_hash, version FROM vaults WHERE id = ?"
      ).bind(vaultId).first();
      const now = new Date().toISOString();

      if (!existing) {
        if (expectedVersion !== 0) {
          return json(request, env, { error: "Version conflict" }, 409);
        }
        await env.DB.prepare(
          `INSERT INTO vaults (id, auth_hash, iv, ciphertext, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, ?, ?)`
        ).bind(vaultId, authHash, iv, ciphertext, now, now).run();
        return json(request, env, { vaultId, version: 1, updatedAt: now }, 201);
      }

      if (!timingSafeEqual(existing.auth_hash, authHash)) {
        return json(request, env, { error: "Unauthorized" }, 401);
      }
      if (existing.version !== expectedVersion) {
        return json(request, env, { error: "Version conflict", version: existing.version }, 409);
      }

      const nextVersion = existing.version + 1;
      const result = await env.DB.prepare(
        `UPDATE vaults
         SET iv = ?, ciphertext = ?, version = ?, updated_at = ?
         WHERE id = ? AND version = ?`
      ).bind(iv, ciphertext, nextVersion, now, vaultId, expectedVersion).run();

      if (!result.meta?.changes) {
        return json(request, env, { error: "Version conflict" }, 409);
      }
      return json(request, env, { vaultId, version: nextVersion, updatedAt: now });
    }

    return json(request, env, { error: "Method not allowed" }, 405);
  }
};
