import { NextResponse } from "next/server";
import { addScore, clearScores, isPersistent, listScores } from "@/lib/db";
import { sanitizeScore } from "@/lib/scores";

// 서버리스 함수가 매번 새로 뜨므로 동적 처리.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const scores = await listScores();
    return NextResponse.json({ scores, persistent: isPersistent });
  } catch (err) {
    console.error("GET /api/scores failed:", err);
    return NextResponse.json(
      { error: "기록을 불러오지 못했습니다." },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않습니다." },
      { status: 400 },
    );
  }

  const clean = sanitizeScore(body);
  if (!clean) {
    return NextResponse.json(
      { error: "기록 값이 유효 범위를 벗어났습니다." },
      { status: 422 },
    );
  }

  try {
    const inserted = await addScore(clean);
    const scores = await listScores();
    return NextResponse.json({ scores, inserted, persistent: isPersistent });
  } catch (err) {
    console.error("POST /api/scores failed:", err);
    return NextResponse.json(
      { error: "기록을 저장하지 못했습니다." },
      { status: 500 },
    );
  }
}

export async function DELETE() {
  try {
    await clearScores();
    const scores = await listScores();
    return NextResponse.json({ scores, persistent: isPersistent });
  } catch (err) {
    console.error("DELETE /api/scores failed:", err);
    return NextResponse.json(
      { error: "기록을 초기화하지 못했습니다." },
      { status: 500 },
    );
  }
}
