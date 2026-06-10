// 라인 트레이싱 차량의 물리 모델.
// 핵심: 전방 주시점(look-ahead)에서의 횡방향 오차 e 를 PID 로 보정해 조향각을 만든다.
// 조향 서보에는 1차 지연(TAU)이 있어, P 게인이 과하면 현실처럼 진동/오버슈트가 난다.
// 모든 상수는 headless 시뮬레이션으로 검증된 값이다.

import { CENTER as C, N } from "./track";

export const SIM = {
  DT: 1 / 60, // 고정 타임스텝
  LOOK: 14, // 전방 주시 거리(px)
  TAU: 0.12, // 조향 서보 1차 지연 시간상수(s)
  MAXTURN: 4.5, // 최대 각속도(rad/s)
  DNF: 56, // 이 횡방향 오차(px)를 넘으면 코스 이탈(DNF)
  MAXT: 45, // 제한 시간(s)
  I_CLAMP: 400, // 적분 와인드업 방지 클램프
} as const;

export type CarState = "idle" | "run" | "finish" | "dnf" | "timeout";

export interface Gains {
  kp: number;
  ki: number;
  kd: number;
  v: number; // 전진 속도(px/s)
}

export interface Car {
  x: number;
  y: number;
  th: number; // heading(rad)
  I: number; // 적분 누적
  prevE: number; // 직전 오차(미분용)
  omega: number; // 현재 각속도(서보 출력)
  idx: number; // 가장 가까운 중심선 인덱스
  prog: number; // 진행도(센터라인 칸 누적)
  t: number; // 경과 시간(s)
  e: number; // 현재 횡방향 오차(px)
  state: CarState;
  // ── UI 텔레메트리(물리에는 영향 없음) ──
  termP: number; // P 항의 조향 기여(rad/s)
  termI: number; // I 항의 조향 기여(rad/s)
  termD: number; // D 항의 조향 기여(rad/s)
  u: number; // 클램프 후 최종 조향 명령(rad/s)
  saturated: boolean; // 명령이 MAXTURN 에 걸렸는지
}

// 출발점(트랙 시작)에서 진행 방향을 바라보도록 차량을 초기화.
export function makeCar(): Car {
  const th = Math.atan2(C[1][1] - C[0][1], C[1][0] - C[0][0]);
  return {
    x: C[0][0],
    y: C[0][1],
    th,
    I: 0,
    prevE: 0,
    omega: 0,
    idx: 0,
    prog: 0,
    t: 0,
    e: 0,
    state: "idle",
    termP: 0,
    termI: 0,
    termD: 0,
    u: 0,
    saturated: false,
  };
}

// 한 타임스텝 진행. car 를 직접 갱신한다.
export function step(car: Car, g: Gains): void {
  const { DT, LOOK, TAU, MAXTURN, DNF, MAXT, I_CLAMP } = SIM;

  // 전방 주시점(센서) 위치
  const sx = car.x + LOOK * Math.cos(car.th);
  const sy = car.y + LOOK * Math.sin(car.th);

  // 센서에서 가장 가까운 중심선 점을 국소 탐색(앞쪽 위주).
  let best = -1;
  let bd = Infinity;
  for (let k = -6; k <= 34; k++) {
    const i = (((car.idx + k) % N) + N) % N;
    const dx = C[i][0] - sx;
    const dy = C[i][1] - sy;
    const d = dx * dx + dy * dy;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }

  // 진행도 갱신(되돌아가는 큰 점프는 무시).
  let fwd = (((best - car.idx) % N) + N) % N;
  if (fwd > 20) fwd = 0;
  car.prog += fwd;
  car.idx = best;

  // 중심선 접선 기준 부호 있는 횡방향 오차.
  const a = C[(best - 1 + N) % N];
  const b = C[(best + 1) % N];
  let tx = b[0] - a[0];
  let ty = b[1] - a[1];
  const tl = Math.hypot(tx, ty) || 1;
  tx /= tl;
  ty /= tl;
  const e = tx * (sy - C[best][1]) - ty * (sx - C[best][0]);
  car.e = e;

  if (Math.abs(e) > DNF) {
    car.state = "dnf";
    return;
  }

  // PID
  car.I += e * DT;
  if (car.I > I_CLAMP) car.I = I_CLAMP;
  if (car.I < -I_CLAMP) car.I = -I_CLAMP;
  const D = (e - car.prevE) / DT;
  car.prevE = e;

  car.termP = -g.kp * e;
  car.termI = -g.ki * car.I;
  car.termD = -g.kd * D;
  let cmd = car.termP + car.termI + car.termD; // 부호: 오차를 줄이는 방향
  car.saturated = Math.abs(cmd) > MAXTURN;
  if (cmd > MAXTURN) cmd = MAXTURN;
  if (cmd < -MAXTURN) cmd = -MAXTURN;
  car.u = cmd;

  // 조향 서보 1차 지연
  car.omega += (cmd - car.omega) * (DT / TAU);
  car.th += car.omega * DT;

  // 전진
  car.x += g.v * Math.cos(car.th) * DT;
  car.y += g.v * Math.sin(car.th) * DT;
  car.t += DT;

  if (car.prog >= N) {
    car.state = "finish";
    return;
  }
  if (car.t > MAXT) {
    car.state = "timeout";
    return;
  }
}
