type Action = 'flow' | 'comparison' | 'evaluation';

const icons = {
  flow: <>
    <path d="M3 9 C 10 9, 10 4, 17 4" strokeWidth="2" opacity="0.55" />
    <path d="M3 10.5 C 10 10.5, 10 10.5, 17 10.5" strokeWidth="3" />
    <path d="M3 12 C 10 12, 10 16, 17 16" strokeWidth="2" opacity="0.55" />
  </>,
  comparison: <>
    <path d="M3 5h7M3 9h11M3 13h5" strokeWidth="2" />
    <path d="M17 5h-4M17 9h-1M17 13h-6" strokeWidth="2" opacity="0.55" />
  </>,
  evaluation: <>
    <rect x="3.5" y="2.5" width="13" height="15" rx="2" strokeWidth="1.6" />
    <path d="M7 6.5h6M7 10h6M7 13.5h3" strokeWidth="1.6" />
  </>,
};

/** 全地図で自治体名のすぐ下に置く詳細モーダルの入口。 */
export function RegionAction({ action, subtitle, onClick }: {
  action: Action;
  subtitle?: string;
  onClick: () => void;
}) {
  const [title, description] = {
    flow: ['収支図', '年度推移・評価'],
    comparison: ['決算比較', '自治体どうし'],
    evaluation: ['事業評価', '資料・本文'],
  }[action];
  return <button type="button" className={action === 'flow' ? 'flow-cta' : 'flow-cta budget-compare-cta'}
    aria-haspopup="dialog" onClick={onClick}>
    <svg className="flow-cta-icon" width="22" height="22" viewBox="0 0 20 20"
      fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
      {icons[action]}
    </svg>
    <span className="flow-cta-text">
      <span className="flow-cta-title">{title}</span>
      <span className="flow-cta-sub">{subtitle ?? description}</span>
    </span>
    <span className="flow-cta-chevron" aria-hidden="true">›</span>
  </button>;
}
