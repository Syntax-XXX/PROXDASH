import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import { getModule } from "@/lib/modules/registry";
import { setModuleEnabled } from "@/lib/modules/integrations";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({ enabled: z.boolean() });

/** Enable or disable a module. Disabling keeps its configuration intact. */
export const PATCH = withAuth<[Params]>(
  { permission: "settings:write" },
  async (request, ctx, { params }) => {
    const { id } = await params;
    const mod = getModule(id);
    if (!mod) {
      return NextResponse.json({ error: "Unknown module." }, { status: 404 });
    }
    const { enabled } = await parseJson(request, schema);
    await setModuleEnabled(id, enabled);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: enabled ? "module.enabled" : "module.disabled",
      targetType: "module",
      targetId: id,
    });
    return NextResponse.json({ ok: true, id, enabled });
  },
);
