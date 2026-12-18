import { createShift, errorResponse, getShifts, readJson } from "@/lib/server/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json({ shifts: await getShifts() });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    return Response.json(await createShift(await readJson(request)));
  } catch (error) {
    return errorResponse(error);
  }
}
