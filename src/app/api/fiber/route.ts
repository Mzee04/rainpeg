import { errorResponse, fiberStatus } from "@/lib/server/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await fiberStatus());
  } catch (error) {
    return errorResponse(error);
  }
}
