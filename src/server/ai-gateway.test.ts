/**
 * P4-T01 — AI Gateway service tests (real SQLite database).
 *
 * Covers every gateway rule:
 * - simulated mode works offline and logs usage honestly (cost 0)
 * - the Kill Switch refuses + logs every call, and the switch is audited
 * - the daily plan cap refuses with `blocked_limit` and refused calls never
 *   consume quota
 * - live mode: provider success, provider failure, fallback chain, timeout,
 *   unconfigured base URL (against local HTTP stubs, never the real net)
 * - image analysis: simulated result never pretends to see the image; live
 *   result is parsed leniently
 * - admin config updates and the admin role check
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";
import * as schema from "@/data/schema";

const dbPath = path.join(os.tmpdir(), `health-p4t01-${Date.now()}.db`);
process.env.DATABASE_PATH = dbPath;

type GatewayModule = typeof import("./ai-gateway");
let gateway: GatewayModule;
let adminAuth: typeof import("./admin-auth");
let sqlite: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;

const USER = "user_p4t01";
const OTHER = "user_p4t01_other";
const ADMIN = "admin_p4t01";

/** The AI env vars — every test sets exactly what it needs. */
const AI_ENV_KEYS = [
  "AI_PROVIDER_API_KEY",
  "AI_PROVIDER_BASE_URL",
  "AI_PROVIDER_NAME",
  "AI_FALLBACK_API_KEY",
  "AI_FALLBACK_BASE_URL",
  "AI_FALLBACK_NAME",
  "AI_TEXT_MODEL",
  "AI_IMAGE_MODEL",
  "AI_REQUEST_TIMEOUT_MS",
  "AI_TEXT_COST_IN_MICRO_PER_M",
  "AI_TEXT_COST_OUT_MICRO_PER_M",
  "AI_IMAGE_COST_MICRO",
];
const savedEnv = new Map<string, string | undefined>();

function clearAiEnv() {
  for (const key of AI_ENV_KEYS) delete process.env[key];
}

/* -------------------------------------------------------- HTTP stubs */

interface Stub {
  url: string;
  requests: Array<Record<string, unknown>>;
  close: () => Promise<void>;
}

/** A local OpenAI-compatible /chat/completions stub. */
async function startStub(
  handler: (body: Record<string, unknown>) => { status?: number; json: unknown },
): Promise<Stub> {
  const requests: Array<Record<string, unknown>> = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      let body: Record<string, unknown> = {};
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        /* keep empty */
      }
      requests.push(body);
      const result = handler(body);
      res.writeHead(result.status ?? 200, { "content-type": "application/json" });
      res.end(JSON.stringify(result.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

/** A stub that accepts the connection but never answers (for timeout). */
async function startHangingStub(): Promise<Stub> {
  const server = http.createServer(() => {
    /* never respond */
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests: [],
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

function okChat(text: string, promptTokens = 10, completionTokens = 5) {
  return {
    json: {
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
    },
  };
}

/* ---------------------------------------------------------------- setup */

beforeAll(async () => {
  sqlite = new Database(dbPath);
  sqlite.pragma("foreign_keys = ON");
  migrate(drizzle(sqlite, { schema }), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = drizzle(sqlite, { schema });

  await db.insert(schema.users).values([
    { id: USER, phone: "+989120000001", timezone: "Asia/Tehran", locale: "fa" },
    { id: OTHER, phone: "+989120000002", timezone: "Asia/Tehran", locale: "fa" },
    { id: ADMIN, phone: "+989120000003", timezone: "Asia/Tehran", locale: "fa" },
  ]);

  const [superRole] = await db
    .select()
    .from(schema.adminRoles)
    .where(eq(schema.adminRoles.key, "super_admin"))
    .limit(1);
  if (!superRole) {
    await db.insert(schema.adminRoles).values({
      id: "role_super_admin",
      key: "super_admin",
      nameFa: "مدیر کل",
      isSystem: true,
    });
  }
  const role = superRole ?? (await db.select().from(schema.adminRoles).where(eq(schema.adminRoles.key, "super_admin")).limit(1))[0];
  await db.insert(schema.userAdminRoles).values({ userId: ADMIN, roleId: role.id });

  // Free plan with a daily AI cap of 2; Pro plan unlimited.
  const [freePlan] = await db
    .select()
    .from(schema.subscriptionPlans)
    .where(eq(schema.subscriptionPlans.key, "free"))
    .limit(1);
  if (freePlan) {
    await db
      .update(schema.subscriptionPlans)
      .set({ limitsJson: JSON.stringify({ aiRequestsPerDay: 2 }) })
      .where(eq(schema.subscriptionPlans.id, freePlan.id));
  } else {
    const [created] = await db
      .insert(schema.subscriptionPlans)
      .values({
        id: "plan_free_p4t01",
        key: "free",
        nameFa: "رایگان",
        limitsJson: JSON.stringify({ aiRequestsPerDay: 2 }),
        sortOrder: 0,
        isActive: true,
      })
      .returning({ id: schema.subscriptionPlans.id });
    await db.insert(schema.subscriptions).values({
      id: "sub_p4t01_user",
      userId: USER,
      planId: created.id,
      status: "active",
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3600 * 1000),
    });
  }

  gateway = await import("./ai-gateway");
  adminAuth = await import("./admin-auth");
});

afterAll(async () => {
  sqlite.close();
  fs.rmSync(dbPath, { force: true });
});

beforeEach(async () => {
  // Reset gateway config + kill switch + usage logs between tests.
  await db.update(schema.aiGatewaySettings).set({
    killSwitchActive: false,
    textModel: "",
    imageModel: "",
    provider: "",
    baseUrl: "",
    updatedAt: new Date(),
  });
  await db.delete(schema.aiUsageLogs);
  clearAiEnv();
});

afterEach(() => {
  clearAiEnv();
});

async function usageRows(userId: string) {
  return db
    .select()
    .from(schema.aiUsageLogs)
    .where(eq(schema.aiUsageLogs.userId, userId))
    .orderBy(schema.aiUsageLogs.createdAt);
}

/* ----------------------------------------------------------- simulated */

describe("P4-T01 AI Gateway — simulated mode (no provider key)", () => {
  it("reports status and completes text offline, logging honest usage", async () => {
    const status = await gateway.getGatewayStatus();
    expect(status.mode).toBe("simulated");
    expect(status.killSwitchActive).toBe(false);
    expect(status.textModel).toBe("gpt-4o-mini");

    const result = await gateway.completeText({
      userId: USER,
      feature: "chat",
      messages: [{ role: "user", content: "امروز چقدر پروتئین خوردم؟" }],
    });
    expect(result.ok).toBe(true);
    expect(result.provider).toBe("simulated");
    expect(result.text).toContain("شبیه‌ساز");
    expect(result.costMicroUsd).toBe(0);
    expect(result.requestId).toBeTruthy();

    const rows = await usageRows(USER);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("success");
    expect(rows[0].provider).toBe("simulated");
    expect(rows[0].feature).toBe("chat");
    expect(rows[0].tokensIn).toBeGreaterThan(0);
    expect(rows[0].costMicroUsd).toBe(0);
    expect(rows[0].requestId).toBe(result.requestId);
  });

  it("image analysis in simulated mode never pretends to see the image", async () => {
    const result = await gateway.analyzeImage({
      userId: USER,
      feature: "photo_analysis",
      imageBase64: "iVBORw0KGgo=",
      mimeType: "image/png",
      prompt: "این غذا چیست؟",
    });
    expect(result.ok).toBe(true);
    expect(result.simulated).toBe(true);
    expect(result.analysis).toBeNull();
    expect(result.content).toBeNull();
    expect(result.provider).toBe("simulated");

    const rows = await usageRows(USER);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("success");
    expect(rows[0].feature).toBe("photo_analysis");
  });
});

/* ---------------------------------------------------------- kill switch */

describe("P4-T01 AI Gateway — Kill Switch", () => {
  it("refuses every call while active and logs blocked_kill_switch", async () => {
    await gateway.setKillSwitch(true, ADMIN);

    const text = await gateway.completeText({
      userId: USER,
      feature: "chat",
      messages: [{ role: "user", content: "hello" }],
    });
    expect(text.ok).toBe(false);
    expect(text.code).toBe("AI_DISABLED");
    expect(text.messageFa).toContain("خاموش");

    const image = await gateway.analyzeImage({
      userId: USER,
      feature: "photo_analysis",
      imageBase64: "iVBORw0KGgo=",
      mimeType: "image/png",
      prompt: "x",
    });
    expect(image.ok).toBe(false);
    expect(image.code).toBe("AI_DISABLED");

    const rows = await usageRows(USER);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === "blocked_kill_switch")).toBe(true);
    expect(rows.every((r) => r.errorCode === "AI_DISABLED")).toBe(true);
  });

  it("switching it back off restores service", async () => {
    await gateway.setKillSwitch(true, ADMIN);
    await gateway.setKillSwitch(false, ADMIN);
    const result = await gateway.completeText({
      userId: USER,
      feature: "chat",
      messages: [{ role: "user", content: "hello" }],
    });
    expect(result.ok).toBe(true);
  });

  it("writes an audit log entry for every toggle", async () => {
    await gateway.setKillSwitch(true, ADMIN);
    const [row] = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, "ai.kill_switch"))
      .orderBy(schema.auditLogs.createdAt);
    expect(row).toBeDefined();
    expect(row.actorUserId).toBe(ADMIN);
    expect(row.entityType).toBe("ai_gateway_settings");
    expect(row.afterJson).toContain("true");
  });

  it("kill-switch calls never consume the user's daily quota", async () => {
    await gateway.setKillSwitch(true, ADMIN);
    await gateway.completeText({
      userId: USER,
      feature: "chat",
      messages: [{ role: "user", content: "x" }],
    });
    await gateway.setKillSwitch(false, ADMIN);

    // The free plan allows 2 real calls — both must still be available.
    expect((await gateway.completeText({ userId: USER, feature: "chat", messages: [{ role: "user", content: "1" }] })).ok).toBe(true);
    expect((await gateway.completeText({ userId: USER, feature: "chat", messages: [{ role: "user", content: "2" }] })).ok).toBe(true);
    const third = await gateway.completeText({ userId: USER, feature: "chat", messages: [{ role: "user", content: "3" }] });
    expect(third.ok).toBe(false);
    expect(third.code).toBe("AI_LIMIT_EXCEEDED");
  });
});

/* ------------------------------------------------------------- daily cap */

describe("P4-T01 AI Gateway — daily plan cap", () => {
  it("refuses with blocked_limit once the plan cap is reached", async () => {
    // Free plan: aiRequestsPerDay = 2.
    for (let i = 0; i < 2; i++) {
      const result = await gateway.completeText({
        userId: USER,
        feature: "chat",
        messages: [{ role: "user", content: `call ${i}` }],
      });
      expect(result.ok).toBe(true);
    }
    const over = await gateway.completeText({
      userId: USER,
      feature: "chat",
      messages: [{ role: "user", content: "one more" }],
    });
    expect(over.ok).toBe(false);
    expect(over.code).toBe("AI_LIMIT_EXCEEDED");
    expect(over.messageFa).toContain("سقف");

    const rows = await usageRows(USER);
    const blocked = rows.filter((r) => r.status === "blocked_limit");
    expect(blocked).toHaveLength(1);
    expect(blocked[0].errorCode).toBe("AI_LIMIT_EXCEEDED");
  });

  it("users without a subscription are unlimited", async () => {
    const results = [];
    for (let i = 0; i < 4; i++) {
      results.push(
        await gateway.completeText({
          userId: OTHER,
          feature: "chat",
          messages: [{ role: "user", content: `call ${i}` }],
        }),
      );
    }
    expect(results.every((r) => r.ok)).toBe(true);
  });
});

/* ------------------------------------------------------- admin + config */

describe("P4-T01 AI Gateway — admin config", () => {
  it("checks admin roles", async () => {
    expect(await adminAuth.getAdminRoleKey(ADMIN, "super_admin")).toBe("super_admin");
    expect(await adminAuth.getAdminRoleKey(USER, "super_admin")).toBeNull();
    expect(await adminAuth.isAdmin(ADMIN)).toBe(true);
    expect(await adminAuth.isAdmin(USER)).toBe(false);
  });

  it("updates non-secret config and reflects it in status", async () => {
    const updated = await gateway.updateGatewayConfig(
      { textModel: "text-model-x", imageModel: "image-model-y", provider: "p1", baseUrl: "https://api.example.com/v1" },
      ADMIN,
    );
    expect(updated.textModel).toBe("text-model-x");
    expect(updated.imageModel).toBe("image-model-y");
    expect(updated.provider).toBe("p1");
    expect(updated.baseUrl).toBe("https://api.example.com/v1");

    const [audit] = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.action, "ai.config.update"))
      .orderBy(schema.auditLogs.createdAt);
    expect(audit).toBeDefined();
    expect(audit.actorUserId).toBe(ADMIN);
  });

  it("rejects a non-http base URL without storing it", async () => {
    await gateway.updateGatewayConfig({ baseUrl: "ftp://nope" }, ADMIN);
    const status = await gateway.getGatewayStatus();
    expect(status.baseUrl).toBe("");
  });
});

/* ------------------------------------------------------------- live mode */

describe("P4-T01 AI Gateway — live mode against local stubs", () => {
  it("completes text via the primary provider and logs real tokens/cost", async () => {
    const stub = await startStub(() => okChat("پاسخ واقعی", 120, 30));
    try {
      process.env.AI_PROVIDER_API_KEY = "test-key";
      process.env.AI_PROVIDER_BASE_URL = stub.url;
      process.env.AI_PROVIDER_NAME = "stub-primary";

      const result = await gateway.completeText({
        userId: USER,
        feature: "chat",
        messages: [{ role: "user", content: "سلام" }],
      });
      expect(result.ok).toBe(true);
      expect(result.text).toBe("پاسخ واقعی");
      expect(result.provider).toBe("stub-primary");
      expect(result.tokensIn).toBe(120);
      expect(result.tokensOut).toBe(30);
      expect(result.mode).toBe("live");

      // Default pricing: 120 * 150000/1e6 + 30 * 600000/1e6 = 18 + 18 = 36
      expect(result.costMicroUsd).toBe(36);

      const [row] = await usageRows(USER);
      expect(row.status).toBe("success");
      expect(row.provider).toBe("stub-primary");
      expect(row.tokensIn).toBe(120);
      expect(row.costMicroUsd).toBe(36);
      expect(stub.requests).toHaveLength(1);
      expect(stub.requests[0].model).toBe("gpt-4o-mini");
    } finally {
      await stub.close();
    }
  });

  it("falls back to the second provider when the primary fails", async () => {
    const primary = await startStub(() => ({ status: 500, json: { error: "boom" } }));
    const fallback = await startStub(() => okChat("از providerBackup پاسخ", 7, 3));
    try {
      process.env.AI_PROVIDER_API_KEY = "test-key";
      process.env.AI_PROVIDER_BASE_URL = primary.url;
      process.env.AI_FALLBACK_API_KEY = "test-key-2";
      process.env.AI_FALLBACK_BASE_URL = fallback.url;
      process.env.AI_FALLBACK_NAME = "stub-fallback";

      const result = await gateway.completeText({
        userId: USER,
        feature: "chat",
        messages: [{ role: "user", content: "salam" }],
      });
      expect(result.ok).toBe(true);
      expect(result.provider).toBe("stub-fallback");
      expect(result.text).toBe("از providerBackup پاسخ");

      const [row] = await usageRows(USER);
      expect(row.status).toBe("success");
      expect(row.provider).toBe("stub-fallback");
    } finally {
      await primary.close();
      await fallback.close();
    }
  });

  it("returns an error (never a silent simulation) when all providers fail", async () => {
    const stub = await startStub(() => ({ status: 502, json: { error: "bad gateway" } }));
    try {
      process.env.AI_PROVIDER_API_KEY = "test-key";
      process.env.AI_PROVIDER_BASE_URL = stub.url;

      const result = await gateway.completeText({
        userId: USER,
        feature: "chat",
        messages: [{ role: "user", content: "hi" }],
      });
      expect(result.ok).toBe(false);
      expect(result.code).toBe("AI_PROVIDER_HTTP_502");
      expect(result.messageFa).toContain("Provider");

      const [row] = await usageRows(USER);
      expect(row.status).toBe("error");
      expect(row.errorCode).toBe("AI_PROVIDER_HTTP_502");
    } finally {
      await stub.close();
    }
  });

  it("times out a hanging provider", async () => {
    const hanging = await startHangingStub();
    try {
      process.env.AI_PROVIDER_API_KEY = "test-key";
      process.env.AI_PROVIDER_BASE_URL = hanging.url;
      process.env.AI_REQUEST_TIMEOUT_MS = "150";

      const result = await gateway.completeText({
        userId: USER,
        feature: "chat",
        messages: [{ role: "user", content: "hi" }],
      });
      expect(result.ok).toBe(false);
      expect(result.code).toBe("AI_PROVIDER_TIMEOUT");

      const [row] = await usageRows(USER);
      expect(row.status).toBe("error");
      expect(row.errorCode).toBe("AI_PROVIDER_TIMEOUT");
    } finally {
      await hanging.close();
    }
  });

  it("reports AI_PROVIDER_NOT_CONFIGURED when the base URL is missing", async () => {
    process.env.AI_PROVIDER_API_KEY = "test-key";
    // no base URL anywhere
    const result = await gateway.completeText({
      userId: USER,
      feature: "chat",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe("AI_PROVIDER_NOT_CONFIGURED");

    const [row] = await usageRows(USER);
    expect(row.status).toBe("error");
    expect(row.errorCode).toBe("AI_PROVIDER_NOT_CONFIGURED");
  });

  it("parses image analysis JSON from the live provider", async () => {
    const stub = await startStub(() =>
      okChat(JSON.stringify({ dish: "چلو پلو", confidence: 0.8, portions: 1 }), 100, 20),
    );
    try {
      process.env.AI_PROVIDER_API_KEY = "test-key";
      process.env.AI_PROVIDER_BASE_URL = stub.url;

      const result = await gateway.analyzeImage({
        userId: USER,
        feature: "photo_analysis",
        imageBase64: "iVBORw0KGgo=",
        mimeType: "image/png",
        prompt: "این غذا چیست؟",
      });
      expect(result.ok).toBe(true);
      expect(result.simulated).toBe(false);
      expect(result.parsed).toBe(true);
      expect(result.analysis).toEqual({ dish: "چلو پلو", confidence: 0.8, portions: 1 });
      // one image → image cost added: 100*0.15/1M*1e6... = 15 + 20*0.6=12 → 27 + 5000 image
      expect(result.costMicroUsd).toBe(27 + 5000);
    } finally {
      await stub.close();
    }
  });

  it("keeps non-JSON image answers with parsed=false", async () => {
    const stub = await startStub(() => okChat("غذا نمی‌بینم", 10, 5));
    try {
      process.env.AI_PROVIDER_API_KEY = "test-key";
      process.env.AI_PROVIDER_BASE_URL = stub.url;

      const result = await gateway.analyzeImage({
        userId: USER,
        feature: "photo_analysis",
        imageBase64: "iVBORw0KGgo=",
        mimeType: "image/png",
        prompt: "x",
      });
      expect(result.ok).toBe(true);
      expect(result.parsed).toBe(false);
      expect(result.content).toBe("غذا نمی‌بینم");
    } finally {
      await stub.close();
    }
  });
});

/* ------------------------------------------------------- connection test */

describe("P4-T01 AI Gateway — connection test", () => {
  it("reports simulated mode without a key", async () => {
    const result = await gateway.testConnection();
    expect(result.ok).toBe(true);
    expect(result.mode).toBe("simulated");
    expect(result.messageFa).toContain("شبیه‌ساز");
  });

  it("probes the provider and reports latency in live mode", async () => {
    const stub = await startStub(() => okChat("pong", 1, 1));
    try {
      process.env.AI_PROVIDER_API_KEY = "test-key";
      process.env.AI_PROVIDER_BASE_URL = stub.url;
      const result = await gateway.testConnection();
      expect(result.ok).toBe(true);
      expect(result.mode).toBe("live");
      expect(result.provider).toBe("openai-compatible");
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    } finally {
      await stub.close();
    }
  });

  it("reports failure when the provider is unreachable", async () => {
    process.env.AI_PROVIDER_API_KEY = "test-key";
    process.env.AI_PROVIDER_BASE_URL = "http://127.0.0.1:1";
    process.env.AI_REQUEST_TIMEOUT_MS = "500";
    const result = await gateway.testConnection();
    expect(result.ok).toBe(false);
    expect(result.mode).toBe("live");
  });
});
