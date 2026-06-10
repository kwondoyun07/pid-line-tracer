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
if (expected.length !== results.length) {
  console.log(
    `FAIL 케이스 수 불일치: 기준 ${expected.length} vs 실행 ${results.length}`,
  );
  fail = true;
}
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
