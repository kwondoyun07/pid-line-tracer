# 디자인 업그레이드 구현 계획 (폴리시 · 게임 필 · 정보 디자인)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PID 라인 트레이서 데모의 프레젠테이션 레이어(배경·트랙 캔버스·이펙트·정보 디자인)를 물리 변경 없이 업그레이드한다.

**Architecture:** 물리(`lib/sim.ts`·`lib/track.ts`)는 절대 수정하지 않고, `components/PidGame.tsx`의 드로잉 코드와 `app/globals.css`, `app/layout.tsx`(폰트)만 변경한다. 트랙 정적 요소는 오프스크린 캔버스에 1회 렌더해 매 프레임 `drawImage`로 합성하고, 스키드 마크·파티클도 각각 오프스크린 레이어/별도 rAF 루프로 처리한다. 모든 시각 자산은 CSS/캔버스/SVG로만 구현한다(이미지 에셋 금지 — 오프라인 발표 안전).

**Tech Stack:** Next.js 15 (App Router) · React 19 · TypeScript strict · Canvas 2D · `next/font/google` · CSS `color-mix()`

**스펙:** `docs/superpowers/specs/2026-06-10-design-upgrade-design.md`

---

## 절대 불변 조건

- `lib/sim.ts`, `lib/track.ts`, `lib/scores.ts`, `lib/db.ts`, `app/api/scores/route.ts`는 **한 줄도 수정하지 않는다**. 랩타임·판정이 바뀌면 실패다.
- 이미지 파일을 추가하지 않는다. CSS/캔버스/SVG만 사용.
- `Math.random()`은 시각 전용 코드(노이즈 타일, 파티클)에서만 사용한다. 물리 루프(`step` 호출부) 입력에는 절대 쓰지 않는다.

## 공통 검증 절차 (모든 태스크의 "검증" 단계에서 실행)

```powershell
# 1) 타입 체크 — 출력 없이 종료(exit 0)해야 한다
npx tsc --noEmit

# 2) 물리 회귀 가드 — 6줄 전부 PASS 여야 한다 (Task 1에서 구축)
node scripts/check-physics.cjs
```

스크린샷(육안 확인용). dev 서버는 첫 태스크에서 백그라운드로 띄워 세션 내내 유지한다:

```powershell
# dev 서버(이미 떠 있으면 생략) — 백그라운드로 실행
npm run dev

# 워밍업(첫 컴파일 유발) 후 스크린샷. <NN>은 태스크 번호로 치환
curl.exe -s -o $null http://localhost:3000
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --disable-gpu --hide-scrollbars --window-size=1280,1700 --virtual-time-budget=10000 --screenshot=".shots\task<NN>.png" http://localhost:3000
```

스크린샷 파일을 Read 툴(이미지 읽기)로 열어 의도한 변화가 보이는지 확인한다.

> **폰트 주의:** Task 3부터 `next/font/google`을 쓰므로 dev 서버 최초 기동 시 네트워크가 1회 필요하다(빌드 시 폰트 다운로드·셀프호스트). 오프라인 발표 전에 반드시 한 번 `npm run build`를 돌려 캐시해 둘 것.

---

### Task 1: 물리 회귀 하니스 + 기준선 확보

스펙의 `/tmp/pidsim` 하니스는 현재 머신에 존재하지 않으므로 저장소 안에 새로 만든다. `lib`를 CommonJS로 컴파일한 뒤 프리셋 4종 + 시드 2종 게인으로 완주 시뮬레이션을 돌려 `{state, t, prog}`를 기준선 JSON과 비교한다. 시뮬레이션은 결정적(난수 없음)이므로 드로잉만 바뀌면 결과가 항상 동일해야 한다.

**Files:**
- Create: `scripts/check-physics.cjs`
- Create: `scripts/physics-baseline.json` (`--write` 실행으로 생성)
- Modify: `.gitignore` (말미에 2줄 추가)

- [ ] **Step 1: 하니스 스크립트 작성**

`scripts/check-physics.cjs` 생성:

```js
// 물리 회귀 가드: 디자인 작업 중 lib/sim.ts·lib/track.ts 가 변하지 않았음을
// 프리셋 4종 + 시드 2종 게인의 랩 결과로 확인한다. 시뮬레이션은 결정적이다.
// 사용법:
//   node scripts/check-physics.cjs --write   # 기준선(physics-baseline.json) 생성
//   node scripts/check-physics.cjs           # 기준선과 비교, 불일치 시 exit 1
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const TMP = path.join(ROOT, ".physics-tmp");
const BASELINE = path.join(__dirname, "physics-baseline.json");

// lib 를 CommonJS 로 단독 컴파일(파일을 직접 지정하면 tsconfig 는 무시된다)
execSync(
  "npx tsc lib/track.ts lib/sim.ts lib/scores.ts --module commonjs --target es2020 --outDir .physics-tmp --skipLibCheck",
  { cwd: ROOT, stdio: "inherit" },
);

const { makeCar, step } = require(path.join(TMP, "sim.js"));
const { PRESETS, SEED_SCORES } = require(path.join(TMP, "scores.js"));

const cases = [
  ...PRESETS.map((p) => ({ label: `preset:${p.label}`, g: p })),
  ...SEED_SCORES.map((s) => ({ label: `seed:${s.name}`, g: s })),
];

const results = cases.map(({ label, g }) => {
  const car = makeCar();
  car.state = "run";
  while (car.state === "run")
    step(car, { kp: g.kp, ki: g.ki, kd: g.kd, v: g.v });
  return {
    label,
    state: car.state,
    t: Math.round(car.t * 100) / 100,
    prog: car.prog,
  };
});

if (process.argv.includes("--write")) {
  fs.writeFileSync(BASELINE, JSON.stringify(results, null, 2) + "\n");
  console.log(`기준선 저장: ${BASELINE}`);
  for (const r of results) console.log(`  ${r.label} → ${r.state} ${r.t}s`);
  process.exit(0);
}

const expected = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
let fail = false;
for (let i = 0; i < expected.length; i++) {
  const e = expected[i];
  const r = results[i];
  const same =
    r &&
    e.label === r.label &&
    e.state === r.state &&
    e.t === r.t &&
    e.prog === r.prog;
  console.log(
    `${same ? "PASS" : "FAIL"} ${e.label} → ${r ? `${r.state} ${r.t}s` : "(없음)"} (기준 ${e.state} ${e.t}s)`,
  );
  if (!same) fail = true;
}
process.exit(fail ? 1 : 0);
```

- [ ] **Step 2: `.gitignore`에 산출물 제외 추가**

`.gitignore` 말미(현재 `next-env.d.ts` 줄 뒤)에 추가:

```
# 물리 회귀 하니스 / 스크린샷 산출물
/.physics-tmp
/.shots
```

- [ ] **Step 3: 기준선 생성 및 검증 실행**

```powershell
node scripts/check-physics.cjs --write
node scripts/check-physics.cjs
```

기대: `--write`가 6개 케이스(`preset:P만 (약)`, `preset:P만 (강·진동)`, `preset:PD (안정)`, `preset:PID (질주)`, `seed:데모봇 (잘 튜닝된 PID)`, `seed:P만 사용한 봇`)의 결과를 출력하고 JSON을 저장한다. 두 번째 실행은 6줄 전부 `PASS`, exit 0.

새너티 체크: `preset:PID (질주)`와 `seed:데모봇 (잘 튜닝된 PID)`은 게인이 동일(kp 0.75/ki 0.05/kd 0.45/v 265)하므로 **t가 서로 같아야 한다**. `preset:P만 (약)`은 `dnf`, 나머지는 `finish`가 정상이다.

- [ ] **Step 4: 기준선 스크린샷 확보**

```powershell
New-Item -ItemType Directory -Force .shots
npm run dev   # 백그라운드 실행, 이후 태스크에서도 유지
curl.exe -s -o $null http://localhost:3000
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --disable-gpu --hide-scrollbars --window-size=1280,1700 --virtual-time-budget=10000 --screenshot=".shots\task01-baseline.png" http://localhost:3000
```

`.shots\task01-baseline.png`를 Read 툴로 열어 현재(변경 전) UI가 정상 렌더됐는지 확인.

- [ ] **Step 5: 커밋**

```powershell
git add scripts/check-physics.cjs scripts/physics-baseline.json .gitignore
git commit -m "물리 회귀 하니스 추가: 프리셋·시드 랩 결과 기준선 비교" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 2: P/I/D 색 시스템 (CSS 변수 + 슬라이더·미터 항별 색)

각 항에 고유색(P=시안, I=호박, D=보라 신규 `#a78bfa`, v=무채색)을 부여하고 슬라이더·미터가 공유하게 한다. 알파 변형은 `color-mix()`로 만든다(발표 환경 Chrome에서 지원).

**Files:**
- Modify: `app/globals.css` (`:root` 변수, `.mfill.*`, `.ml`, `.slider`, `input[type="range"]`)
- Modify: `components/PidGame.tsx` (Slider에 `accent` prop, 미터 라벨 클래스)

- [ ] **Step 1: CSS 변수 선언**

`app/globals.css`의 `:root`에서 `--danger: #e5544b;` 줄 바로 아래에 추가:

```css
  /* P/I/D 항별 색 — 슬라이더·미터·스파크라인·리더보드 칩이 공유한다.
     색만으로 항의 역할을 따라가게 하는 것이 목적(발표 교육 효과).
     캔버스 코드(PidGame.tsx 의 TERM_RGB)와 값이 동기화되어야 한다. */
  --p-color: #52d6ce;
  --i-color: #e0982e;
  --d-color: #a78bfa;
  --v-color: #c7d3dd; /* 속도 v — 물리 항이 아니므로 무채색 */
```

- [ ] **Step 2: 미터 채움색을 변수로 교체**

`app/globals.css`에서 다음 블록을:

```css
.mfill.p {
  background: var(--cyan);
}
.mfill.i {
  background: var(--amber);
}
.mfill.d {
  background: #9d7bd8;
}
```

이렇게 교체(D는 `#9d7bd8` → 신규 변수 `#a78bfa`로 밝아진다):

```css
.mfill.p {
  background: var(--p-color);
}
.mfill.i {
  background: var(--i-color);
}
.mfill.d {
  background: var(--d-color);
}
```

- [ ] **Step 3: 미터 라벨에도 항별 색 적용**

`app/globals.css`에서 `.meter.sum .ml { ... }` 규칙 바로 아래에 추가:

```css
.meter .ml.p {
  color: var(--p-color);
}
.meter .ml.i {
  color: var(--i-color);
}
.meter .ml.d {
  color: var(--d-color);
}
```

`components/PidGame.tsx`의 미터 JSX에서 라벨 3곳의 클래스를 변경(Σ 미터는 그대로):

- `<span className="ml">P</span>` → `<span className="ml p">P</span>`
- `<span className="ml">I</span>` → `<span className="ml i">I</span>`
- `<span className="ml">D</span>` → `<span className="ml d">D</span>`

- [ ] **Step 4: Slider 컴포넌트에 accent prop 추가**

`components/PidGame.tsx` 하단의 `Slider` 함수 시그니처와 루트 div를 교체:

```tsx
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
```

루트 div(`<div className="slider">`)를:

```tsx
    <div
      className="slider"
      style={{ ["--accent" as string]: accent } as React.CSSProperties}
    >
```

- [ ] **Step 5: 슬라이더 호출부 4곳에 accent 전달**

`components/PidGame.tsx`의 `<div className="slider-group">` 안 4개 호출에 한 줄씩 추가:

- `Kp` 슬라이더: `accent="var(--p-color)"`
- `Ki` 슬라이더: `accent="var(--i-color)"`
- `Kd` 슬라이더: `accent="var(--d-color)"`
- `속도` 슬라이더: `accent="var(--v-color)"`

예시(Kp):

```tsx
            <Slider
              name="Kp"
              sub="현재 오차"
              value={gains.kp}
              range={RANGES.kp}
              accent="var(--p-color)"
              onChange={onSlide("kp")}
            />
```

- [ ] **Step 6: 슬라이더 CSS를 accent 변수 기반으로 교체**

`app/globals.css`에서 `.slider .val { ... }`, `.slider .val:focus { ... }` 두 규칙을 교체:

```css
.slider {
  --accent: var(--cyan);
}
.slider .val {
  font-family: var(--mono);
  font-size: 13px;
  color: var(--accent);
  width: 88px;
  text-align: right;
  background: color-mix(in srgb, var(--accent) 7%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 22%, transparent);
  border-radius: 6px;
  padding: 2px 6px;
  outline: none;
  -moz-appearance: textfield;
  appearance: textfield;
}
.slider .val:focus {
  border-color: color-mix(in srgb, var(--accent) 60%, transparent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
```

`input[type="range"]` 트랙·thumb 규칙들도 교체(`--teal`/`--teal-br` → `--accent`):

```css
input[type="range"] {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: linear-gradient(
    90deg,
    var(--accent) 0%,
    var(--accent) var(--fill, 40%),
    var(--line) var(--fill, 40%),
    var(--line) 100%
  );
  outline: none;
  cursor: pointer;
}
input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--ink);
  border: 3px solid var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent);
}
input[type="range"]::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--ink);
  border: 3px solid var(--accent);
}
input[type="range"]:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 45%, transparent);
}
```

- [ ] **Step 7: 검증**

공통 검증 절차 실행(tsc·물리 체크·스크린샷 `.shots\task02.png`). 스크린샷에서 확인할 것: Kp 슬라이더가 시안, Ki가 호박, Kd가 보라, 속도가 화이트 계열 / 미터 P·I·D 라벨과 채움색이 같은 색.

- [ ] **Step 8: 커밋**

```powershell
git add app/globals.css components/PidGame.tsx
git commit -m "P/I/D 색 시스템: CSS 변수 도입, 슬라이더·미터 항별 색 적용" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 3: 타이포(next/font) + 배경 비네트 + 패널 폴리시

웹폰트를 `next/font`로 번들하고(오프라인 안전), 배경에 라디얼 비네트 + 저대비 블루프린트 그리드, 패널에 보더 그라디언트와 깊이를 더하고, 랩타임 시계를 대형화한다.

**Files:**
- Modify: `app/layout.tsx` (전체 교체)
- Modify: `app/globals.css` (`--mono`/`--sans`, `body`, `.panel`, `.clock`, `h1.title`)

- [ ] **Step 1: layout.tsx를 next/font 기반으로 교체**

`app/layout.tsx` 전체를 다음으로 교체:

```tsx
import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans_KR } from "next/font/google";
import "./globals.css";

// 오프라인 발표 안전: 구글 폰트 CDN 링크 대신 next/font 로 빌드 시 셀프호스트.
const plexSans = IBM_Plex_Sans_KR({
  weight: ["400", "500", "600", "700"],
  display: "swap",
  preload: false, // 한글은 unicode-range 분할 서브셋이라 단일 프리로드 대상이 없다
  variable: "--font-sans",
});
const plexMono = IBM_Plex_Mono({
  weight: ["400", "500", "600"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "라인 트레이싱 · PID 제어 체험",
  description:
    "Kp · Ki · Kd 를 직접 튜닝해 가상 RC카로 코스를 가장 빠르게 완주해 보세요. PID 제어 발표용 인터랙티브 데모.",
};

export const viewport: Viewport = {
  themeColor: "#0B1116",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko" className={`${plexSans.variable} ${plexMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
```

- [ ] **Step 2: 폰트 변수를 디자인 토큰에 연결**

`app/globals.css`의 `:root`에서 `--mono`/`--sans` 두 줄을 교체:

```css
  --mono: var(--font-mono), "IBM Plex Mono", ui-monospace, "SF Mono", Menlo,
    monospace;
  --sans: var(--font-sans), "IBM Plex Sans KR", system-ui, -apple-system,
    "Segoe UI", Roboto, sans-serif;
```

- [ ] **Step 3: 배경 비네트 + 블루프린트 그리드**

`app/globals.css`의 `body` 규칙에서 `background-image`/`background-size` 부분을 교체(나머지 속성은 유지):

```css
body {
  background: var(--bg);
  background-image:
    radial-gradient(
      140% 100% at 50% 0%,
      transparent 58%,
      rgba(3, 7, 11, 0.62) 100%
    ),
    radial-gradient(
      900px 520px at 78% -8%,
      rgba(14, 124, 134, 0.12),
      transparent 60%
    ),
    repeating-linear-gradient(0deg, var(--bg-grid) 0 1px, transparent 1px 44px),
    repeating-linear-gradient(
      90deg,
      var(--bg-grid) 0 1px,
      transparent 1px 44px
    );
  background-attachment: fixed, scroll, scroll, scroll;
  color: var(--ink);
  font-family: var(--sans);
  -webkit-font-smoothing: antialiased;
  line-height: 1.5;
}
```

(기존 `background-size: auto, 44px 44px, 44px 44px;` 줄은 삭제 — repeating-linear-gradient 가 주기를 내장한다.)

- [ ] **Step 4: 패널 보더 그라디언트 + 깊이**

`app/globals.css`의 `.panel` 규칙을 교체:

```css
.panel {
  /* 이중 배경: 안쪽은 패널색, 보더 영역만 대각 그라디언트(저비용 유리감) */
  background:
    linear-gradient(var(--panel), var(--panel)) padding-box,
    linear-gradient(
        165deg,
        rgba(82, 214, 206, 0.22),
        var(--line) 30%,
        var(--line) 70%,
        rgba(167, 139, 250, 0.18)
      )
      border-box;
  border: 1px solid transparent;
  border-radius: var(--radius);
  box-shadow:
    inset 0 1px 0 rgba(231, 238, 244, 0.045),
    0 14px 34px rgba(0, 0, 0, 0.35);
}
```

- [ ] **Step 5: 랩타임 시계 대형화 + 제목 위계**

`app/globals.css`의 `.clock`·`.clock .unit` 규칙을 교체:

```css
.clock {
  font-family: var(--mono);
  font-size: 44px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.01em;
  color: var(--cyan);
  text-shadow: 0 0 22px rgba(82, 214, 206, 0.3);
  line-height: 1;
}
.clock .unit {
  font-size: 16px;
  color: var(--muted-d);
  margin-left: 3px;
}
```

`h1.title`의 `font-size`를 `clamp(26px, 4.6vw, 40px)` → `clamp(28px, 5vw, 46px)`로 변경.

- [ ] **Step 6: 검증**

공통 검증 절차 실행(`.shots\task03.png`). 확인할 것: 가장자리 비네트, 패널 보더에 미묘한 색 그라디언트, 시계가 크게(44px), 폰트가 여전히 IBM Plex로 렌더(셀프호스트 — devtools 없이도 글꼴 모양으로 확인 가능).

- [ ] **Step 7: 커밋**

```powershell
git add app/layout.tsx app/globals.css
git commit -m "배경 비네트·패널 폴리시, next/font 셀프호스트, 랩타임 시계 대형화" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 4: 트랙 정적 레이어 분리 + 도로 글로우·노이즈·출발선 강조

트랙의 정적 요소(도로·글로우·노이즈·연석·중심선·출발선)를 오프스크린 캔버스에 1회 렌더하고 매 프레임 `drawImage` 한 번으로 합성한다. `shadowBlur`(비싼 연산)가 프레임 루프에서 빠지므로 성능도 좋아진다.

**Files:**
- Modify: `components/PidGame.tsx` (`makeNoiseTile` 신설, `buildTrackLayer` 신설, `draw` 도로부 교체, `drawStartLine` 강조, 마운트 effect)

- [ ] **Step 1: 노이즈 타일 함수 추가**

`components/PidGame.tsx`에서 `CURB_ZONES` IIFE 정의 바로 아래(컴포넌트 밖)에 추가:

```tsx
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
```

- [ ] **Step 2: 트랙 레이어 ref + 빌드 함수 추가**

ref 선언부(`const sparkRef = ...` 근처)에 추가:

```tsx
  // 정적 트랙 레이어(도로·연석·중심선·출발선) — 마운트 시 1회 렌더
  const trackLayerRef = useRef<HTMLCanvasElement | null>(null);
```

`drawCurbs` 정의 바로 아래에 추가:

```tsx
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
      // 도로 외곽 글로우(정적 레이어이므로 shadowBlur 1회 비용만 든다)
      ctx.save();
      ctx.shadowColor = "rgba(82, 214, 206, 0.28)";
      ctx.shadowBlur = 22;
      ctx.strokeStyle = "rgba(18, 26, 34, 0.9)";
      ctx.lineWidth = ROAD_WIDTH + 6;
      tracePath(ctx);
      ctx.stroke();
      ctx.restore();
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
```

- [ ] **Step 3: draw()의 도로 그리기를 drawImage로 교체**

`draw` 콜백에서 `clearRect` 직후부터 `drawStartLine(ctx);`까지(도로/연석/중심선/출발선 그리던 부분 전체)를 다음으로 교체:

```tsx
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
    // 베스트 랩 고스트 라인
    ...(이하 기존 코드 그대로: 고스트 → 자취 → drawCar → DNF 표시)
```

`draw`의 deps 배열을 `[tracePath, drawStartLine, drawCar, drawCurbs]` → `[drawCar]`로 줄인다.

- [ ] **Step 4: 출발선 체커 강조**

`drawStartLine`에서 체커 파라미터를 변경:

- `const cols = 6;` → `const cols = 8;`
- `const sh = 6;` → `const sh = 7;`
- `ctx.fillStyle = (r + cc) % 2 === 0 ? "#eaf0f6" : "#11171f";` → `ctx.fillStyle = (r + cc) % 2 === 0 ? "#f2f7fb" : "#0d141c";`

- [ ] **Step 5: 마운트 시 레이어 빌드**

마운트 `useEffect`에서 `ctxRef.current = ctx;` 줄 다음에 추가:

```tsx
    buildTrackLayer(dpr);
```

- [ ] **Step 6: 검증**

공통 검증 절차 실행(`.shots\task04.png`). 확인할 것: 도로 외곽에 은은한 시안 글로우, 도로면에 미세 노이즈 질감, 출발선 체커가 더 촘촘하고 선명, 트랙/연석/중심선은 기존과 동일한 형상. **물리 체크 6줄 PASS 필수.**

- [ ] **Step 7: 커밋**

```powershell
git add components/PidGame.tsx
git commit -m "트랙 정적 레이어 분리: 도로 글로우·아스팔트 노이즈·출발선 강조" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 5: 글로우 트레일 + 스키드 마크

차량 궤적을 속도 비례 두께·알파의 발광 라인(글로우 패스 + 코어 패스 2회 스트로크)으로 바꾸고, 포화 + 큰 오차일 때 노면에 스키드 마크를 누적한다(별도 오프스크린 캔버스, 랩 동안 잔존, 리셋 시 클리어).

**Files:**
- Modify: `components/PidGame.tsx` (`SKID_E` 상수, 스키드 레이어 ref, `loop` 내 스키드 기록, `draw` 자취부 교체, `reset` 클리어, 마운트 effect)

- [ ] **Step 1: 상수와 ref 추가**

`SPARK_CAP` 상수 정의 근처에 추가:

```tsx
// 스키드 마크 임계: 서보 포화 + 횡오차가 이 값(px)을 넘으면 타이어 자국을 남긴다
const SKID_E = 22;
```

ref 선언부(`trackLayerRef` 근처)에 추가:

```tsx
  // 스키드 마크 누적 레이어(랩 동안 잔존, 리셋 시 클리어)
  const skidLayerRef = useRef<HTMLCanvasElement | null>(null);
  const skidCtxRef = useRef<CanvasRenderingContext2D | null>(null);
```

- [ ] **Step 2: 마운트 시 스키드 레이어 생성**

마운트 `useEffect`의 `buildTrackLayer(dpr);` 다음에 추가:

```tsx
    const skid = document.createElement("canvas");
    skid.width = FIELD.w * dpr;
    skid.height = FIELD.h * dpr;
    const skidCtx = skid.getContext("2d");
    if (skidCtx) {
      skidCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      skidLayerRef.current = skid;
      skidCtxRef.current = skidCtx;
    }
```

- [ ] **Step 3: 루프에서 스키드 기록**

`loop`의 물리 스텝 while 문 안, `eHistRef.current.push(car.e);` 줄 앞에 추가:

```tsx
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
```

- [ ] **Step 4: draw()에서 스키드 레이어 합성**

`draw`에서 트랙 레이어 `drawImage` 직후에 추가:

```tsx
    const skid = skidLayerRef.current;
    if (skid) ctx.drawImage(skid, 0, 0, FIELD.w, FIELD.h);
```

- [ ] **Step 5: draw()의 자취를 글로우 트레일로 교체**

`draw`의 자취 블록(`const trail = trailRef.current;` ~ 그 for 루프 끝)을 교체:

```tsx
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
```

- [ ] **Step 6: reset()에서 스키드 클리어**

`reset` 콜백에서 `eHistRef.current = [];` 줄 다음에 추가:

```tsx
    skidCtxRef.current?.clearRect(0, 0, FIELD.w, FIELD.h);
```

- [ ] **Step 7: 검증**

공통 검증 절차 실행(`.shots\task05.png` — 정지 화면이라 트레일은 안 보임). 동작 확인은 수동: 브라우저에서 `P만 (강·진동)` 프리셋 실행 → 진동 구간에서 어두운 스키드 마크 누적 + 트레일이 발광 라인으로 보이는지, `정지 · 리셋` 시 스키드가 사라지는지 확인. **물리 체크 6줄 PASS 필수.**

- [ ] **Step 8: 커밋**

```powershell
git add components/PidGame.tsx
git commit -m "글로우 트레일·스키드 마크: 속도 비례 발광 자취와 포화 타이어 자국" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 6: DNF·완주 이펙트 (셰이크 · 파티클 · 플래시 · 점멸 · 베스트 펄스)

DNF 시 캔버스 셰이크(0.4s) + 파편 파티클 + 차량 점멸, 완주 시 체커 플래시 + 시안/호박 컨페티, 베스트 갱신 시 랩타임 펄스. 파티클은 별도 rAF 루프(~1초)로 굴린다(메인 루프는 주행 종료 시 멈추므로).

**Files:**
- Modify: `components/PidGame.tsx` (Particle 타입, refs, `spawnParticles`/`fxLoop`, `finishRun`·`reset`·`draw`·JSX·unmount)
- Modify: `app/globals.css` (shake/flash/pulse 키프레임)

- [ ] **Step 1: 파티클 타입·refs·생성 함수 추가**

`components/PidGame.tsx`의 `Status` 인터페이스 아래에 추가:

```tsx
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
```

state 선언부(`const [bestT, ...]` 다음)에 추가:

```tsx
  const [shake, setShake] = useState(false);
  const [flash, setFlash] = useState(false);
  const [pulse, setPulse] = useState(false);
```

ref 선언부(`skidCtxRef` 근처)에 추가:

```tsx
  // 이펙트 파티클: 메인 루프 종료 후 별도 rAF(~1초)로 굴린다
  const particlesRef = useRef<Particle[]>([]);
  const fxRafRef = useRef<number | null>(null);
  const fxLastRef = useRef(0);
  const fxTimersRef = useRef<number[]>([]);
  const dnfBlinkRef = useRef(0); // DNF 차량 점멸 누적 시간(s)
```

`drawSpark` 정의 앞에 추가:

```tsx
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
```

- [ ] **Step 2: draw()에 파티클 렌더 + DNF 점멸 적용**

`draw`에서 `if (car) drawCar(ctx, car);` 줄을 교체:

```tsx
    if (car) {
      // DNF 직후 1초간 점멸(이펙트 루프가 도는 동안 8Hz 토글)
      const blinkOff =
        car.state === "dnf" &&
        fxRafRef.current !== null &&
        Math.floor(dnfBlinkRef.current * 8) % 2 === 1;
      if (!blinkOff) drawCar(ctx, car);
    }
```

`draw`의 맨 끝(DNF 지점 표시 블록 뒤)에 추가:

```tsx
    // 이펙트 파티클
    for (const p of particlesRef.current) {
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
```

- [ ] **Step 3: 이펙트 rAF 루프 추가**

`draw` 정의 다음에 추가:

```tsx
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
```

- [ ] **Step 4: finishRun에 이펙트 트리거 연결**

`finishRun`을 교체:

```tsx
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
          label: `완주 · ${car.t.toFixed(2)}s${isBest ? " · 베스트!" : ""}`,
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
```

- [ ] **Step 5: reset()에서 이펙트 정리**

`reset` 콜백 맨 앞(`const car = makeCar();` 앞)에 추가 — `start`/`stop` 모두 `reset`을 거치므로 여기 한 곳이면 충분하다:

```tsx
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
```

unmount 클린업(마운트 effect 의 `return () => {...}`)에도 추가:

```tsx
      if (fxRafRef.current) cancelAnimationFrame(fxRafRef.current);
      for (const id of fxTimersRef.current) clearTimeout(id);
```

- [ ] **Step 6: JSX에 셰이크·플래시·펄스 연결**

- `<div className="track-frame">` → `` <div className={`track-frame${shake ? " shake" : ""}`}> ``
- `track-frame` 안 `.hud-right` div 다음에 추가: `{flash && <div className="finish-flash" />}`
- `<div className="clock">` → `` <div className={`clock${pulse ? " pulse" : ""}`}> ``

- [ ] **Step 7: CSS 키프레임 추가**

`app/globals.css`의 `.spark-cv` 규칙 다음에 추가:

```css
/* ── 주행 종료 이펙트 ───────────────────────────────────────── */
@keyframes shake {
  0%,
  100% {
    transform: translate(0, 0);
  }
  20% {
    transform: translate(-5px, 2px);
  }
  40% {
    transform: translate(4px, -2px);
  }
  60% {
    transform: translate(-3px, 1px);
  }
  80% {
    transform: translate(2px, -1px);
  }
}
.track-frame.shake {
  animation: shake 0.4s linear;
}

.finish-flash {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: repeating-conic-gradient(
      rgba(231, 238, 244, 0.85) 0% 25%,
      rgba(13, 19, 26, 0.85) 0% 50%
    )
    0 0 / 36px 36px;
  animation: flashout 0.7s ease-out forwards;
}
@keyframes flashout {
  0% {
    opacity: 0.5;
  }
  100% {
    opacity: 0;
  }
}

@keyframes clockpulse {
  0% {
    transform: scale(1);
  }
  35% {
    transform: scale(1.12);
    color: #aef3ee;
  }
  100% {
    transform: scale(1);
  }
}
.clock.pulse {
  animation: clockpulse 0.9s ease;
  transform-origin: left bottom;
}
```

`@media (prefers-reduced-motion: reduce)` 블록에 추가:

```css
  .track-frame.shake,
  .finish-flash,
  .clock.pulse {
    animation: none;
  }
```

- [ ] **Step 8: 검증**

공통 검증 절차 실행(`.shots\task06.png`). 수동 확인: `P만 (약)` 프리셋 → DNF 시 셰이크 + 파편 + 차량 점멸 / `PID (질주)` → 완주 시 체커 플래시 + 컨페티, 첫 완주(베스트)에 시계 펄스. **물리 체크 6줄 PASS 필수.**

- [ ] **Step 9: 커밋**

```powershell
git add components/PidGame.tsx app/globals.css
git commit -m "DNF·완주 이펙트: 셰이크·파편/컨페티 파티클·체커 플래시·베스트 펄스" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 7: 출발 카운트다운 (3·2·1·GO ≈ 1초, 재클릭 즉시 출발)

`start`를 카운트다운(0/250/500/750ms에 3·2·1·GO, 750ms에 실제 출발)과 실제 출발(`launch`)로 분리한다. 카운트다운 중 재클릭하면 즉시 출발(스킵). 물리에는 영향 없음 — 출발 전 지연일 뿐이며 `car.t`는 launch 후 0부터 흐른다.

**Files:**
- Modify: `components/PidGame.tsx` (`count` state, `launch`/`start`/`stop`, 오버레이 JSX, unmount)
- Modify: `app/globals.css` (`.count-overlay`)

- [ ] **Step 1: state·ref 추가**

state 선언부에 추가:

```tsx
  const [count, setCount] = useState<string | null>(null);
```

ref 선언부에 추가:

```tsx
  // 출발 카운트다운 타이머(스킵/정지 시 일괄 클리어)
  const countTimersRef = useRef<number[]>([]);
  const countingRef = useRef(false);
```

- [ ] **Step 2: start를 launch + 카운트다운으로 분리**

기존 `start` 콜백을 다음 두 개로 교체:

```tsx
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
```

- [ ] **Step 3: stop에서 카운트다운 정리**

`stop` 콜백을 교체:

```tsx
  const stop = useCallback(() => {
    for (const id of countTimersRef.current) clearTimeout(id);
    countTimersRef.current = [];
    countingRef.current = false;
    setCount(null);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    reset();
  }, [reset]);
```

unmount 클린업에도 추가:

```tsx
      for (const id of countTimersRef.current) clearTimeout(id);
```

- [ ] **Step 4: 카운트다운 오버레이 JSX**

`track-frame` 안(`{flash && ...}` 다음)에 추가 — `key={count}`로 숫자가 바뀔 때마다 등장 애니메이션이 다시 재생된다:

```tsx
            {count !== null && (
              <div className="count-overlay" key={count}>
                <span className={count === "GO" ? "cnum go" : "cnum"}>
                  {count}
                </span>
              </div>
            )}
```

- [ ] **Step 5: 카운트다운 CSS**

`app/globals.css`의 `.clock.pulse` 규칙 다음에 추가:

```css
/* ── 출발 카운트다운 ────────────────────────────────────────── */
.count-overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  pointer-events: none;
}
.cnum {
  font-family: var(--mono);
  font-size: 84px;
  font-weight: 600;
  color: var(--ink);
  text-shadow: 0 0 30px rgba(82, 214, 206, 0.5);
  animation: countpop 0.25s ease-out;
}
.cnum.go {
  color: var(--good);
  text-shadow: 0 0 30px rgba(91, 201, 138, 0.5);
}
@keyframes countpop {
  0% {
    transform: scale(1.45);
    opacity: 0;
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}
```

`prefers-reduced-motion` 블록에 `.cnum { animation: none; }` 추가.

- [ ] **Step 6: 검증**

공통 검증 절차 실행(`.shots\task07.png`). 수동 확인: 주행 시작 → 3·2·1·GO 후 출발, 시계는 GO 시점부터 0.00에서 시작 / 카운트다운 중 재클릭 → 즉시 출발 / 카운트다운 중 `정지 · 리셋` → 대기 상태로 복귀 / 프리셋 클릭도 카운트다운을 거치는지. **물리 체크 6줄 PASS 필수** (랩타임은 카운트다운과 무관해야 함).

- [ ] **Step 7: 커밋**

```powershell
git add components/PidGame.tsx app/globals.css
git commit -m "출발 카운트다운 추가: 3·2·1·GO 1초 압축, 재클릭 시 즉시 출발" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 8: 마이크로 인터랙션 (CSS만)

버튼 hover lift/glow, 슬라이더 thumb 호버 확대, 프리셋 카드 hover. 모두 CSS 전용.

**Files:**
- Modify: `app/globals.css` (`.btn*`, thumb, `.preset`, reduced-motion)

- [ ] **Step 1: 버튼 hover lift + glow**

`.btn`의 `transition`에 `box-shadow 0.15s`를 추가하고 `transform 0.05s` → `transform 0.12s`:

```css
.btn {
  font-family: var(--sans);
  font-size: 14px;
  font-weight: 600;
  border-radius: var(--radius-sm);
  padding: 11px 14px;
  cursor: pointer;
  border: 1px solid transparent;
  transition:
    filter 0.15s,
    transform 0.12s,
    border-color 0.15s,
    box-shadow 0.15s;
}
```

`.btn-go:hover`·`.btn-ghost:hover`를 교체:

```css
.btn-go:hover {
  filter: brightness(1.12);
  transform: translateY(-1.5px);
  box-shadow: 0 6px 18px rgba(25, 167, 180, 0.35);
}
.btn-ghost:hover {
  border-color: var(--muted-d);
  color: var(--ink);
  transform: translateY(-1.5px);
}
```

- [ ] **Step 2: 슬라이더 thumb 호버 확대**

`input[type="range"]::-webkit-slider-thumb` 규칙에 `transition: transform 0.12s, box-shadow 0.12s;`를 추가하고, 그 아래 새 규칙:

```css
input[type="range"]:hover::-webkit-slider-thumb {
  transform: scale(1.18);
}
```

- [ ] **Step 3: 프리셋 카드 hover**

`.preset`의 `transition`을 교체하고 `:hover`에 lift 추가:

```css
.preset {
  /* ...기존 속성 유지... */
  transition:
    border-color 0.15s,
    transform 0.12s,
    background 0.15s,
    box-shadow 0.15s;
}
.preset:hover {
  border-color: var(--teal-br);
  background: #13202a;
  transform: translateY(-1.5px);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.3);
}
```

- [ ] **Step 4: reduced-motion 가드**

`@media (prefers-reduced-motion: reduce)` 블록에 추가:

```css
  .btn,
  .preset,
  input[type="range"]::-webkit-slider-thumb {
    transition: none;
  }
  .btn-go:hover,
  .btn-ghost:hover,
  .preset:hover {
    transform: none;
  }
```

- [ ] **Step 5: 검증 + 커밋**

공통 검증 절차 실행(hover 는 수동 확인: 버튼·프리셋이 살짝 떠오르고 thumb 이 커지는지).

```powershell
git add app/globals.css
git commit -m "마이크로 인터랙션: 버튼·프리셋 hover lift, 슬라이더 thumb 확대" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 9: 리더보드 정보 디자인 (금/은/동 · 게인 칩 · 큰 시간)

1~3위에 금/은/동 색 + 좌측 보더 하이라이트, 게인을 P/I/D 색 칩으로, 시간을 더 크게.

**Files:**
- Modify: `components/PidGame.tsx` (리더보드 행 `.gn` 마크업)
- Modify: `app/globals.css` (`li.r1~r3`, `.gchip`, `.tm`, `li.fresh`)

- [ ] **Step 1: 게인 표기를 칩 마크업으로 교체**

`components/PidGame.tsx` 리더보드 JSX에서:

```tsx
                    <span className="gn">
                      Kp {fmtVal(e.kp)} · Ki {fmtVal(e.ki)} · Kd {fmtVal(e.kd)}{" "}
                      · v {e.v}
                    </span>
```

를 다음으로 교체:

```tsx
                    <span className="gn">
                      <span className="gchip p">Kp {fmtVal(e.kp)}</span>
                      <span className="gchip i">Ki {fmtVal(e.ki)}</span>
                      <span className="gchip d">Kd {fmtVal(e.kd)}</span>
                      <span className="gchip v">v {e.v}</span>
                    </span>
```

- [ ] **Step 2: 칩 CSS**

`app/globals.css`의 `.who .gn` 규칙을 교체:

```css
.who .gn {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}
.gchip {
  font-family: var(--mono);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--panel-2);
  color: var(--muted);
}
.gchip.p {
  color: var(--p-color);
  border-color: color-mix(in srgb, var(--p-color) 35%, transparent);
}
.gchip.i {
  color: var(--i-color);
  border-color: color-mix(in srgb, var(--i-color) 35%, transparent);
}
.gchip.d {
  color: var(--d-color);
  border-color: color-mix(in srgb, var(--d-color) 35%, transparent);
}
```

- [ ] **Step 3: 금/은/동 + 좌측 하이라이트**

기존 규칙:

```css
li.r1 .rk {
  color: var(--amber);
}
li.r2 .rk,
li.r3 .rk {
  color: var(--cyan);
}
```

를 다음으로 교체(`ul.board-list li`에는 `border-radius: 8px;`를 추가):

```css
li.r1 .rk {
  color: #e8c35a;
}
li.r2 .rk {
  color: #c6d2de;
}
li.r3 .rk {
  color: #cd9468;
}
li.r1 {
  box-shadow: inset 3px 0 0 #e8c35a;
  background: linear-gradient(90deg, rgba(232, 195, 90, 0.07), transparent 45%);
}
li.r2 {
  box-shadow: inset 3px 0 0 #c6d2de;
  background: linear-gradient(90deg, rgba(198, 210, 222, 0.05), transparent 45%);
}
li.r3 {
  box-shadow: inset 3px 0 0 #cd9468;
  background: linear-gradient(90deg, rgba(205, 148, 104, 0.06), transparent 45%);
}
```

- [ ] **Step 4: 시간 대형화 + 내 기록 하이라이트 강화**

`.tm`의 `font-size: 16px;` → `font-size: 18px;`.

`li.fresh` 규칙(r1~r3 규칙들보다 뒤에 있어야 우선된다 — 현재 위치 유지)에 좌측 시안 인셋 추가:

```css
li.fresh {
  background: rgba(82, 214, 206, 0.07);
  box-shadow: inset 3px 0 0 var(--cyan);
  border-radius: 8px;
  animation: pop 0.5s ease;
}
```

- [ ] **Step 5: 검증 + 커밋**

공통 검증 절차 실행(`.shots\task09.png`). 확인: 1위 금색 좌측 보더 + ① 금색, 2위 은색, 3위 동색, 게인이 P/I/D 색 칩으로 표시.

```powershell
git add components/PidGame.tsx app/globals.css
git commit -m "리더보드 정보 디자인: 금/은/동 하이라이트·게인 칩·시간 대형화" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 10: 프리셋 카드 거동 미니 SVG 아이콘

각 프리셋 카드에 거동 곡선(이탈 발산/진동/안정 수렴/질주) 인라인 SVG를 추가한다. `PRESETS` 배열 순서(약 P → 강 P → PD → PID)에 인덱스로 매핑한다.

**Files:**
- Modify: `components/PidGame.tsx` (`PRESET_CURVES`·`PresetIcon` 신설, 프리셋 버튼 JSX)
- Modify: `app/globals.css` (`.preset` grid, `.picon`)

- [ ] **Step 1: 곡선 데이터 + 아이콘 컴포넌트 추가**

`components/PidGame.tsx`의 `makeNoiseTile` 정의 아래(컴포넌트 밖)에 추가:

```tsx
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
```

- [ ] **Step 2: 프리셋 버튼 마크업에 아이콘 추가**

`{PRESETS.map((p) => (...))}` 블록을 교체:

```tsx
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
```

- [ ] **Step 3: 프리셋 카드 레이아웃 CSS**

`app/globals.css`의 `.preset` 규칙에 grid 속성 추가(기존 속성 유지, Task 8에서 바꾼 transition 도 유지):

```css
.preset {
  display: grid;
  grid-template-columns: 1fr 44px;
  align-items: center;
  gap: 8px;
  /* ...이하 기존 속성 그대로... */
}
```

`.preset .ph` 규칙 다음에 추가:

```css
.preset .picon {
  width: 44px;
  height: 20px;
  opacity: 0.9;
}
```

- [ ] **Step 4: 검증 + 커밋**

공통 검증 절차 실행(`.shots\task10.png`). 확인: 4개 카드 우측에 각각 빨강 발산/호박 진동/시안 수렴/초록 평탄 곡선.

```powershell
git add components/PidGame.tsx app/globals.css
git commit -m "프리셋 카드에 거동 미니 SVG 아이콘 추가" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 11: 스파크라인 P/I/D 항별 기여 오버레이 + 범례

e(t) 라인 위에 `termP/I/D` 텔레메트리(클램프 전 조향 기여, ±MAXTURN 정규화)를 반투명 오버레이로 그리고, 헤더 우측에 미니 범례를 단다.

**Files:**
- Modify: `components/PidGame.tsx` (`TERM_RGB` 상수, `termHistRef`, `loop` push, `drawSpark` 오버레이, `reset` 클리어, 범례 JSX)
- Modify: `app/globals.css` (`.spark-legend`)

- [ ] **Step 1: 색 상수 + 히스토리 ref 추가**

`SKID_E` 상수 근처에 추가:

```tsx
// P/I/D 항 색 — globals.css 의 --p-color/--i-color/--d-color 와 동일 값(캔버스용 rgb)
const TERM_RGB = { p: "82, 214, 206", i: "224, 152, 46", d: "167, 139, 250" } as const;
```

ref 선언부(`eHistRef` 다음)에 추가:

```tsx
  const termHistRef = useRef<{ p: number; i: number; d: number }[]>([]);
```

- [ ] **Step 2: 루프에서 항별 기여 기록**

`loop`의 while 문에서 `eHistRef.current.push(car.e);` 다음에 추가:

```tsx
        termHistRef.current.push({ p: car.termP, i: car.termI, d: car.termD });
        if (termHistRef.current.length > SPARK_CAP) termHistRef.current.shift();
```

`reset`의 `eHistRef.current = [];` 다음에 추가:

```tsx
    termHistRef.current = [];
```

- [ ] **Step 3: drawSpark에 항별 오버레이 추가**

`drawSpark`에서 `const hist = eHistRef.current;` 줄 **앞**에 `stepX` 정의를 이동·신설하고, 항별 라인을 e 라인보다 먼저(아래에 깔리도록) 그린다. `drawSpark`의 중심선 그리기(`ctx.strokeStyle = "#1e2a35"; ... ctx.stroke();`) 다음부터 끝까지를 다음으로 교체:

```tsx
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
```

- [ ] **Step 4: 헤더 범례 JSX**

`.spark-top` 블록을 교체:

```tsx
            <div className="spark-top">
              <span>오차 추이 e(t) + P/I/D 기여</span>
              <span className="spark-legend">
                <i className="lg" style={{ background: "var(--p-color)" }} />P
                <i className="lg" style={{ background: "var(--i-color)" }} />I
                <i className="lg" style={{ background: "var(--d-color)" }} />D
                <span className="lim">· 점선 = 이탈 한계 ±{OFFROAD_E}px</span>
              </span>
            </div>
```

- [ ] **Step 5: 범례 CSS**

`app/globals.css`의 `.spark-top` 규칙 다음에 추가:

```css
.spark-legend {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.spark-legend .lg {
  display: inline-block;
  width: 8px;
  height: 3px;
  border-radius: 2px;
}
.spark-legend .lim {
  color: var(--muted-d);
  margin-left: 4px;
}
```

- [ ] **Step 6: 검증 + 커밋**

공통 검증 절차 실행(`.shots\task11.png`). 수동 확인: 주행 중 스파크라인에 시안(P)·호박(I)·보라(D) 반투명 라인이 e(t) 본선과 함께 흐르는지, 우상단 범례 표시. **물리 체크 6줄 PASS 필수.**

```powershell
git add components/PidGame.tsx app/globals.css
git commit -m "스파크라인에 P/I/D 항별 조향 기여 오버레이·범례 추가" -m "Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>"
```

---

### Task 12: 최종 검증

- [ ] **Step 1: 전체 게이트 실행**

```powershell
npx tsc --noEmit
node scripts/check-physics.cjs
npm run build
```

기대: tsc 무출력, 물리 체크 6줄 PASS, 프로덕션 빌드 성공(next/font 다운로드 포함 — 네트워크 필요).

- [ ] **Step 2: 기준선 대비 최종 스크린샷 비교**

```powershell
curl.exe -s -o $null http://localhost:3000
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --disable-gpu --hide-scrollbars --window-size=1280,1700 --virtual-time-budget=10000 --screenshot=".shots\task12-final.png" http://localhost:3000
```

`.shots\task01-baseline.png`와 `.shots\task12-final.png`를 나란히 Read 툴로 열어 스펙의 모든 항목이 반영됐는지 대조:

- [ ] P=시안 / I=호박 / D=보라 / v=무채색이 슬라이더·미터·칩·스파크라인에서 일관
- [ ] 배경 비네트 + 그리드, 패널 보더 그라디언트
- [ ] 도로 글로우·노이즈·출발선 체커 강조, 시계 44px
- [ ] 리더보드 금/은/동·게인 칩, 프리셋 SVG 아이콘, 스파크라인 범례
- [ ] (수동) 트레일·스키드·DNF/완주 이펙트·카운트다운·hover 인터랙션

- [ ] **Step 3: 미커밋 변경이 없는지 확인**

```powershell
git status --short
```

기대: 출력 없음(전부 커밋됨). 남았다면 해당 태스크 커밋에 포함시킨다.
