import { NextResponse, connection } from "next/server";
import { getCoinGeckoConfig } from "@/lib/coingecko/adapter";


export async function GET() {
  await connection();
  const config = getCoinGeckoConfig();
  return NextResponse.json({
    success: true,
    data: {
      status: "ok",
      service: "poolsignal",
      version: "0.1.0-phase1",
      coingecko: {
        plan: config.plan,
        apiKeyConfigured: config.hasApiKey,
        baseUrl: config.baseUrl,
      },
      uptimeSeconds: Math.round(process.uptime()),
    },
    error: null,
    meta: {
      provider: "coingecko",
      fetchedAt: new Date().toISOString(),
      source: "poolsignal/health",
      dataKind: "live",
    },
  });
}
