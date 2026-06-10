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
