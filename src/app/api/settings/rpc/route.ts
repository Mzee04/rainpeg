import { errorResponse, readJson, testRpcConnection } from "@/lib/server/actions";
import { visitorKey } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await readJson(request)) as { action?: string };
    if (body.action !== "test") {
      return Response.json(
        { error: "The Fiber RPC URL is read from FIBER_RPC_URL on the server. RainPeg does not store a visitor address." },
        { status: 403 },
      );
    }
    return Response.json(await testRpcConnection(await visitorKey()));
  } catch (error) {
    return errorResponse(error);
  }
}
