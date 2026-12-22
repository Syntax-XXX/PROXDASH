import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, parseJson, withAuth } from "@/lib/api/handler";
import { query } from "@/lib/db/pool";
import { hashPassword, PASSWORD_MIN_LENGTH } from "@/lib/auth/password";
import { recordAudit } from "@/lib/audit/log";
import { listAuditLog } from "@/lib/audit/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** User list plus recent audit entries for the settings page. */
export const GET = withAuth({ permission: "user:read" }, async () => {
  const users = await query<{
    id: string;
    email: string;
    name: string;
    role: string;
    is_active: boolean;
    last_login_at: Date | null;
    created_at: Date;
  }>(
    `select id, email, name, role, is_active, last_login_at, created_at
       from users order by created_at asc`,
  );
  const audit = await listAuditLog({ limit: 50 });
  return NextResponse.json({
    users: users.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      isActive: u.is_active,
      lastLoginAt: u.last_login_at?.toISOString() ?? null,
      createdAt: u.created_at.toISOString(),
    })),
    audit: audit.map((a) => ({
      id: a.id,
      action: a.action,
      actorEmail: a.actor_email,
      targetType: a.target_type,
      targetId: a.target_id,
      metadata: a.metadata,
      ipAddress: a.ip_address,
      createdAt: a.created_at.toISOString(),
    })),
  });
});

const createSchema = z.object({
  email: z.string().trim().email().max(320),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(PASSWORD_MIN_LENGTH).max(200),
  role: z.enum(["admin", "operator", "viewer"]),
});

export const POST = withAuth({ permission: "user:write" }, async (request, ctx) => {
  const input = await parseJson(request, createSchema);
  const rows = await query<{ id: string }>(
    `insert into users (email, name, password_hash, role)
     values ($1, $2, $3, $4)
     on conflict (lower(email)) do nothing
     returning id`,
    [input.email, input.name, await hashPassword(input.password), input.role],
  );
  if (!rows[0]) return jsonError("A user with this email already exists.", 409);
  await recordAudit({
    userId: ctx.user.id,
    actorEmail: ctx.user.email,
    action: "user.created",
    targetType: "user",
    targetId: rows[0].id,
    metadata: { email: input.email, role: input.role },
  });
  return NextResponse.json({ id: rows[0].id }, { status: 201 });
});
