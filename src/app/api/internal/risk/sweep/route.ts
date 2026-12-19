import crypto from "node:crypto";
import { getAuditToken } from "@/lib/env";
import { NextResponse } from "next/server";
import { runRiskSweep } from "@/lib/risk/engine";

function isAuthorized(request: Request): boolean {
  const expected = getAuditToken();
  const provided = request.headers.get("x-audit-token")?.trim() ?? "";
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: "Not Found" }, { status: 404 });
  return NextResponse.json({ ok: true, ...await runRiskSweep() });
}
