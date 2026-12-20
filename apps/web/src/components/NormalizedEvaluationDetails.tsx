'use client';

import { projectDepartment } from '@/lib/projectAmountIndex';
import { projectAccountLabel } from '@/lib/projectAccounts';
import { needsAmountReview } from '@/lib/projectReview';
import React, { memo, useState } from 'react';
import {
  EVALUATION_STATUS_LABELS,
  evaluationDocumentUrl,
  formatEvaluationAmount,
  formatEvaluationTimestamp,
  formatEvaluationYear,
  safeEvaluationUrl,
} from '@/lib/evaluations';
import type {
  AcquisitionStatus,
  EvaluationAmount,
  EvaluationEvidence,
  EvaluationSourceStatus,
  ProjectEvaluation,
} from '@/types/evaluation';

const PAGE_SIZE = 12;
const COST_LABELS: Record<EvaluationAmount['kind'], string> = {
  budget: '予算額', actual: '決算額', personnel: '人件費', fullCost: 'フルコスト',
};
const COST_KINDS = ['budget', 'actual', 'personnel', 'fullCost'] as const;

function SourceLink({ url, children }: { url: string; children: React.ReactNode }) {
  const href = safeEvaluationUrl(url);
  return href
    ? <a href={href} target="_blank" rel="noopener noreferrer">{children}<span aria-label="新しいタブで開く"> ↗</span></a>
    : <span>{children}（リンクなし）</span>;
}

function StatusBadge({ status }: { status: AcquisitionStatus }) {
  return <span className={`evaluation-badge evaluation-badge-${status}`}>{EVALUATION_STATUS_LABELS[status]}</span>;
}

function Evidence({ evidence, label = '抽出箇所・原文を確認' }: { evidence: EvaluationEvidence; label?: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="evaluation-evidence" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>{label}</summary>
      {expanded && <div className="evaluation-evidence-body">
        <div className="evaluation-inline-links">
          <SourceLink url={evaluationDocumentUrl(evidence)}>原資料（{evidence.format.toUpperCase()}）</SourceLink>
          <SourceLink url={evidence.sourcePageUrl}>自治体の公開ページ</SourceLink>
        </div>
        <dl className="evaluation-provenance">
          <div><dt>ページ</dt><dd>{evidence.page === null ? '該当なし・未記録' : `${evidence.page}ページ`}</dd></div>
          <div><dt>シート</dt><dd>{evidence.sheet || '該当なし・未記録'}</dd></div>
          <div><dt>セル</dt><dd>{evidence.cell || '該当なし・未記録'}</dd></div>
          <div><dt>取得日時</dt><dd>{formatEvaluationTimestamp(evidence.fetchedAt)}</dd></div>
          <div className="evaluation-wide"><dt>{evidence.hashBasis === 'document-text' ? '確認した本文のSHA-256' : 'SHA-256'}</dt><dd className="evaluation-hash">{evidence.sha256 || '未記録'}</dd></div>
        </dl>
        <p className="evaluation-label">抽出原文</p>
        <pre className="evaluation-raw-text">{evidence.rawText || '原文の記録なし'}</pre>
      </div>}
    </details>
  );
}

const CoverageCard = memo(function CoverageCard({ source }: { source: EvaluationSourceStatus }) {
  const [open, setOpen] = useState(false);
  return (
    <article className="evaluation-source-card">
      <div className="evaluation-card-title">
        <h3>{source.municipalityName} {source.evaluationYear != null &&
          <span className="evaluation-muted">取得対象の評価年度　{formatEvaluationYear(source.evaluationYear)}</span>}</h3>
        <StatusBadge status={source.status} />
      </div>
      <p>{source.scope}</p>
      <p className={source.status === 'failed' || source.status === 'partial' ? 'evaluation-warning-text' : 'evaluation-muted'}>{source.message}</p>
      <p className="evaluation-source-counts">
        発見資料 {source.discoveredDocuments}件 ／ 取得資料 {source.fetchedDocuments}件 ／ 抽出レコード {source.extractedProjects}件
      </p>
      <SourceLink url={source.sourcePageUrl}>自治体の公開ページ</SourceLink>
      <details className="evaluation-evidence" onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>取得履歴・資料別の状況（{source.documents.length}件）</summary>
        {open && <div className="evaluation-evidence-body">
          <p>最終取得試行：{formatEvaluationTimestamp(source.lastAttemptAt)}</p>
          <p>最終成功：{formatEvaluationTimestamp(source.lastSuccessAt)}</p>
          {source.documents.length === 0 && <p className="evaluation-muted">資料別の記録はありません。</p>}
          <ul className="evaluation-document-list">
            {source.documents.map((document, index) => (
              <li key={`${document.url}-${index}`}>
                <div className="evaluation-inline-links">
                  <SourceLink url={document.url}>資料 {index + 1}（{document.format.toUpperCase()}）</SourceLink>
                  <StatusBadge status={document.status} />
                  <span>抽出レコード {document.projectCount}件</span>
                </div>
                <p>{document.message}</p>
                <p className="evaluation-muted">取得：{formatEvaluationTimestamp(document.fetchedAt)}</p>
                <p className="evaluation-hash">{document.hashBasis === 'document-text' ? '確認した本文のSHA-256' : 'SHA-256'}：{document.sha256 || '未記録'}</p>
              </li>
            ))}
          </ul>
        </div>}
      </details>
    </article>
  );
});

export const CoverageSummary = memo(function CoverageSummary({ sources }: { sources: EvaluationSourceStatus[] }) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const warnings = (Object.keys(EVALUATION_STATUS_LABELS) as AcquisitionStatus[])
    .filter((status) => status !== 'ok')
    .map((status) => ({ status, count: sources.filter((source) => source.status === status).length }))
    .filter(({ count }) => count > 0);
  return <details className="evaluation-disclosure evaluation-coverage" onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary>取得元の確認状況（{sources.length.toLocaleString()}件）
      {warnings.map(({ status, count }) => <span key={status} className="evaluation-warning-text"> {EVALUATION_STATUS_LABELS[status]} {count.toLocaleString()}件</span>)}
    </summary>
    <p className="evaluation-muted">検索条件にかかわらず全取得元を対象にしています。更新できなかった場合は以前に取得した事業票を表示します。</p>
    {open && <div className="evaluation-source-list">
      {sources.slice(0, limit).map((source) => <CoverageCard key={source.id} source={source} />)}
      {sources.length > limit && <button type="button" className="evaluation-button evaluation-more"
        onClick={() => setLimit(limit + PAGE_SIZE)}>次の{Math.min(PAGE_SIZE, sources.length - limit)}件の取得元を表示</button>}
    </div>}
  </details>;
});

/** 図から開いた票では、選んだ年度・区分・金額を優先し、対応する原文を明示する。 */
export const ProjectCard = memo(function ProjectCard({ project, defaultOpen = false, selectedCost, children }: {
  project: ProjectEvaluation;
  defaultOpen?: boolean;
  children?: React.ReactNode;
  selectedCost?: Pick<EvaluationAmount, 'kind' | 'fiscalYear' | 'amountYen'>;
}) {
  const selected = (a: EvaluationAmount) => a.kind === selectedCost?.kind
    && a.fiscalYear === selectedCost.fiscalYear && a.amountYen === selectedCost.amountYen;
  const [expanded, setExpanded] = useState(defaultOpen);
  // 同じ資料で施策別の評価や再掲のページが異なる場合も、各ページに直接移動できるようにする。
  const sources = Array.from(new Map(project.evidence.map((evidence) => [evaluationDocumentUrl(evidence), evidence])));
  // 要点（タイトル直下）: 金額は区分ごとに最新年度、評価は原表記のまま
  const latest = (kind: EvaluationAmount['kind']) => project.amounts.filter((a) => a.kind === kind && a.amountYen !== null)
    .sort((a, b) => (b.fiscalYear ?? 0) - (a.fiscalYear ?? 0))[0];
  const review = (a: EvaluationAmount) => needsAmountReview(project.municipalityCode, a.kind, a.fiscalYear, a.amountYen);
  const keyFacts = [
    ...(selectedCost ? project.amounts.filter(selected).slice(0, 1)
      : (['actual', 'budget'] as const).map((kind) => latest(kind)).filter((a): a is EvaluationAmount => Boolean(a)))
      .map((a) => ({ label: `${COST_LABELS[a.kind]}（${formatEvaluationYear(a.fiscalYear)}）`, value: formatEvaluationAmount(a.amountYen) + (review(a) ? '（集計外）' : '') })),
    // 評価は短い区分（A〜D・継続など）だけを要点に出す。文章の評価（改善ポイント等）は下の「自治体の評価」で読む
    ...project.ratings.filter((r) => Array.from(r.value.trim()).length <= 24).slice(0, 3).map((r) => ({ label: r.label, value: r.value })),
  ];
  const relief = project.sourceScope === 'price-relief';
  const department = projectDepartment(project);
  const costKinds = relief ? COST_KINDS.filter(kind => project.amounts.some(a => a.kind === kind)) : COST_KINDS;
  const hasNarrative = Boolean(project.activities || project.outcomes);
  const missing = [!hasNarrative && '活動・成果', project.indicators.length === 0 && '指標', project.ratings.length === 0 && '評価'].filter(Boolean);
  return (
    <article className="evaluation-project-card">
      <div className="evaluation-card-title">
        <p className="evaluation-eyebrow">{project.municipalityName} <span>自治体コード {project.municipalityCode}</span></p>
        {project.extractionStatus === 'partial' && <span className="evaluation-badge evaluation-badge-partial">一部抽出</span>}
      </div>
      <h3>{project.projectName}{project.amountDetail && `（${project.amountDetail}）`}</h3>
      {project.amounts.some(a => a.includedInProjectId) && <p className="cost-brief">別の事業に含まれる内訳です。両方が該当するときは全体の額だけを合計します。</p>}
      {project.accountSummary && <p className="cost-brief">会計全体をまとめた総括票です。個別事業との重複を避けるため、事業費の合計には含めていません。</p>}
      {project.amounts.filter(review).map((a, i) => <p key={i} className="cost-review">
        {a.fiscalYear}年度決算は要確認です。原資料の「{a.rawValue} {a.rawUnit}」を円換算すると歳出総額を超えるため、集計に含めていません。
      </p>)}
      <div className="evaluation-project-meta">
        {project.initialBudget ? <>
          <span><strong>当初予算</strong> {project.initialBudget.fiscalYear}年度 {project.initialBudget.account}</span>
          <span><strong>款・項</strong> {project.initialBudget.category}・{project.initialBudget.item}</span>
        </> : relief ?
          <span><strong>対象年度</strong> {formatEvaluationYear(project.evaluatedFiscalYear)}</span>
        : <>
          <span><strong>評価年度（資料表記）</strong> {formatEvaluationYear(project.evaluationYear)}</span>
          <span><strong>評価対象年度</strong> {formatEvaluationYear(project.evaluatedFiscalYear)}</span>
        </>}
        {!project.initialBudget && (!relief || project.account || costKinds.length > 0) && <span>
          <strong>会計</strong> {projectAccountLabel(project) ?? '未確認'}
          {project.account && <> <span style={{ whiteSpace: 'nowrap' }}>
            <SourceLink url={evaluationDocumentUrl({ ...project.account, format: 'pdf' })}>根拠 {project.account.page}ページ</SourceLink>
          </span></>}
        </span>}
        {(!relief || department) &&
          <span><strong>担当</strong> {department || '記載なし・未取得'}</span>}
        {project.projectCode !== null && <span><strong>事業番号</strong> {project.projectCode}</span>}
      </div>
      {keyFacts.length > 0 && (
        <dl className="evaluation-key-facts">
          {keyFacts.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
        </dl>
      )}
      {children}
      {relief ? (
        project.outcomes && <p className="evaluation-purpose evaluation-relief-result"><strong>実績・効果</strong> {project.outcomes.replace(/([ぁ-んァ-ヺ一-龠])\n(?=[ぁ-んァ-ヺ一-龠])/g, '$1')}</p>
      ) : <p className="evaluation-purpose">{project.purpose ? <><strong>目的</strong> {project.purpose}</> : '事業目的は未取得です。原資料を確認してください。'}</p>}
      <div className="evaluation-inline-links">
        {sources.map(([url, evidence], index) => (
          <SourceLink key={url} url={url}>
            原資料{sources.length > 1 ? ` ${index + 1}` : ''}（{evidence.format.toUpperCase()}{evidence.format === 'pdf' && evidence.page ? ` ${evidence.page}ページ` : ''}）
          </SourceLink>
        ))}
        {sources.length === 0 && <span className="evaluation-muted">原資料のリンクは未記録です。</span>}
      </div>
      {project.warnings.length > 0 && (
        <details className="evaluation-warning-details">
          <summary>{relief && !costKinds.length ? '金額を集計しない理由・注記' : '抽出の注記'}（{project.warnings.length}件）</summary>
          <ul className="evaluation-warning-list">{project.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
        </details>
      )}
      <details className="evaluation-project-details" open={defaultOpen || undefined} onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary>{relief ? '事業の詳細と出典を読む' : '活動・成果・コストと評価を読む'}</summary>
        {expanded && <div className="evaluation-detail-body">
          {!relief && missing.length > 0 && <p className="evaluation-missing">この資料からは未取得: {missing.join('・')}</p>}
          {hasNarrative && <section>
            <h4>活動と成果</h4>
            <dl className="evaluation-narratives">
              {(!relief || project.activities) && <div><dt>事業内容・活動</dt><dd>{project.activities || '記載なし・未取得'}</dd></div>}
              <div><dt>成果</dt><dd>{project.outcomes || '記載なし・未取得'}</dd></div>
            </dl>
          </section>}
          {costKinds.length > 0 && <section>
            <h4>コスト</h4>
            {!relief && <p className="evaluation-muted">原資料の金額を円で表示します。費用区分は原資料に従い、欠損を0円に置き換えたり、フルコストを推計したりしません。各行の年度も確認してください。</p>}
            <div className="evaluation-cost-grid">
              {costKinds.map((kind) => {
                const amounts = project.amounts.filter((amount) => amount.kind === kind);
                if (selectedCost?.kind === kind) amounts.sort((a, b) => Number(selected(b)) - Number(selected(a)));
                return (
                  <div className="evaluation-cost-item" key={kind}>
                    <h5>{COST_LABELS[kind]}</h5>
                    {amounts.length === 0 && <p className="evaluation-missing">記載なし・未取得</p>}
                    {amounts.map((amount, index) => (
                      <div className={selected(amount) ? 'evaluation-cost-value selected' : 'evaluation-cost-value'} key={index}>
                        <p className="evaluation-muted">{formatEvaluationYear(amount.fiscalYear)}</p>
                        <p className="evaluation-amount">{formatEvaluationAmount(amount.amountYen)}{review(amount) && '（要確認・集計外）'}</p>
                        <p className="evaluation-muted">原表記：{amount.rawValue || '記録なし'}{amount.rawUnit && `（${amount.rawUnit}）`}</p>
                        <Evidence evidence={amount.evidence} />
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </section>}
          {project.indicators.length > 0 && <section>
            <h4>指標・目標・実績</h4>
            {(
              <div className="evaluation-table-scroll" tabIndex={0} role="region" aria-label={`${project.projectName}の指標表`}>
                <table className="evaluation-table">
                  <thead><tr><th scope="col">指標</th><th scope="col">対象年度</th><th scope="col">目標</th><th scope="col">実績</th><th scope="col">単位</th><th scope="col">根拠</th></tr></thead>
                  <tbody>{project.indicators.map((indicator, index) => (
                    <tr key={index}>
                      <th scope="row">{indicator.name}</th>
                      <td>{formatEvaluationYear(indicator.fiscalYear)}</td>
                      <td>{indicator.target ?? '記載なし・未取得'}{indicator.targetYear && <small>（{indicator.targetYear}）</small>}</td>
                      <td>{indicator.actual ?? '記載なし・未取得'}</td>
                      <td>{indicator.unit ?? '記載なし・未取得'}</td>
                      <td><Evidence evidence={indicator.evidence} label="原文を確認" /></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>}
          {project.ratings.length > 0 && <section>
            <h4>自治体の評価</h4>
            <p className="evaluation-muted">自治体ごとの原表記と尺度をそのまま示します。自己評価と外部評価は別に表示し、共通順位や他自治体との優劣には換算しません。</p>
            {(
              <div className="evaluation-rating-list">{project.ratings.map((rating, index) => (
                <div className="evaluation-rating" key={index}>
                  <p className="evaluation-label">{rating.kind === 'self' ? '自己評価' : '外部評価'} · {rating.label}</p>
                  <p className="evaluation-rating-value">{rating.value}</p>
                  <p className="evaluation-preserve-text">尺度・定義：{rating.scale || '未取得。原資料で確認してください。'}</p>
                  <Evidence evidence={rating.evidence} />
                </div>
              ))}</div>
            )}
          </section>}
          <section>
            <h4>事業全体の出典・抽出原文</h4>
            {project.evidence.map((evidence, index) => {
              const label = relief && evidence.cell ? evidence.cell : `出典 ${index + 1}`;
              const location = evidence.page === null ? evidence.sheet || '原文' : `${evidence.page}ページ`;
              return <Evidence key={index} evidence={evidence} label={`${label} · ${evidence.format.toUpperCase()} · ${location}`} />;
            })}
            {project.evidence.length === 0 && <p className="evaluation-missing">出典の記録はありません。</p>}
          </section>
        </div>}
      </details>
    </article>
  );
});
