import PidGame from "@/components/PidGame";

export default function Page() {
  return (
    <main className="wrap">
      <header className="masthead">
        <p className="eyebrow">라인 트레이싱 · PID 제어 체험</p>
        <h1 className="title">
          가장 빠르게 <span className="accent">선</span>을 따라가세요
        </h1>
        <p className="lede">
          <strong>Kp · Ki · Kd</strong> 와 속도를 바꿔가며 RC카로 코스를
          완주하세요. 보정이 부족하면 코너에서 이탈(DNF), 잘 다듬을수록 더
          빠르게 달립니다.
        </p>
      </header>

      <PidGame />

      <p className="foot">
        이 페이지는 발표용 인터랙티브 데모입니다. 본문 발표 자료(컨플루언스)와
        같은 시각 언어를 공유하며, 리더보드 공유 DB(<code>Turso</code>)는
        선택사항입니다 — 설정 방법은 저장소의 <code>README</code> 를
        참고하세요.
      </p>
    </main>
  );
}
