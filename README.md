# 라인 트레이싱 · PID 제어 체험

🔗 **라이브 데모**: https://pid-line-tracer.vercel.app/

PID 제어 발표용 인터랙티브 데모입니다. 청중이 직접 **Kp · Ki · Kd** 와 속도를
조절해 가상 RC카로 코스를 가장 빠르게 완주하고, 랩타임을 리더보드에서 겨룹니다.

- 보정이 부족하면 코너에서 코스를 이탈합니다(DNF).
- P만으로는 좌우로 진동하며 속도를 높이기 어렵습니다.
- D를 더해 진동을 잡으면 더 높은 속도를 견뎌 랩타임이 빨라집니다 — 즉, **튜닝
  이해도가 곧 순위**가 되도록 물리 모델을 설계했습니다.

기술 스택: **Next.js (App Router) · TypeScript · HTML Canvas**, 리더보드 영속화는
**Turso(libSQL)** 선택사항.

---

## 1. 로컬 실행

```bash
npm install
npm run dev
# http://localhost:3000
```

Turso 설정이 없어도 동작합니다. 이때 리더보드는 **서버 메모리**에만 저장되어
프로세스를 재시작하면 초기화됩니다(기준 기록 2개는 항상 표시).

## 2. GitHub

```bash
git init
git add .
git commit -m "feat: PID line-tracing demo"
git branch -M main
git remote add origin <your-repo-url>
git push -u origin main
```

## 3. Vercel 배포

1. [vercel.com](https://vercel.com) → **Add New… → Project** → 위 GitHub 저장소 임포트.
2. 프레임워크는 **Next.js** 로 자동 인식됩니다. 별도 설정 없이 **Deploy**.
3. (선택) 리더보드를 여러 기기가 공유하게 하려면 아래 Turso 단계를 마친 뒤
   환경변수를 등록하고 재배포하세요.

> Turso 없이 배포하면 리더보드는 서버 인스턴스 메모리 기준이라 기기·요청 간
> 공유·지속이 보장되지 않습니다. **발표장에서 실시간 순위 경쟁**을 하려면
> Turso 연결을 권장합니다.

## 4. (선택) Turso 연결 — 공유 리더보드

[Turso CLI](https://docs.turso.tech) 설치 후:

```bash
turso db create pid-line-tracer
turso db show pid-line-tracer --url        # → TURSO_DATABASE_URL
turso db tokens create pid-line-tracer     # → TURSO_AUTH_TOKEN
```

얻은 두 값을 두 곳에 등록합니다.

- 로컬: 프로젝트 루트에 `.env.local` 생성(아래)
- Vercel: 프로젝트 **Settings → Environment Variables**

```bash
# .env.local
TURSO_DATABASE_URL="libsql://...turso.io"
TURSO_AUTH_TOKEN="..."
```

테이블은 첫 요청 시 자동 생성되며, 기준 기록(시드)도 자동 삽입됩니다.
환경변수가 설정되면 리더보드 상단 태그가 **"공유 DB 연결됨"** 으로 바뀝니다.

---

## 발표(컨플루언스)에서 함께 쓰기

발표 본문은 컨플루언스에 그대로 작성/붙여넣고, 이 데모는 다음 중 한 방법으로
연결하는 것을 권장합니다.

- **iframe / 링크 매크로**: 배포된 Vercel URL 을 임베드하거나 링크합니다(가장 안정적).
- HTML 매크로가 허용된 환경이라면 직접 임베드도 가능하지만, 외부 호스팅 후
  iframe 으로 부르는 방식이 유지보수가 쉽습니다.

데모를 띄운 화면에서 슬라이더·프리셋으로 P / PD / PID 거동 차이를 즉석 시연한 뒤,
청중에게 직접 튜닝해 리더보드 순위를 다투게 하면 됩니다.

---

## 구조

```
app/
  layout.tsx          폰트·메타데이터
  page.tsx            머리말 + 데모 + 각주
  globals.css         디자인 토큰(관제실 텔레메트리 테마)
  api/scores/route.ts 리더보드 GET / POST / DELETE
components/
  PidGame.tsx         캔버스 트랙 + 슬라이더/프리셋 + 리더보드(클라이언트)
lib/
  track.ts            centripetal Catmull-Rom 트랙 중심선(시케인·헤어핀 포함, ≈2491px)
  sim.ts              PID 물리 모델(검증된 상수)
  scores.ts           기록 타입·슬라이더 범위·프리셋·검증
  db.ts               Turso(있으면) / 메모리(폴백) 저장소
```

## 물리 모델 메모

전방 주시점에서의 부호 있는 횡방향 오차 `e` 를 입력으로
`u = -(Kp·e + Ki·∫e + Kd·de/dt)` 를 계산해 조향 각속도 명령을 만들고, 조향
서보의 1차 지연(`TAU`)을 거쳐 실제 heading 에 반영합니다. 이 지연 때문에 P
게인이 과하면 현실처럼 진동·오버슈트가 발생합니다. 적분항에는 와인드업 방지
클램프를 둡니다. 코스 이탈(DNF)은 차체(라운드 사각형, `CAR`)가 아스팔트
(중심선 ±`ROAD_WIDTH`/2)와 접촉하지 않게 되는 순간 판정합니다. 상수는
`lib/sim.ts` 의 `SIM`·`CAR` 에 모여 있습니다.
