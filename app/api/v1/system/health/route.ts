import { NextResponse, connection } from "next/server";
import { getPipelineStatus } from "@/lib/system/pipeline-status";

export async function GET() {
  await connection();
  const data = await getPipelineStatus();
  return NextResponse.json({
    success: true,
    data,
    error: null,
    meta: {
      provider: "coingecko",
      fetchedAt: data.checkedAt,
      source: "poolsignal/health",
      dataKind: "live",
    },
  });
}
