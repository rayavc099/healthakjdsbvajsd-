import { NextResponse } from "next/server";
import { hashPassword, isValidEmail, setSessionCookie, verifyPassword } from "@/server/auth";
import { findUserByEmail, toPublicUser } from "@/server/user-service";
import { jsonError, readJsonBody } from "@/server/http";
import { getAdminContext } from "@/server/admin-rbac";
import { writeAudit } from "@/server/admin-audit";

/**
 * POST /api/v1/admin/login
 *
 * P6-T01 — admin sign-in. Verifies email/password like the normal login,
 * but additionally requires the account to hold at least one admin role
 * (RBAC, spec 13). The attempt — success or failure — is audit-logged.
 */
export async function POST(request: Request) {
  const body = await readJsonBody<{ email?: string; password?: string }>(request);
  const email = body?.email?.trim().toLowerCase() ?? "";
  const password = body?.password ?? "";
  const clientIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  if (!isValidEmail(email) || !password) {
    return jsonError("VALIDATION_ERROR", "ایمیل و رمز عبور را کامل وارد کن.", 422);
  }

  const user = await findUserByEmail(email);
  const valid =
    user?.passwordHash && (await verifyPassword(password, user.passwordHash));
  const adminContext = user ? await getAdminContext(user.id) : null;

  if (!valid || !user || !adminContext) {
    // Timing equalization for unknown/non-admin accounts.
    if (!user?.passwordHash) await hashPassword(password).catch(() => "");
    await writeAudit({
      actorUserId: user?.id ?? "unknown",
      action: "admin.login_failed",
      entityType: "admin_session",
      entityId: null,
      afterJson: { email },
      clientIp,
    });
    return jsonError("INVALID_CREDENTIALS", "ایمیل، رمز عبور یا نقش ادمین درست نیست.", 401);
  }

  await setSessionCookie(user.id);
  await writeAudit({
    actorUserId: user.id,
    actorRoleKey: adminContext.roles[0].key,
    action: "admin.login",
    entityType: "admin_session",
    entityId: null,
    afterJson: { email },
    clientIp,
  });

  return NextResponse.json({
    ok: true,
    user: toPublicUser(user),
    admin: {
      roles: adminContext.roles,
      permissions: adminContext.permissions,
    },
  });
}
