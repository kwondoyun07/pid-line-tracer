// 코스 기하 정보. 닫힌 Catmull-Rom 스플라인으로 부드러운 트랙 중심선을 만든다.
// 좌표계는 880 x 520 의 고정 필드를 기준으로 한다(캔버스 내부 좌표).

export type Pt = [number, number];

// 트랙을 정의하는 제어점(검증된 값). 시계 방향으로 한 바퀴를 이룬다.
export const CTRL: ReadonlyArray<Pt> = [
  [150, 360],
  [130, 200],
  [260, 110],
  [450, 130],
  [600, 90],
  [740, 190],
  [760, 330],
  [620, 420],
  [430, 400],
  [270, 440],
];

function catmullRom(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 *
      (2 * p1[0] +
        (-p0[0] + p2[0]) * t +
        (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
        (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 *
      (2 * p1[1] +
        (-p0[1] + p2[1]) * t +
        (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
        (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

// 세그먼트당 40개 샘플 → 촘촘한 중심선 점 배열.
export const CENTER: Pt[] = (() => {
  const pts: Pt[] = [];
  const n = CTRL.length;
  for (let i = 0; i < n; i++) {
    const p0 = CTRL[(i - 1 + n) % n];
    const p1 = CTRL[i];
    const p2 = CTRL[(i + 1) % n];
    const p3 = CTRL[(i + 2) % n];
    for (let s = 0; s < 40; s++) pts.push(catmullRom(p0, p1, p2, p3, s / 40));
  }
  return pts;
})();

export const N = CENTER.length;

// 렌더링/물리에 공유되는 트랙 상수.
export const ROAD_WIDTH = 50;
export const FIELD = { w: 880, h: 520 } as const;
