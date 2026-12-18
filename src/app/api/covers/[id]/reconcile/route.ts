import { actOnShift, errorResponse, readJson } from "@/lib/server/actions";
import { sessionId, visitorKey } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = (await readJson(request)) as { token?: unknown };
    const shift = await actOnShift(id, "reconcile", body.token, await sessionId(), await visitorKey());
    return Response.json({ shift });
  } catch (error) {
    return errorResponse(error);
  }
}
