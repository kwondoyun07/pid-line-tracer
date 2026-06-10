"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CENTER as C, N, RADII, ROAD_WIDTH, FIELD } from "@/lib/track";
import {
  makeCar,
  step,
  SIM,
  CAR,
  OFFROAD_E,
  type Car,
  type Gains,
} from "@/lib/sim";
import {
  DEFAULT_GAINS,
  PRESETS,
  RANGES,
  type ScoreRow,
} from "@/lib/scores";

type StatusKind = "" | "run" | "fin" | "dnf";
interface Status {
  label: string;
  kind: StatusKind;
}

// 이펙트 파티클(DNF 파편 / 완주 컨페티 공용)
interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number; // 경과(s)
  max: number; // 수명(s)
  size: number;
  color: string;
}

// 게인 표기: 소수 최대 2자리, 트레일링 0 제거.
const fmtVal = (x: number) => String(Math.round(x * 100) / 100);
// 숫자 입력 커밋 시 도메인으로 정규화: min/max 클램프 + step 격자 스냅.
const snapTo = (
  x: number,
  r: { min: number; max: number; step: number },
): number => {
  const s = Math.round((x - r.min) / r.step) * r.step + r.min;
  return Math.min(r.max, Math.max(r.min, Math.round(s * 100) / 100));
};

// ── 쿠키 기반 드라이버 닉네임 ────────────────────────────────────
const DRIVER_ADJ = ["붉은", "푸른", "하얀", "검은", "은빛", "금빛", "보랏빛", "청록빛"];
const DRIVER_NOUN = ["여우", "독수리", "표범", "상어", "늑대", "용", "매", "팬서"];
function randomDriverName(): string {
  const adj = DRIVER_ADJ[Math.floor(Math.random() * DRIVER_ADJ.length)];
  const noun = DRIVER_NOUN[Math.floor(Math.random() * DRIVER_NOUN.length)];
  return `${adj} ${noun}`;
}
function getCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
  return m ? decodeURIComponent(m[2]) : null;
}
function setCookie(name: string, value: string) {
  const exp = new Date(Date.now() + 365 * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${exp}; path=/; SameSite=Lax`;
}
const pct = (v: number, min: number, max: number) =>
  `${((v - min) / (max - min)) * 100}%`;

function esc(s: string) {
  return s; // React가 텍스트를 자동 이스케이프하므로 별도 처리 불필요
}

// ── 오차 스파크라인 설정 ───────────────────────────────────────
const SPARK_W = 880;
const SPARK_H = 64;
const SPARK_CAP = 420; // 60Hz × 7초
// 스키드 마크 임계: 서보 포화 + 횡오차가 이 값(px)을 넘으면 타이어 자국을 남긴다
const SKID_E = 22;
// P/I/D 항 색 — globals.css 의 --p-color/--i-color/--d-color 와 동일 값(캔버스용 rgb)
const TERM_RGB = { p: "82, 214, 206", i: "224, 152, 46", d: "167, 139, 250" } as const;

// ── 연석(타이트 코너) 구간 사전 계산 ──────────────────────────
// 회전 반경 90px 미만 구간을 ±6 인덱스 확장 후 병합해, 도로 양 가장자리의
// 오프셋 폴리라인을 만들어 둔다(흰 바탕 + 빨간 점선 = 줄무늬 연석).
type Zone = { inner: [number, number][]; outer: [number, number][] };
const CURB_ZONES: Zone[] = (() => {
  const tight = new Array<boolean>(N).fill(false);
  for (let i = 0; i < N; i++)
    if (RADII[i] < 90)
      for (let k = -6; k <= 6; k++) tight[(((i + k) % N) + N) % N] = true;

  const runs: [number, number][] = [];
  let start = -1;
  for (let i = 0; i < N; i++) {
    if (tight[i] && start < 0) start = i;
    if (!tight[i] && start >= 0) {
      runs.push([start, i - 1]);
      start = -1;
    }
  }
  if (start >= 0) {
    // 마지막 구간이 인덱스 0과 이어지면 첫 구간과 병합
    if (runs.length > 0 && tight[0]) runs[0][0] = start - N;
    else runs.push([start, N - 1]);
  }

  const off = ROAD_WIDTH / 2 - 2;
  return runs
    .filter(([a, b]) => b - a >= 8)
    .map(([a, b]) => {
      const inner: [number, number][] = [];
      const outer: [number, number][] = [];
      for (let i = a; i <= b; i++) {
        const ii = ((i % N) + N) % N;
        const p = C[ii];
        const q = C[(ii + 1) % N];
        let tx = q[0] - p[0];
        let ty = q[1] - p[1];
        const tl = Math.hypot(tx, ty) || 1;
        tx /= tl;
        ty /= tl;
        inner.push([p[0] - ty * off, p[1] + tx * off]);
        outer.push([p[0] + ty * off, p[1] - tx * off]);
      }
      return { inner, outer };
    });
})();

// ── 아스팔트 미세 노이즈 타일 ─────────────────────────────────
// 시각 전용이므로 Math.random 을 써도 물리 결정성과 무관하다.
function makeNoiseTile(): HTMLCanvasElement {
  const tile = document.createElement("canvas");
  tile.width = 96;
  tile.height = 96;
  const tctx = tile.getContext("2d")!;
  const img = tctx.createImageData(96, 96);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.round(255 * Math.random());
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = Math.random() < 0.5 ? 0 : 14; // 알파 낮은 점묘
  }
  tctx.putImageData(img, 0, 0);
  return tile;
}

// ── 프리셋 거동 미니 곡선 ─────────────────────────────────────
// PRESETS 배열 순서와 1:1 매핑(이탈 발산 / 진동 / 안정 수렴 / 질주).
// viewBox 44×20, y=10 이 목표선(중심선)이다.
const PRESET_CURVES: { points: string; color: string }[] = [
  { points: "0,10 7,8 14,13 21,5 28,17 35,1 42,19", color: "var(--danger)" },
  {
    points: "0,10 5,4 10,16 15,4 20,16 25,4 30,16 35,4 40,16 44,10",
    color: "var(--i-color)",
  },
  {
    points: "0,3 5,16 10,6 15,13 20,8.5 26,10.5 33,10 44,10",
    color: "var(--p-color)",
  },
  { points: "0,12 8,10.2 18,10 30,10 44,10", color: "var(--good)" },
];

function PresetIcon({ idx }: { idx: number }) {
  const c = PRESET_CURVES[idx] ?? PRESET_CURVES[0];
  return (
    <svg className="picon" viewBox="0 0 44 20" aria-hidden="true">
      <line
        x1="0"
        y1="10"
        x2="44"
        y2="10"
        stroke="var(--line)"
        strokeWidth="1"
        strokeDasharray="3 3"
      />
      <polyline
        points={c.points}
        fill="none"
        stroke={c.color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function PidGame() {
  // ── React state (UI 표시용) ──────────────────────────────────
  const [gains, setGains] = useState<Gains>({ ...DEFAULT_GAINS });
  const [status, setStatus] = useState<Status>({ label: "대기", kind: "" });
  const [name, setName] = useState("");
  const [board, setBoard] = useState<ScoreRow[]>([]);
  const [persistent, setPersistent] = useState<boolean | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [bestT, setBestT] = useState<number | null>(null);
  const [shake, setShake] = useState(false);
  const [flash, setFlash] = useState(false);
  const [pulse, setPulse] = useState(false);
  const [count, setCount] = useState<string | null>(null);

  // ── refs (애니메이션 루프가 최신값을 읽기 위함) ───────────────
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const carRef = useRef<Car | null>(null);
  const trailRef = useRef<[number, number][]>([]);
  const rafRef = useRef<number | null>(null);
  const accRef = useRef(0);
  const lastRef = useRef(0);
  const gainsRef = useRef<Gains>({ ...DEFAULT_GAINS });
  const nameRef = useRef("");
  const clockRef = useRef<HTMLSpanElement>(null);
  const errFillRef = useRef<HTMLDivElement>(null);
  const progRef = useRef<HTMLElement>(null);
  // 베스트 랩(이 세션 한정): 시간 비교용 ref + 라인 표시용 자취
  const bestTRef = useRef<number | null>(null);
  const bestTrailRef = useRef<[number, number][]>([]);
  const fullTrailRef = useRef<[number, number][]>([]);
  // 오차 스파크라인
  const sparkRef = useRef<HTMLCanvasElement>(null);
  const sparkCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const eHistRef = useRef<number[]>([]);
  const termHistRef = useRef<{ p: number; i: number; d: number }[]>([]);
  // 정적 트랙 레이어(도로·연석·중심선·출발선) — 마운트 시 1회 렌더
  const trackLayerRef = useRef<HTMLCanvasElement | null>(null);
  // 스키드 마크 누적 레이어(랩 동안 잔존, 리셋 시 클리어)
  const skidLayerRef = useRef<HTMLCanvasElement | null>(null);
  const skidCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  // 이펙트 파티클: 메인 루프 종료 후 별도 rAF(~1초)로 굴린다
  const particlesRef = useRef<Particle[]>([]);
  const fxRafRef = useRef<number | null>(null);
  const fxLastRef = useRef(0);
  const fxTimersRef = useRef<number[]>([]);
  // 출발 카운트다운 타이머(스킵/정지 시 일괄 클리어)
  const countTimersRef = useRef<number[]>([]);
  const countingRef = useRef(false);
  const dnfBlinkRef = useRef(0); // DNF 차량 점멸 누적 시간(s)
  // PID 항별 미터
  const mPFill = useRef<HTMLDivElement>(null);
  const mIFill = useRef<HTMLDivElement>(null);
  const mDFill = useRef<HTMLDivElement>(null);
  const mUFill = useRef<HTMLDivElement>(null);
  const mPVal = useRef<HTMLSpanElement>(null);
  const mIVal = useRef<HTMLSpanElement>(null);
  const mDVal = useRef<HTMLSpanElement>(null);
  const mUVal = useRef<HTMLSpanElement>(null);
  const satRef = useRef<HTMLParagraphElement>(null);

  // 마운트 시 쿠키에서 드라이버 닉네임 복원 (없으면 랜덤 생성 후 저장)
  useEffect(() => {
    let saved = getCookie("pid_driver");
    if (!saved) {
      saved = randomDriverName();
      setCookie("pid_driver", saved);
    }
    setName(saved);
  }, []);

  // 이름 변경 시 쿠키 갱신 + ref 동기화(제출 시 stale 방지)
  useEffect(() => {
    nameRef.current = name;
    if (name) setCookie("pid_driver", name);
  }, [name]);

  // ── 오차 막대 ────────────────────────────────────────────────
  const resetErr = useCallback(() => {
    const el = errFillRef.current;
    if (!el) return;
    el.style.left = "50%";
    el.style.background = "var(--cyan)";
  }, []);

  const updateErr = useCallback((e: number) => {
    const el = errFillRef.current;
    if (!el) return;
    const frac = Math.max(-1, Math.min(1, e / OFFROAD_E));
    el.style.left = `${50 + frac * 50}%`;
    const m = Math.abs(frac);
    el.style.background =
      m < 0.45 ? "var(--good)" : m < 0.8 ? "var(--amber)" : "var(--danger)";
  }, []);

  // ── PID 항별 미터 ────────────────────────────────────────────
  const setMeter = useCallback(
    (
      fill: HTMLDivElement | null,
      val: HTMLSpanElement | null,
      x: number,
    ) => {
      if (!fill || !val) return;
      const frac = Math.max(-1, Math.min(1, x / SIM.MAXTURN));
      if (frac >= 0) {
        fill.style.left = "50%";
        fill.style.width = `${frac * 50}%`;
      } else {
        fill.style.left = `${50 + frac * 50}%`;
        fill.style.width = `${-frac * 50}%`;
      }
      val.textContent = (x >= 0 ? "+" : "") + x.toFixed(1);
    },
    [],
  );

  const updateMeters = useCallback(
    (car: Car) => {
      setMeter(mPFill.current, mPVal.current, car.termP);
      setMeter(mIFill.current, mIVal.current, car.termI);
      setMeter(mDFill.current, mDVal.current, car.termD);
      setMeter(mUFill.current, mUVal.current, car.u);
      const sat = satRef.current;
      if (sat) {
        sat.textContent = car.saturated
          ? "⚠ 포화 — 요구 명령이 서보 한계(±4.5 rad/s)를 초과"
          : "서보 한계 ±4.5 rad/s";
        sat.classList.toggle("on", car.saturated);
      }
    },
    [setMeter],
  );

  // 파티클 생성: 사방 + 위쪽 약간으로 흩어진다(시각 전용 난수)
  const spawnParticles = useCallback(
    (x: number, y: number, colors: string[], n: number) => {
      const ps = particlesRef.current;
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n + Math.random() * 0.9;
        const sp = 90 + Math.random() * 200;
        ps.push({
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 60,
          life: 0,
          max: 0.7 + Math.random() * 0.4,
          size: 2 + Math.random() * 3,
          color: colors[i % colors.length],
        });
      }
    },
    [],
  );

  // ── 오차 스파크라인 ──────────────────────────────────────────
  const drawSpark = useCallback(() => {
    const ctx = sparkCtxRef.current;
    if (!ctx) return;
    const w = SPARK_W;
    const h = SPARK_H;
    const pad = 4;
    ctx.clearRect(0, 0, w, h);
    // 이탈 한계(±OFFROAD_E px)와 중심선
    ctx.strokeStyle = "rgba(229,84,75,.4)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(0, pad);
    ctx.lineTo(w, pad);
    ctx.moveTo(0, h - pad);
    ctx.lineTo(w, h - pad);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = "#1e2a35";
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
    const stepX = w / SPARK_CAP;
    // P/I/D 항별 조향 기여(±MAXTURN 정규화, 클램프 전 값이라 위아래로 잘릴 수 있음)
    const terms = termHistRef.current;
    if (terms.length > 1) {
      for (const k of ["p", "i", "d"] as const) {
        ctx.strokeStyle = `rgba(${TERM_RGB[k]}, 0.45)`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (let i = 0; i < terms.length; i++) {
          const x = w - (terms.length - 1 - i) * stepX;
          const y = h / 2 - (terms[i][k] / SIM.MAXTURN) * (h / 2 - pad);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }
    // 오차 e(t) 본선
    const hist = eHistRef.current;
    if (hist.length < 2) return;
    ctx.strokeStyle = "rgba(82,214,206,.9)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < hist.length; i++) {
      const x = w - (hist.length - 1 - i) * stepX;
      const y = h / 2 - (hist[i] / OFFROAD_E) * (h / 2 - pad);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, []);

  // ── 렌더링 ───────────────────────────────────────────────────
  const tracePath = useCallback((ctx: CanvasRenderingContext2D) => {
    ctx.beginPath();
    ctx.moveTo(C[0][0], C[0][1]);
    for (let i = 1; i < N; i++) ctx.lineTo(C[i][0], C[i][1]);
    ctx.closePath();
  }, []);

  const drawStartLine = useCallback((ctx: CanvasRenderingContext2D) => {
    const a = C[(N - 1) % N];
    const b = C[1];
    let tx = b[0] - a[0];
    let ty = b[1] - a[1];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const nx = -ty;
    const ny = tx;
    const cx = C[0][0];
    const cy = C[0][1];
    const hw = ROAD_WIDTH / 2;
    const rows = 2;
    const cols = 8;
    const sw = (hw * 2) / cols;
    const sh = 7;
    for (let r = 0; r < rows; r++) {
      for (let cc = 0; cc < cols; cc++) {
        ctx.fillStyle = (r + cc) % 2 === 0 ? "#f2f7fb" : "#0d141c";
        const off = -hw + cc * sw;
        const dlt = (r - 0.5) * sh;
        const px = cx + nx * off + tx * dlt;
        const py = cy + ny * off + ty * dlt;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(Math.atan2(ty, tx));
        ctx.fillRect(0, 0, sw, sh);
        ctx.restore();
      }
    }
  }, []);

  const roundRect = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  const drawCar = useCallback(
    (ctx: CanvasRenderingContext2D, car: Car) => {
      const col =
        car.state === "dnf"
          ? "#e5544b"
          : car.state === "finish"
            ? "#5bc98a"
            : "#52d6ce";
      ctx.save();
      ctx.translate(car.x, car.y);
      ctx.rotate(car.th);
      ctx.fillStyle = col;
      roundRect(ctx, -CAR.LEN / 2, -CAR.WID / 2, CAR.LEN, CAR.WID, CAR.CORNER);
      ctx.fill();
      ctx.restore();
    },
    [],
  );

  const drawCurbs = useCallback((ctx: CanvasRenderingContext2D) => {
    const strokeZone = (pts: [number, number][]) => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      // 흰 바탕 + 빨간 점선 = 줄무늬 연석
      ctx.setLineDash([]);
      ctx.strokeStyle = "#cfd8e2";
      ctx.stroke();
      ctx.setLineDash([8, 8]);
      ctx.strokeStyle = "#c0392b";
      ctx.stroke();
      ctx.setLineDash([]);
    };
    ctx.lineWidth = 5;
    ctx.lineCap = "butt";
    for (const z of CURB_ZONES) {
      strokeZone(z.inner);
      strokeZone(z.outer);
    }
    ctx.lineCap = "round";
  }, []);

  // 정적 트랙을 오프스크린에 1회 렌더. 매 프레임 shadowBlur 비용을 피하고
  // draw() 는 drawImage 한 번으로 도로를 합성한다.
  const buildTrackLayer = useCallback(
    (dpr: number) => {
      const layer = document.createElement("canvas");
      layer.width = FIELD.w * dpr;
      layer.height = FIELD.h * dpr;
      const ctx = layer.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      // 도로 본체(이중 스트로크)
      ctx.strokeStyle = "#28323f";
      ctx.lineWidth = ROAD_WIDTH;
      tracePath(ctx);
      ctx.stroke();
      ctx.strokeStyle = "#323d4b";
      ctx.lineWidth = ROAD_WIDTH - 8;
      tracePath(ctx);
      ctx.stroke();
      // 아스팔트 노이즈: 지금까지 그린 픽셀(도로) 위에만 합성
      const pat = ctx.createPattern(makeNoiseTile(), "repeat");
      if (pat) {
        ctx.save();
        ctx.globalCompositeOperation = "source-atop";
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, FIELD.w, FIELD.h);
        ctx.restore();
      }
      // 타이트 코너 연석
      drawCurbs(ctx);
      // 따라갈 중심선
      ctx.strokeStyle = "#e0982e";
      ctx.lineWidth = 2.4;
      ctx.setLineDash([12, 12]);
      tracePath(ctx);
      ctx.stroke();
      ctx.setLineDash([]);
      // 출발/도착선
      drawStartLine(ctx);
      trackLayerRef.current = layer;
    },
    [tracePath, drawCurbs, drawStartLine],
  );

  const draw = useCallback(() => {
    const ctx = ctxRef.current;
    const car = carRef.current;
    if (!ctx) return;
    ctx.clearRect(0, 0, FIELD.w, FIELD.h);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    // 정적 트랙 레이어
    const layer = trackLayerRef.current;
    if (layer) ctx.drawImage(layer, 0, 0, FIELD.w, FIELD.h);
    const skid = skidLayerRef.current;
    if (skid) ctx.drawImage(skid, 0, 0, FIELD.w, FIELD.h);
    // 베스트 랩 고스트 라인
    const bt = bestTrailRef.current;
    if (bt.length > 1) {
      ctx.strokeStyle = "rgba(231,238,244,.22)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bt[0][0], bt[0][1]);
      for (let i = 1; i < bt.length; i++) ctx.lineTo(bt[i][0], bt[i][1]);
      ctx.stroke();
    }
    // 자취: 속도 비례 두께·알파의 발광 라인(넓은 글로우 + 밝은 코어 2회 스트로크)
    const trail = trailRef.current;
    if (trail.length > 1) {
      for (let i = 1; i < trail.length; i++) {
        const al = i / trail.length;
        const dx = trail[i][0] - trail[i - 1][0];
        const dy = trail[i][1] - trail[i - 1][1];
        const sp = Math.min(1, (Math.hypot(dx, dy) * 60) / 400); // 0~1, 400px/s 기준
        ctx.beginPath();
        ctx.moveTo(trail[i - 1][0], trail[i - 1][1]);
        ctx.lineTo(trail[i][0], trail[i][1]);
        ctx.strokeStyle = `rgba(82, 214, 206, ${al * (0.1 + sp * 0.16)})`;
        ctx.lineWidth = 5 + sp * 5;
        ctx.stroke();
        ctx.strokeStyle = `rgba(140, 240, 233, ${al * (0.35 + sp * 0.45)})`;
        ctx.lineWidth = 1.6 + sp * 1.2;
        ctx.stroke();
      }
    }
    if (car) {
      // DNF 직후 1초간 점멸(이펙트 루프가 도는 동안 8Hz 토글)
      const blinkOff =
        car.state === "dnf" &&
        fxRafRef.current !== null &&
        Math.floor(dnfBlinkRef.current * 8) % 2 === 1;
      if (!blinkOff) drawCar(ctx, car);
    }
    // DNF 지점 표시
    if (car && car.state === "dnf") {
      ctx.strokeStyle = "#e5544b";
      ctx.lineWidth = 2.5;
      const r = 9;
      ctx.beginPath();
      ctx.moveTo(car.x - r, car.y - r);
      ctx.lineTo(car.x + r, car.y + r);
      ctx.moveTo(car.x + r, car.y - r);
      ctx.lineTo(car.x - r, car.y + r);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(car.x, car.y, r + 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 이펙트 파티클
    for (const p of particlesRef.current) {
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }, [drawCar]);

  // 주행 종료 후 파티클이 모두 사라질 때까지만 도는 보조 루프
  const fxLoop = useCallback(
    (ts: number) => {
      if (fxLastRef.current === 0) fxLastRef.current = ts;
      const dt = Math.min(0.05, (ts - fxLastRef.current) / 1000);
      fxLastRef.current = ts;
      for (const p of particlesRef.current) {
        p.life += dt;
        p.vy += 420 * dt; // 중력
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      particlesRef.current = particlesRef.current.filter((p) => p.life < p.max);
      dnfBlinkRef.current += dt;
      draw();
      if (particlesRef.current.length > 0) {
        fxRafRef.current = requestAnimationFrame(fxLoop);
      } else {
        fxRafRef.current = null;
        draw(); // 점멸 종료 상태로 최종 프레임 정리
      }
    },
    [draw],
  );

  // ── 기록 제출 ────────────────────────────────────────────────
  const submitScore = useCallback(async (t: number) => {
    const g = gainsRef.current;
    const payload = {
      name: nameRef.current.trim(),
      kp: g.kp,
      ki: g.ki,
      kd: g.kd,
      v: Math.round(g.v),
      t: Math.round(t * 100) / 100,
    };
    setSubmitting(true);
    setErrMsg(null);
    try {
      const res = await fetch("/api/scores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        setBoard(data.scores as ScoreRow[]);
        setPersistent(Boolean(data.persistent));
        setFreshId(data.inserted?.id ?? null);
      } else {
        setErrMsg(data.error ?? "기록을 저장하지 못했습니다.");
      }
    } catch {
      setErrMsg("네트워크 오류로 기록을 저장하지 못했습니다.");
    } finally {
      setSubmitting(false);
    }
  }, []);

  // ── 루프 ─────────────────────────────────────────────────────
  const finishRun = useCallback(
    (car: Car) => {
      const fxAfter = (ms: number, fn: () => void) =>
        fxTimersRef.current.push(window.setTimeout(fn, ms));
      const startFx = () => {
        fxLastRef.current = 0;
        dnfBlinkRef.current = 0;
        if (fxRafRef.current) cancelAnimationFrame(fxRafRef.current);
        fxRafRef.current = requestAnimationFrame(fxLoop);
      };
      if (car.state === "finish") {
        const isBest =
          bestTRef.current === null || car.t < bestTRef.current;
        if (isBest) {
          bestTRef.current = car.t;
          setBestT(car.t);
          bestTrailRef.current = fullTrailRef.current.slice();
          setPulse(true);
          fxAfter(950, () => setPulse(false));
        }
        setStatus({
          label: `완주 · ${car.t.toFixed(3)}s${isBest ? " · 베스트!" : ""}`,
          kind: "fin",
        });
        updateErr(0);
        setFlash(true);
        fxAfter(750, () => setFlash(false));
        spawnParticles(car.x, car.y, ["#52d6ce", "#e0982e", "#eaf0f6"], 16);
        startFx();
        void submitScore(car.t);
      } else if (car.state === "dnf") {
        setStatus({ label: "코스 이탈 · DNF", kind: "dnf" });
        if (errFillRef.current)
          errFillRef.current.style.background = "var(--danger)";
        setShake(true);
        fxAfter(450, () => setShake(false));
        spawnParticles(car.x, car.y, ["#e5544b", "#93a6b3", "#52d6ce"], 11);
        startFx();
      } else if (car.state === "timeout") {
        setStatus({ label: "시간 초과", kind: "dnf" });
      }
    },
    [submitScore, updateErr, spawnParticles, fxLoop],
  );

  const loop = useCallback(
    (ts: number) => {
      const car = carRef.current;
      if (!car) return;
      if (lastRef.current === 0) lastRef.current = ts;
      let dtMs = ts - lastRef.current;
      lastRef.current = ts;
      if (dtMs > 250) dtMs = 250;
      accRef.current += dtMs / 1000;
      while (accRef.current >= SIM.DT && car.state === "run") {
        step(car, gainsRef.current);
        trailRef.current.push([car.x, car.y]);
        if (trailRef.current.length > 150) trailRef.current.shift();
        fullTrailRef.current.push([car.x, car.y]);
        // 포화 + 큰 오차 → 뒷바퀴 위치에 스키드 마크 누적
        if (car.saturated && Math.abs(car.e) > SKID_E) {
          const sctx = skidCtxRef.current;
          if (sctx) {
            const cos = Math.cos(car.th);
            const sin = Math.sin(car.th);
            const rx = -CAR.LEN / 2 + 2; // 뒤차축(차체 좌표)
            for (const side of [-1, 1]) {
              const ry = side * (CAR.WID / 2 - 2);
              sctx.fillStyle = "rgba(8, 11, 15, 0.16)";
              sctx.beginPath();
              sctx.arc(
                car.x + cos * rx - sin * ry,
                car.y + sin * rx + cos * ry,
                1.7,
                0,
                Math.PI * 2,
              );
              sctx.fill();
            }
          }
        }
        eHistRef.current.push(car.e);
        if (eHistRef.current.length > SPARK_CAP) eHistRef.current.shift();
        termHistRef.current.push({ p: car.termP, i: car.termI, d: car.termD });
        if (termHistRef.current.length > SPARK_CAP) termHistRef.current.shift();
        accRef.current -= SIM.DT;
      }
      if (clockRef.current) clockRef.current.textContent = car.t.toFixed(3);
      if (progRef.current)
        progRef.current.textContent = String(
          Math.min(100, Math.floor((car.prog / N) * 100)),
        );
      updateErr(car.e);
      updateMeters(car);
      drawSpark();
      draw();
      if (car.state === "run") {
        rafRef.current = requestAnimationFrame(loop);
      } else {
        rafRef.current = null;
        finishRun(car);
      }
    },
    [draw, updateErr, updateMeters, drawSpark, finishRun],
  );

  const reset = useCallback(() => {
    if (fxRafRef.current) {
      cancelAnimationFrame(fxRafRef.current);
      fxRafRef.current = null;
    }
    particlesRef.current = [];
    for (const id of fxTimersRef.current) clearTimeout(id);
    fxTimersRef.current = [];
    setShake(false);
    setFlash(false);
    setPulse(false);
    const car = makeCar();
    carRef.current = car;
    trailRef.current = [];
    fullTrailRef.current = [];
    eHistRef.current = [];
    termHistRef.current = [];
    skidCtxRef.current?.clearRect(0, 0, FIELD.w, FIELD.h);
    accRef.current = 0;
    lastRef.current = 0;
    if (clockRef.current) clockRef.current.textContent = "0.00";
    if (progRef.current) progRef.current.textContent = "0";
    setStatus({ label: "대기", kind: "" });
    resetErr();
    updateMeters(car);
    drawSpark();
    draw();
  }, [draw, resetErr, updateMeters, drawSpark]);

  // 실제 출발(카운트다운 종료/스킵 후 호출). reset 은 카운트다운 시작 시 끝났다.
  const launch = useCallback(() => {
    if (carRef.current) carRef.current.state = "run";
    setStatus({ label: "주행 중", kind: "run" });
    lastRef.current = 0;
    rafRef.current = requestAnimationFrame(loop);
  }, [loop]);

  // 출발: 3·2·1·GO(≈1초 압축). 카운트다운 중 재클릭하면 즉시 출발(스킵).
  const start = useCallback(() => {
    if (countingRef.current) {
      for (const id of countTimersRef.current) clearTimeout(id);
      countTimersRef.current = [];
      countingRef.current = false;
      setCount(null);
      launch();
      return;
    }
    // GO 표시 잔여 타이머가 새 카운트다운 숫자를 지우지 않도록 항상 클리어
    for (const id of countTimersRef.current) clearTimeout(id);
    countTimersRef.current = [];
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    reset();
    countingRef.current = true;
    setCount("3");
    const at = (ms: number, fn: () => void) =>
      countTimersRef.current.push(window.setTimeout(fn, ms));
    at(250, () => setCount("2"));
    at(500, () => setCount("1"));
    at(750, () => {
      countingRef.current = false;
      setCount("GO");
      launch();
    });
    at(1050, () => setCount(null));
  }, [reset, launch]);

  const stop = useCallback(() => {
    for (const id of countTimersRef.current) clearTimeout(id);
    countTimersRef.current = [];
    countingRef.current = false;
    setCount(null);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    reset();
  }, [reset]);

  const applyPreset = useCallback(
    (p: (typeof PRESETS)[number]) => {
      const next: Gains = { kp: p.kp, ki: p.ki, kd: p.kd, v: p.v };
      gainsRef.current = next;
      setGains(next);
      start();
    },
    [start],
  );

  const onSlide = (key: keyof Gains) => (v: number) => {
    const next = { ...gainsRef.current, [key]: v };
    gainsRef.current = next;
    setGains(next);
  };

  // ── 리더보드 로드 / 초기화 ───────────────────────────────────
  const loadBoard = useCallback(async () => {
    try {
      const res = await fetch("/api/scores");
      const data = await res.json();
      if (res.ok) {
        setBoard(data.scores as ScoreRow[]);
        setPersistent(Boolean(data.persistent));
      }
    } catch {
      /* 무시: 첫 로드 실패해도 게임은 동작 */
    }
  }, []);

  const clearBoard = useCallback(async () => {
    setErrMsg(null);
    try {
      const res = await fetch("/api/scores", { method: "DELETE" });
      const data = await res.json();
      if (res.ok) {
        setBoard(data.scores as ScoreRow[]);
        setPersistent(Boolean(data.persistent));
        setFreshId(null);
      } else {
        setErrMsg(data.error ?? "기록을 초기화하지 못했습니다.");
      }
    } catch {
      setErrMsg("네트워크 오류로 기록을 초기화하지 못했습니다.");
    }
  }, []);

  // ── 마운트: 캔버스 셋업 + 보드 로드 ──────────────────────────
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    cv.width = FIELD.w * dpr;
    cv.height = FIELD.h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctxRef.current = ctx;
    buildTrackLayer(dpr);
    const skid = document.createElement("canvas");
    skid.width = FIELD.w * dpr;
    skid.height = FIELD.h * dpr;
    const skidCtx = skid.getContext("2d");
    if (skidCtx) {
      skidCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      skidLayerRef.current = skid;
      skidCtxRef.current = skidCtx;
    }
    const sc = sparkRef.current;
    if (sc) {
      const sctx = sc.getContext("2d");
      if (sctx) {
        sc.width = SPARK_W * dpr;
        sc.height = SPARK_H * dpr;
        sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        sparkCtxRef.current = sctx;
      }
    }
    carRef.current = makeCar();
    resetErr();
    drawSpark();
    draw();
    void loadBoard();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (fxRafRef.current) cancelAnimationFrame(fxRafRef.current);
      for (const id of fxTimersRef.current) clearTimeout(id);
      for (const id of countTimersRef.current) clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── 파생 표시값 ──────────────────────────────────────────────
  const sorted = board; // 서버에서 t 오름차순 정렬되어 옴

  return (
    <>
      <section className="stage">
        {/* 트랙 */}
        <div className="panel track-card">
          <div className={`track-frame${shake ? " shake" : ""}`}>
            <canvas id="track" ref={canvasRef} />
            <div className="hud">
              <div className={`clock${pulse ? " pulse" : ""}`}>
                <span ref={clockRef}>0.00</span>
                <span className="unit">s</span>
              </div>
              <span className={`badge ${status.kind}`}>{status.label}</span>
            </div>
            <div className="hud-right">
              <span className="chip">
                진행 <b ref={progRef}>0</b>%
              </span>
              {bestT !== null && (
                <span className="chip best">베스트 {bestT.toFixed(3)}s</span>
              )}
            </div>
            {flash && <div className="finish-flash" />}
            {count !== null && (
              <div className="count-overlay" key={count}>
                <span className={count === "GO" ? "cnum go" : "cnum"}>
                  {count}
                </span>
              </div>
            )}
          </div>

          <div className="err">
            <div className="err-top">
              <span>← 왼쪽 이탈</span>
              <span>중심선 오차</span>
              <span>오른쪽 이탈 →</span>
            </div>
            <div className="err-rail">
              <div className="err-center" />
              <div className="err-fill" ref={errFillRef} />
            </div>
          </div>

          <div className="spark">
            <div className="spark-top">
              <span>오차 추이 e(t) + P/I/D 기여</span>
              <span className="spark-legend">
                <i className="lg" style={{ background: "var(--p-color)" }} />P
                <i className="lg" style={{ background: "var(--i-color)" }} />I
                <i className="lg" style={{ background: "var(--d-color)" }} />D
                <span className="lim">· 최근 7초 · 점선 = 이탈 한계 ±{OFFROAD_E}px</span>
              </span>
            </div>
            <canvas className="spark-cv" ref={sparkRef} />
          </div>
        </div>

        {/* 컨트롤 레일 */}
        <div className="panel rail">
          <h2>게인 튜닝</h2>
          <div className="slider-group">
            <Slider
              name="Kp"
              sub="현재 오차"
              value={gains.kp}
              range={RANGES.kp}
              accent="var(--p-color)"
              onChange={onSlide("kp")}
            />
            <Slider
              name="Ki"
              sub="누적 오차"
              value={gains.ki}
              range={RANGES.ki}
              accent="var(--i-color)"
              onChange={onSlide("ki")}
            />
            <Slider
              name="Kd"
              sub="오차 추세"
              value={gains.kd}
              range={RANGES.kd}
              accent="var(--d-color)"
              onChange={onSlide("kd")}
            />
            <Slider
              name="속도"
              sub="px/s"
              value={gains.v}
              range={RANGES.v}
              accent="var(--v-color)"
              onChange={onSlide("v")}
            />
          </div>

          <h2>조향 명령 분해</h2>
          <div className="meters">
            <div className="meter">
              <span className="ml p">P</span>
              <div className="mrail">
                <div className="mcenter" />
                <div className="mfill p" ref={mPFill} />
              </div>
              <span className="mval" ref={mPVal}>
                +0.0
              </span>
            </div>
            <div className="meter">
              <span className="ml i">I</span>
              <div className="mrail">
                <div className="mcenter" />
                <div className="mfill i" ref={mIFill} />
              </div>
              <span className="mval" ref={mIVal}>
                +0.0
              </span>
            </div>
            <div className="meter">
              <span className="ml d">D</span>
              <div className="mrail">
                <div className="mcenter" />
                <div className="mfill d" ref={mDFill} />
              </div>
              <span className="mval" ref={mDVal}>
                +0.0
              </span>
            </div>
            <div className="meter sum">
              <span className="ml">Σ</span>
              <div className="mrail">
                <div className="mcenter" />
                <div className="mfill u" ref={mUFill} />
              </div>
              <span className="mval" ref={mUVal}>
                +0.0
              </span>
            </div>
            <p className="msat" ref={satRef}>
              서보 한계 ±{SIM.MAXTURN} rad/s
            </p>
          </div>

          <h2>프리셋</h2>
          <div className="presets">
            {PRESETS.map((p, i) => (
              <button
                key={p.label}
                className="preset"
                onClick={() => applyPreset(p)}
                type="button"
              >
                <span className="ptxt">
                  <span className="pl">{p.label}</span>
                  <span className="ph">{p.hint}</span>
                </span>
                <PresetIcon idx={i} />
              </button>
            ))}
          </div>

          <div className="field">
            <label htmlFor="player">드라이버 이름</label>
            <input
              id="player"
              type="text"
              maxLength={24}
              placeholder="예: 제어팀 김OO"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="run-row">
            <button className="btn btn-go" onClick={start} type="button">
              주행 시작
            </button>
            <button className="btn btn-ghost" onClick={stop} type="button">
              정지 · 리셋
            </button>
          </div>
        </div>
      </section>

      {/* 리더보드 */}
      <section className="panel board">
        <div className="board-head">
          <h2>리더보드</h2>
          <span className="sub">완주 시간 빠른 순</span>
          {persistent !== null && (
            <span className={`persist-tag ${persistent ? "on" : "off"}`}>
              {persistent ? "공유 DB 연결됨" : "이 세션 한정"}
            </span>
          )}
        </div>

        {errMsg && (
          <p className="empty" style={{ color: "var(--danger)" }}>
            {errMsg}
          </p>
        )}

        {sorted.length === 0 ? (
          <div className="empty">
            아직 완주 기록이 없습니다. 첫 주자가 되어 보세요.
          </div>
        ) : (
          <ul className="board-list">
            {sorted.map((e, i) => {
              const medal =
                i === 0 ? "①" : i === 1 ? "②" : i === 2 ? "③" : i + 1;
              const cls = `r${i + 1}${e.seed ? " seed" : ""}${
                e.id === freshId ? " fresh" : ""
              }`;
              return (
                <li key={e.id} className={cls}>
                  <span className="rk">{medal}</span>
                  <span className="who">
                    <span className="nm">{esc(e.name)}</span>
                    <span className="gn">
                      <span className="gchip p">Kp {fmtVal(e.kp)}</span>
                      <span className="gchip i">Ki {fmtVal(e.ki)}</span>
                      <span className="gchip d">Kd {fmtVal(e.kd)}</span>
                      <span className="gchip v">v {e.v}</span>
                    </span>
                  </span>
                  <span className="tm">
                    {e.t.toFixed(3)}
                    <span className="u">s</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        <div className="board-foot">
          <button
            className="link-btn"
            onClick={clearBoard}
            type="button"
            disabled={submitting}
          >
            기록 초기화(기준 기록은 유지)
          </button>
        </div>
      </section>
    </>
  );
}

// ── 슬라이더 소형 컴포넌트 (드래그 + 숫자 직접 입력) ───────────
function Slider({
  name,
  sub,
  value,
  range,
  accent,
  onChange,
}: {
  name: string;
  sub: string;
  value: number;
  range: { min: number; max: number; step: number };
  accent: string; // CSS 색 표현식 (예: "var(--p-color)")
  onChange: (v: number) => void;
}) {
  const fill = pct(value, range.min, range.max);
  // 타이핑 중간 상태("0.", 빈 칸)를 허용하기 위한 draft. null 이면 외부 값 표시.
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null); // 파싱 불가/범위 밖 입력은 직전 값 표시로 복원
    const x = parseFloat(draft);
    if (Number.isFinite(x)) onChange(snapTo(x, range));
  };
  return (
    <div
      className="slider"
      style={{ ["--accent" as string]: accent } as React.CSSProperties}
    >
      <div className="slabel">
        <span className="k">
          {name}
          <span className="sub">{sub}</span>
        </span>
        <input
          className="val"
          type="number"
          min={range.min}
          max={range.max}
          step={range.step}
          value={draft ?? fmtVal(value)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          aria-label={`${name} 직접 입력`}
        />
      </div>
      <input
        type="range"
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        style={{ ["--fill" as string]: fill } as React.CSSProperties}
        onChange={(e) => {
          setDraft(null);
          onChange(parseFloat(e.target.value));
        }}
        aria-label={name}
      />
    </div>
  );
}
