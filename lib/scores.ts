// 리더보드 기록의 공유 타입과 검증 로직. 클라이언트와 API 라우트가 함께 사용한다.

import { SIM } from "./sim";

export interface ScoreRow {
  id: string;
  uid: string | null; // 브라우저 쿠키 ID (시드 기록·레거시는 null)
  name: string;
  kp: number;
  ki: number;
  kd: number;
  v: number;
  t: number; // 완주 시간(s)
  seed: boolean; // 기본 시드(삭제/초기화에도 유지) 여부
  createdAt: number; // epoch ms
}

// 제출 페이로드(서버에서 검증·정규화하기 전).
export interface ScoreInput {
  uid?: string;
  name?: string;
  kp: number;
  ki: number;
  kd: number;
  v: number;
  t: number;
}

// 슬라이더·숫자 입력 도메인(클라이언트 UI 와 서버 검증이 동일 값을 공유).
// 게인은 0.0001 단위 미세 조정, v 는 1px/s 단위.
export const RANGES = {
  kp: { min: 0, max: 1, step: 0.01 },
  ki: { min: 0, max: 0.2, step: 0.01 },
  kd: { min: 0, max: 0.5, step: 0.01 },
  v: { min: 60, max: 400, step: 1 },
} as const;

export const DEFAULT_GAINS = { kp: 0.35, ki: 0.02, kd: 0.15, v: 250 };

export interface Preset {
  label: string;
  hint: string;
  kp: number;
  ki: number;
  kd: number;
  v: number;
}

// 각 항의 효과를 한 번에 보여주기 위한 프리셋(시뮬레이션으로 거동 검증됨).
export const PRESETS: Preset[] = [
  { label: "P만 (약)", hint: "보정이 약해 코너에서 이탈", kp: 0.06, ki: 0, kd: 0, v: 130 },
  { label: "P만 (강·진동)", hint: "완주하지만 좌우로 진동", kp: 0.6, ki: 0, kd: 0, v: 140 },
  { label: "PD (안정)", hint: "D가 진동을 잡아 매끄럽게", kp: 0.3, ki: 0, kd: 0.12, v: 260 },
  { label: "PID (질주)", hint: "안정적으로 고속 주행", kp: 0.75, ki: 0.05, kd: 0.45, v: 265 },
];

// 항상 존재하는 기준 기록. 초기화해도 남는다.
export const SEED_SCORES: Omit<ScoreRow, "id" | "createdAt">[] = [
  { uid: null, name: "데모봇 (잘 튜닝된 PID)", kp: 0.75, ki: 0.05, kd: 0.45, v: 265, t: 9.73, seed: true },
  { uid: null, name: "P만 사용한 봇", kp: 0.6, ki: 0, kd: 0, v: 140, t: 18.32, seed: true },
];

const isFiniteNum = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x);

// 제출값 검증·정규화. 유효하지 않으면 null.
export function sanitizeScore(input: unknown): ScoreInput | null {
  if (typeof input !== "object" || input === null) return null;
  const o = input as Record<string, unknown>;

  if (![o.kp, o.ki, o.kd, o.v, o.t].every(isFiniteNum)) return null;
  const kp = o.kp as number;
  const ki = o.ki as number;
  const kd = o.kd as number;
  const v = o.v as number;
  const t = o.t as number;

  // 슬라이더 범위 + 약간의 여유. 벗어나면 거부.
  if (kp < RANGES.kp.min || kp > RANGES.kp.max + 1) return null;
  if (ki < RANGES.ki.min || ki > RANGES.ki.max + 0.8) return null;
  if (kd < RANGES.kd.min || kd > RANGES.kd.max + 1.5) return null;
  if (v < RANGES.v.min - 20 || v > RANGES.v.max + 80) return null;
  // 고정 게인 기준 전역 최속 랩은 9.45s(0.0001 게인·1px/s 격자까지 내려간
  // 헤드리스 다단 스위프로 확인, v=278~279 · v≥281 완주 불가)지만, 주행 중
  // 슬라이더 조정(게인 스케줄링)으로는 그보다 빠른 정당한 기록이 가능하다.
  // 따라서 하한은 경로 길이 기반 물리 한계로만 둔다:
  // 트랙 길이(≈2491px) ÷ 최대 속도 400px/s ≈ 6.2s, 코너 컷 감안 5.5s.
  if (t < 5.5 || t > SIM.MAXT + 0.5) return null;

  let name = typeof o.name === "string" ? o.name.trim() : "";
  if (!name) name = "익명 드라이버";
  name = name.slice(0, 24);

  const uid =
    typeof o.uid === "string" && o.uid.length > 0 && o.uid.length <= 64
      ? o.uid
      : undefined;

  return {
    uid,
    name,
    kp,
    ki,
    kd,
    v: Math.round(v),
    t: Math.round(t * 1000) / 1000,
  };
}
