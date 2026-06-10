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
          가상 RC카가 점선을 따라 한 바퀴를 돕니다. 조향은 전방 센서의 횡방향
          오차를 <strong>P · I · D</strong> 로 보정해 결정됩니다. 코스에는
          고속 구간과 시케인·헤어핀(연석 표시 구간)이 섞여 있어, 속도를
          올릴수록 더 정교한 튜닝이 필요합니다 — 보정이 부족하면 코스를
          벗어나고(DNF), 잘 다듬을수록 더 높은 속도를 견딥니다.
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
