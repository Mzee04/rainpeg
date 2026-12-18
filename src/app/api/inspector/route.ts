import { errorResponse, inspectorCalls } from "@/lib/server/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ calls: await inspectorCalls() });
  } catch (error) {
    return errorResponse(error);
  }
}
