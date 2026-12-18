import { errorResponse, inspectorCalls } from "@/lib/server/actions";
import { sessionId } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ calls: await inspectorCalls(await sessionId()) });
  } catch (error) {
    return errorResponse(error);
  }
}
