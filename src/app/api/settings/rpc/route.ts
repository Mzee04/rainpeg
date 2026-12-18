import { errorResponse, readJson, saveRpcUrl, testRpcConnection } from "@/lib/server/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await readJson(request)) as { action?: string; url?: unknown };
    if (body.action === "test") return Response.json(await testRpcConnection());
    return Response.json({ fiber: await saveRpcUrl(body.url ?? null) });
  } catch (error) {
    return errorResponse(error);
  }
}
