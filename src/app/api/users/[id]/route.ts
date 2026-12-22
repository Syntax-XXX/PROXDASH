import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import { PASSWORD_MIN_LENGTH, ROLES } from "@/lib/auth/password";
import { updateUser } from "@/lib/auth/users";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: z.enum(ROLES).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(PASSWORD_MIN_LENGTH).max(200).optional(),
});

/** Change role, active state, name, or password of an account. */
export const PATCH = withAuth<[Params]>(
  { permission: "user:write" },
  async (request, ctx, { params }) => {
    const { id } = await params;
    const input = await parseJson(request, schema);
    await updateUser(ctx.user.id, id, input);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: "user.updated",
      targetType: "user",
      targetId: id,
      metadata: { fields: Object.keys(input), role: input.role, isActive: input.isActive },
    });
    return NextResponse.json({ ok: true });
  },
);
