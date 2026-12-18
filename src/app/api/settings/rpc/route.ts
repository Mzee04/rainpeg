import { errorResponse, readJson, saveRpcUrl, testRpcConnection } from "@/lib/server/actions";
import { visitorKey } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await readJson(request)) as { action?: string };
    const visitor = await visitorKey();
    if (body.action === "test") return Response.json(await testRpcConnection(visitor));
    return Response.json({ fiber: await saveRpcUrl(visitor) });
  } catch (error) {
    return errorResponse(error);
  }
}
