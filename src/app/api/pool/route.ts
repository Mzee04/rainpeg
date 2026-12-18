import { errorResponse, poolSnapshot } from "@/lib/server/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ pool: await poolSnapshot() });
  } catch (error) {
    return errorResponse(error);
  }
}
