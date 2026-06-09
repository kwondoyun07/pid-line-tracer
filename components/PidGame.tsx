"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CENTER as C, N, ROAD_WIDTH, FIELD } from "@/lib/track";
import { makeCar, step, SIM, type Car, type Gains } from "@/lib/sim";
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

const fmt3 = (x: number) => (Math.round(x * 1000) / 1000).toFixed(3);
const pct = (v: number, min: number, max: number) =>
  `${((v - min) / (max - min)) * 100}%`;

function esc(s: string) {
  return s; // React가 텍스트를 자동 이스케이프하므로 별도 처리 불필요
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

  // 최신 name 을 ref 에 반영(제출 시 stale 방지)
  useEffect(() => {
    nameRef.current = name;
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
    const frac = Math.max(-1, Math.min(1, e / SIM.DNF));
    el.style.left = `${50 + frac * 50}%`;
    const m = Math.abs(frac);
    el.style.background =
      m < 0.45 ? "var(--good)" : m < 0.8 ? "var(--amber)" : "var(--danger)";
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
    const cols = 6;
    const sw = (hw * 2) / cols;
    const sh = 6;
    for (let r = 0; r < rows; r++) {
      for (let cc = 0; cc < cols; cc++) {
        ctx.fillStyle = (r + cc) % 2 === 0 ? "#eaf0f6" : "#11171f";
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
      ctx.save();
      ctx.translate(car.x, car.y);
      ctx.rotate(car.th);
      // 전방 주시 센서
      ctx.fillStyle = "rgba(224,152,46,.9)";
      ctx.beginPath();
      ctx.arc(SIM.LOOK, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(224,152,46,.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(SIM.LOOK, 0);
      ctx.stroke();
      // 차체
      const col =
        car.state === "dnf"
          ? "#e5544b"
          : car.state === "finish"
            ? "#5bc98a"
            : "#52d6ce";
      ctx.fillStyle = col;
      roundRect(ctx, -9, -6, 18, 12, 3);
      ctx.fill();
      ctx.fillStyle = "rgba(6,20,18,.55)";
      roundRect(ctx, 3, -4, 5, 8, 1.5);
      ctx.fill();
      ctx.restore();
    },
    [],
  );

  const draw = useCallback(() => {
    const ctx = ctxRef.current;
    const car = carRef.current;
    if (!ctx) return;
    ctx.clearRect(0, 0, FIELD.w, FIELD.h);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    // 도로
    ctx.strokeStyle = "#28323f";
    ctx.lineWidth = ROAD_WIDTH;
    tracePath(ctx);
    ctx.stroke();
    ctx.strokeStyle = "#323d4b";
    ctx.lineWidth = ROAD_WIDTH - 8;
    tracePath(ctx);
    ctx.stroke();
    // 따라갈 중심선
    ctx.strokeStyle = "#e0982e";
    ctx.lineWidth = 2.4;
    ctx.setLineDash([12, 12]);
    tracePath(ctx);
    ctx.stroke();
    ctx.setLineDash([]);
    // 출발/도착선
    drawStartLine(ctx);
    // 자취
    const trail = trailRef.current;
    if (trail.length > 1) {
      ctx.lineWidth = 2.4;
      for (let i = 1; i < trail.length; i++) {
        const al = i / trail.length;
        ctx.strokeStyle = `rgba(82,214,206,${al * 0.7})`;
        ctx.beginPath();
        ctx.moveTo(trail[i - 1][0], trail[i - 1][1]);
        ctx.lineTo(trail[i][0], trail[i][1]);
        ctx.stroke();
      }
    }
    if (car) drawCar(ctx, car);
  }, [tracePath, drawStartLine, drawCar]);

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
      if (car.state === "finish") {
        setStatus({ label: "완주!", kind: "fin" });
        updateErr(0);
        void submitScore(car.t);
      } else if (car.state === "dnf") {
        setStatus({ label: "코스 이탈 · DNF", kind: "dnf" });
        if (errFillRef.current)
          errFillRef.current.style.background = "var(--danger)";
      } else if (car.state === "timeout") {
        setStatus({ label: "시간 초과", kind: "dnf" });
      }
    },
    [submitScore, updateErr],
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
        accRef.current -= SIM.DT;
      }
      if (clockRef.current) clockRef.current.textContent = car.t.toFixed(2);
      updateErr(car.e);
      draw();
      if (car.state === "run") {
        rafRef.current = requestAnimationFrame(loop);
      } else {
        rafRef.current = null;
        finishRun(car);
      }
    },
    [draw, updateErr, finishRun],
  );

  const reset = useCallback(() => {
    const car = makeCar();
    carRef.current = car;
    trailRef.current = [];
    accRef.current = 0;
    lastRef.current = 0;
    if (clockRef.current) clockRef.current.textContent = "0.00";
    setStatus({ label: "대기", kind: "" });
    resetErr();
    draw();
  }, [draw, resetErr]);

  const start = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    reset();
    if (carRef.current) carRef.current.state = "run";
    setStatus({ label: "주행 중", kind: "run" });
    lastRef.current = 0;
    rafRef.current = requestAnimationFrame(loop);
  }, [reset, loop]);

  const stop = useCallback(() => {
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
    carRef.current = makeCar();
    resetErr();
    draw();
    void loadBoard();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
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
          <div className="track-frame">
            <canvas id="track" ref={canvasRef} />
            <div className="hud">
              <div className="clock">
                <span ref={clockRef}>0.00</span>
                <span className="unit">s</span>
              </div>
              <span className={`badge ${status.kind}`}>{status.label}</span>
            </div>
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
              display={fmt3(gains.kp)}
              onChange={onSlide("kp")}
            />
            <Slider
              name="Ki"
              sub="누적 오차"
              value={gains.ki}
              range={RANGES.ki}
              display={fmt3(gains.ki)}
              onChange={onSlide("ki")}
            />
            <Slider
              name="Kd"
              sub="오차 추세"
              value={gains.kd}
              range={RANGES.kd}
              display={fmt3(gains.kd)}
              onChange={onSlide("kd")}
            />
            <Slider
              name="속도"
              sub="px/s"
              value={gains.v}
              range={RANGES.v}
              display={`${Math.round(gains.v)} px/s`}
              onChange={onSlide("v")}
            />
          </div>

          <h2>프리셋</h2>
          <div className="presets">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                className="preset"
                onClick={() => applyPreset(p)}
                type="button"
              >
                <span className="pl">{p.label}</span>
                <span className="ph">{p.hint}</span>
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
                      Kp {fmt3(e.kp)} · Ki {fmt3(e.ki)} · Kd {fmt3(e.kd)} · v{" "}
                      {e.v}
                    </span>
                  </span>
                  <span className="tm">
                    {e.t.toFixed(2)}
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

// ── 슬라이더 소형 컴포넌트 ─────────────────────────────────────
function Slider({
  name,
  sub,
  value,
  range,
  display,
  onChange,
}: {
  name: string;
  sub: string;
  value: number;
  range: { min: number; max: number; step: number };
  display: string;
  onChange: (v: number) => void;
}) {
  const fill = pct(value, range.min, range.max);
  return (
    <div className="slider">
      <div className="slabel">
        <span className="k">
          {name}
          <span className="sub">{sub}</span>
        </span>
        <span className="val">{display}</span>
      </div>
      <input
        type="range"
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        style={{ ["--fill" as string]: fill } as React.CSSProperties}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        aria-label={name}
      />
    </div>
  );
}
