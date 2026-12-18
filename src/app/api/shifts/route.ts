import { createShift, errorResponse, getShifts, readJson } from "@/lib/server/actions";
import { sessionId, visitorKey } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ shifts: await getShifts(await sessionId()) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    return Response.json(await createShift(await readJson(request), await sessionId(), await visitorKey()));
  } catch (error) {
    return errorResponse(error);
  }
}
