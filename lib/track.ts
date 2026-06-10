// 코스 기하 정보. 닫힌 centripetal Catmull-Rom 스플라인으로 부드러운 트랙 중심선을 만든다.
// (uniform 매개변수는 제어점 간격이 불균등하면 첨점/오버슈트가 생겨 centripetal 을 쓴다.)
// 좌표계는 880 x 520 의 고정 필드를 기준으로 한다(캔버스 내부 좌표).

export type Pt = [number, number];

// 트랙을 정의하는 제어점(검증된 값). 시계 방향으로 한 바퀴를 이룬다.
// 구성: 좌측 고속 구간 → 상단 시케인 → 우측 페이퍼클립(180°) →
//       내부 피시훅(역방향 180°) → 우하단 페이퍼클립 → 바닥 슬라럼.
// 원호 구간은 실제 원 위의 점을 45° 간격으로 배치해 반경을 보장한다.
export const CTRL: ReadonlyArray<Pt> = [
  [150, 400], // 출발(좌하)
  [120, 250], // 좌측 직선
  [155, 115], // 좌상 코너
  [310, 75], // 상단 진입
  [410, 140], // 시케인 1(아래로)
  [510, 80], // 시케인 2(위로)
  [645, 95], // 상단 우측
  [785, 118], // 우측 페이퍼클립: 진입(원 중심 785,180 · R62)
  [829, 136],
  [847, 180], // 정점
  [829, 224],
  [785, 242], // 탈출(왼쪽 방향)
  [700, 250],
  [610, 255], // 피시훅: 진입(원 중심 610,315 · R60)
  [568, 273],
  [550, 315], // 정점
  [568, 357],
  [610, 375], // 탈출(오른쪽 방향)
  [690, 388],
  [755, 378], // 우하단 페이퍼클립: 진입(원 중심 755,430 · R52)
  [792, 393],
  [807, 430], // 정점
  [792, 467],
  [755, 482], // 탈출(왼쪽 방향)
  [610, 470],
  [480, 418], // 바닥 슬라럼(위로 들림)
  [330, 468],
];

// centripetal Catmull-Rom (Barry-Goldman 공식).
function catmullRom(p0: Pt, p1: Pt, p2: Pt, p3: Pt, s: number): Pt {
  const knot = (a: Pt, b: Pt, prev: number) =>
    prev + Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1]));
  const t0 = 0;
  const t1 = knot(p0, p1, t0);
  const t2 = knot(p1, p2, t1);
  const t3 = knot(p2, p3, t2);
  const t = t1 + (t2 - t1) * s;
  const lerp = (pa: Pt, pb: Pt, ta: number, tb: number): Pt => {
    const w = tb - ta < 1e-9 ? 0 : (t - ta) / (tb - ta);
    return [pa[0] + (pb[0] - pa[0]) * w, pa[1] + (pb[1] - pa[1]) * w];
  };
  const A1 = lerp(p0, p1, t0, t1);
  const A2 = lerp(p1, p2, t1, t2);
  const A3 = lerp(p2, p3, t2, t3);
  const B1 = lerp(A1, A2, t0, t2);
  const B2 = lerp(A2, A3, t1, t3);
  return lerp(B1, B2, t1, t2);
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

// 각 중심선 점의 회전 반경(3점 외접원, ±4 인덱스 창). 연석 렌더링 등에 사용.
export const RADII: number[] = (() => {
  const r: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = CENTER[(i - 4 + N) % N];
    const b = CENTER[i];
    const c = CENTER[(i + 4) % N];
    const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
    const area2 = Math.abs(
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    );
    r.push(area2 < 1e-9 ? Infinity : (ab * bc * ca) / (2 * area2));
  }
  return r;
})();

// 렌더링/물리에 공유되는 트랙 상수.
export const ROAD_WIDTH = 50;
export const FIELD = { w: 880, h: 520 } as const;
