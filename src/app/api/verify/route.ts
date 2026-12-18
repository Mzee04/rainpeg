import { errorResponse, verifyHash } from "@/lib/server/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const hash = new URL(request.url).searchParams.get("hash") ?? "";
    return Response.json({ verification: await verifyHash(hash) });
  } catch (error) {
    return errorResponse(error);
  }
}
