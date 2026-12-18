import { actOnShift, errorResponse, readJson } from "@/lib/server/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = (await readJson(request)) as { action?: unknown; token?: unknown };
    return Response.json({ shift: await actOnShift(id, body.action, body.token) });
  } catch (error) {
    return errorResponse(error);
  }
}
