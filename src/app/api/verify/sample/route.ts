import { ensureSampleReceipt, errorResponse } from "@/lib/server/actions";
import { sessionId } from "@/lib/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const shift = await ensureSampleReceipt(await sessionId());
    return Response.json({ hash: shift.paymentHash, shift });
  } catch (error) {
    return errorResponse(error);
  }
}
