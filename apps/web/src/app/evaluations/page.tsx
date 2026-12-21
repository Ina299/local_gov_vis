import type { Metadata } from 'next';
import Home from '@/components/Home';

const title = '事務事業評価 | 地方自治体予算マップ';
const description = '全国の事業名や自治体を地図から探し、事業ごとの金額、評価票、原資料や事業別決算額の収録率を確認できます。';
const image = 'og/evaluationTransparency.png';

export const metadata: Metadata = {
  title,
  description,
  openGraph: {
    title, description, url: 'evaluations/', siteName: '地方自治体予算マップ', locale: 'ja_JP', type: 'website',
    images: [{ url: image, width: 1200, height: 630 }],
  },
  twitter: { card: 'summary_large_image', title, description, images: [image] },
};

export default function Page() {
  return <Home initialMetric="evaluationTransparency" />;
}
