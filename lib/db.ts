// 리더보드 저장소.
// TURSO_DATABASE_URL 이 설정되어 있으면 Turso(libSQL)에 영속 저장하고,
// 없으면 서버 메모리에 보관한다(로컬 개발/단일 인스턴스용 폴백).
//
// 어느 경우든 API 의 응답에 persistent 플래그가 함께 내려가, UI 가
// "이 배포는 기기 간 공유 DB가 연결되어 있는가"를 표시할 수 있다.

import { createClient, type Client } from "@libsql/client";
import {
  SEED_SCORES,
  type ScoreInput,
  type ScoreRow,
} from "./scores";

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

export const isPersistent = Boolean(url);

// ──────────────────────────────────────────────────────────────
// Turso 경로
// ──────────────────────────────────────────────────────────────
let client: Client | null = null;
let initPromise: Promise<void> | null = null;

function getClient(): Client {
  if (!client) {
    client = createClient({ url: url as string, authToken });
  }
  return client;
}

async function ensureInit(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const db = getClient();
      await db.execute(`
        CREATE TABLE IF NOT EXISTS scores (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          kp REAL NOT NULL,
          ki REAL NOT NULL,
          kd REAL NOT NULL,
          v REAL NOT NULL,
          t REAL NOT NULL,
          seed INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        )
      `);
      const count = await db.execute("SELECT COUNT(*) AS c FROM scores");
      const c = Number(count.rows[0]?.c ?? 0);
      if (c === 0) {
        for (const s of SEED_SCORES) {
          await db.execute({
            sql: `INSERT INTO scores (id, name, kp, ki, kd, v, t, seed, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            args: [makeId(), s.name, s.kp, s.ki, s.kd, s.v, s.t, Date.now()],
          });
        }
      }
    })();
  }
  return initPromise;
}

// ──────────────────────────────────────────────────────────────
// 메모리 폴백 경로
// ──────────────────────────────────────────────────────────────
function seedRows(): ScoreRow[] {
  const base = Date.now();
  return SEED_SCORES.map((s, i) => ({
    ...s,
    id: makeId(),
    createdAt: base - (SEED_SCORES.length - i),
  }));
}

// globalThis 에 보관해 dev 의 HMR 간에도 유지.
const g = globalThis as unknown as { __pidScores?: ScoreRow[] };
if (!g.__pidScores) g.__pidScores = seedRows();
const memory: ScoreRow[] = g.__pidScores;

// ──────────────────────────────────────────────────────────────
// 공개 API
// ──────────────────────────────────────────────────────────────
const LIMIT = 50;

export async function listScores(): Promise<ScoreRow[]> {
  if (isPersistent) {
    await ensureInit();
    const db = getClient();
    const res = await db.execute({
      sql: `SELECT id, name, kp, ki, kd, v, t, seed, created_at
            FROM scores ORDER BY t ASC LIMIT ?`,
      args: [LIMIT],
    });
    return res.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      kp: Number(r.kp),
      ki: Number(r.ki),
      kd: Number(r.kd),
      v: Number(r.v),
      t: Number(r.t),
      seed: Number(r.seed) === 1,
      createdAt: Number(r.created_at),
    }));
  }
  return memory.slice().sort((a, b) => a.t - b.t).slice(0, LIMIT);
}

export async function addScore(input: ScoreInput): Promise<ScoreRow> {
  const row: ScoreRow = {
    id: makeId(),
    name: input.name ?? "익명 드라이버",
    kp: input.kp,
    ki: input.ki,
    kd: input.kd,
    v: input.v,
    t: input.t,
    seed: false,
    createdAt: Date.now(),
  };

  if (isPersistent) {
    await ensureInit();
    const db = getClient();
    const existing = await db.execute({
      sql: `SELECT id, t FROM scores WHERE name = ? AND seed = 0 LIMIT 1`,
      args: [row.name],
    });
    if (existing.rows.length > 0) {
      const existingT = Number(existing.rows[0].t);
      if (existingT <= row.t) {
        return { ...row, id: String(existing.rows[0].id), t: existingT };
      }
      await db.execute({
        sql: `DELETE FROM scores WHERE id = ?`,
        args: [existing.rows[0].id],
      });
    }
    await db.execute({
      sql: `INSERT INTO scores (id, name, kp, ki, kd, v, t, seed, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      args: [row.id, row.name, row.kp, row.ki, row.kd, row.v, row.t, row.createdAt],
    });
    return row;
  }

  const existingIdx = memory.findIndex((r) => !r.seed && r.name === row.name);
  if (existingIdx >= 0) {
    if (memory[existingIdx].t <= row.t) return memory[existingIdx];
    memory.splice(existingIdx, 1);
  }
  memory.push(row);
  return row;
}

export async function clearScores(): Promise<void> {
  if (isPersistent) {
    await ensureInit();
    const db = getClient();
    await db.execute("DELETE FROM scores WHERE seed = 0");
    return;
  }
  // 메모리 배열을 같은 참조로 유지하기 위해 in-place 로 제거.
  for (let i = memory.length - 1; i >= 0; i--) {
    if (!memory[i].seed) memory.splice(i, 1);
  }
}

function makeId(): string {
  return (
    Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  );
}
