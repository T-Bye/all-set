interface Env {
  DB: {
    prepare(query: string): {
      bind(...values: unknown[]): {
        first<T = Record<string, unknown>>(): Promise<T | null>;
        all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
        run(): Promise<{ success: boolean }>;
      };
    };
  };
}

interface SyncAccountRow {
  user_id: string;
  enabled: number;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

async function sha256Hex(raw: string): Promise<string> {
  const bytes = new TextEncoder().encode(raw);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function authenticate(req: Request, env: Env): Promise<SyncAccountRow | null> {
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const hash = await sha256Hex(token);
  const account = await env.DB.prepare(
    "SELECT user_id, enabled FROM sync_accounts WHERE token_hash = ?"
  )
    .bind(hash)
    .first<SyncAccountRow>();
  if (!account || account.enabled !== 1) return null;
  return account;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(req.url);

    if (url.pathname === "/v1/health") {
      return json({ ok: true, service: "all-set-cloud-sync", version: "0.2.0" });
    }

    const account = await authenticate(req, env);
    if (!account) {
      return json({ error: "UNAUTHORIZED" }, 401);
    }

    if (url.pathname === "/v1/sync/push" && req.method === "POST") {
      const body = (await req.json()) as {
        deviceId?: string;
        snapshot?: Record<string, unknown>;
      };
      if (!body.snapshot || typeof body.snapshot !== "object") {
        return json({ error: "INVALID_SNAPSHOT" }, 400);
      }
      const now = Date.now();
      const deviceId = body.deviceId ?? "unknown";
      const schemaVersion = Number(body.snapshot.schemaVersion ?? 3);

      await env.DB.prepare(
        "INSERT INTO sync_snapshots (user_id, device_id, schema_version, payload_json, created_at) VALUES (?, ?, ?, ?, ?)"
      )
        .bind(account.user_id, deviceId, schemaVersion, JSON.stringify(body.snapshot), now)
        .run();

      // 仅保留最近 30 天历史版本
      const cutoff = now - 30 * 24 * 3600 * 1000;
      await env.DB.prepare(
        "DELETE FROM sync_snapshots WHERE user_id = ? AND created_at < ?"
      )
        .bind(account.user_id, cutoff)
        .run();

      return json({ ok: true, syncedAt: now });
    }

    if (url.pathname === "/v1/sync/pull" && req.method === "GET") {
      const latest = await env.DB.prepare(
        "SELECT device_id, payload_json, created_at FROM sync_snapshots WHERE user_id = ? ORDER BY created_at DESC LIMIT 1"
      )
        .bind(account.user_id)
        .first<{ device_id: string; payload_json: string; created_at: number }>();

      if (!latest) return json({ ok: true, snapshot: null });
      return json({
        ok: true,
        deviceId: latest.device_id,
        syncedAt: latest.created_at,
        snapshot: JSON.parse(latest.payload_json),
      });
    }

    if (url.pathname === "/v1/sync/history" && req.method === "GET") {
      const rows = await env.DB.prepare(
        "SELECT id, device_id, schema_version, created_at FROM sync_snapshots WHERE user_id = ? ORDER BY created_at DESC LIMIT 30"
      )
        .bind(account.user_id)
        .all();
      return json({ ok: true, history: rows.results });
    }

    return json({ error: "NOT_FOUND" }, 404);
  },
};
