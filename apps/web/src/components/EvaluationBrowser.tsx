'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createEvaluationRequest, type EvaluationLoadState } from '@/lib/evaluationLoader';
import { dataUrl } from '@/lib/paths';
import type { CoverageEntry } from '@/lib/evaluationCoverage';
import type { EvaluationPanel } from '@/lib/mapPanel';
import { createEvidenceLoader, isPrefectureEvaluationCode, type LoadedEvidence } from '@/lib/evaluationEvidenceLoader';
import { sourceAcquisitionLabel, DISCOVERY_LABELS, EVALUATION_TYPE_LABELS, ROLE_LABELS, TEXT_LABELS, YEAR_LABELS, evidenceHref, findTextMatches, safeEvidenceUrl } from '@/lib/evaluationEvidence';
import { formatEvaluationTimestamp } from '@/lib/evaluations';
import type { DocumentText, DocumentTextContinuation, EvidenceIndex, EvidenceSource, IndexEntry, MunicipalityEvidence, OfficialLink } from '@/types/evaluationEvidence';
import type { LoadedProjects } from '@/lib/loadProjectSheets';
import { readSelectedIndex, readSelectedProjects, readSelectedSources } from '@/lib/evaluationSelection';
import { MunicipalityEvaluations } from './EvaluationProjects';

export { preloadEvaluation } from '@/lib/evaluationSelection';

type Loader = ReturnType<typeof createEvidenceLoader>;
const PAGE_SIZE = 24;
const sourceLinkLabel = (source: EvidenceSource) => source.acquisition.method === 'archive_member' && source.verification.status === 'verified' ? '公式のZIPファイル（格納元）' : source.verification.status === 'verified' ? '公式の原資料' : '候補URL（未検証）';

function SourceLink({ url, children }: { url: string; children: React.ReactNode }) {
  const href = safeEvidenceUrl(url);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}<span aria-label="新しいタブで開く"> ↗</span></a> : <span>{children}（リンクを確認できません）</span>;
}
function IntegrityNote({ integrity }: { integrity: LoadedEvidence<unknown>['integrity'] }) {
  return integrity === 'sha256_unavailable' ? <p className="evaluation-warning-list" role="status">このブラウザではSHA-256を検証できません。バイト数・自治体・資料ID・形式の一致は確認しています。</p> : null;
}
function Failure({ message, retry, label = '再読み込み' }: { message: string; retry: () => void; label?: string }) {
  return <div className="evaluation-state evaluation-state-error" role="alert"><h3>読み込めませんでした</h3><p>{message}</p><p>読み込みの失敗は、資料の未公開を意味しません。原資料のリンクはそのまま確認できます。</p><button className="evaluation-button" onClick={retry}>{label}</button></div>;
}
function OfficialLinks({ homepage, fallback }: { homepage: OfficialLink | null; fallback: OfficialLink | null }) {
  const links = [homepage, fallback].filter((link, i, all): link is OfficialLink => Boolean(link) && all.findIndex((other) => other?.url === link?.url) === i);
  return links.length ? <div className="evaluation-official-links"><p className="evaluation-label">公式サイトから探す</p><div className="evaluation-inline-links">{links.map((link) => <SourceLink key={link.url} url={link.url}>{link.title}（{link.kind === 'official_homepage' ? '公式ホームページ' : '公式の自治体案内'}）</SourceLink>)}</div><p className="evaluation-muted">これは公式サイトへの案内です。評価資料の発見・公開を確認したリンクとは区別しています。</p></div> : <p className="evaluation-muted">確認済みの公式ホームページ・自治体案内リンクは、この記録にはありません。</p>;
}
function YearLabels({ source, detailed = false }: { source: EvidenceSource; detailed?: boolean }) {
  if (!source.years.length && source.navigationReview?.yearNotes) return <p className="evaluation-muted">出典確認時の年度メモ：{source.navigationReview.yearNotes}{source.navigationReview.rawArchiveState === 'collected' ? '（確認時のメモ。本文の該当箇所とは照合していません）' : '（原本の該当箇所は未保存）'}</p>;
  return source.years.length ? <ul className="evaluation-year-list">{source.years.map((year, i) => <li key={i}><strong>{year.label}</strong> · {YEAR_LABELS[year.meaning]}{detailed && <p className="evaluation-muted">根拠（{year.basis === 'printed_text' ? '本文' : year.basis === 'official_link_label' ? '公式リンク表記' : '資料タイトル'}）：{year.quote}</p>}</li>)}</ul> : <p className="evaluation-muted">年度不明（根拠となる年度表記を未確認）</p>;
}

function AcquiredText({ code, source, loader }: { code: string; source: EvidenceSource; loader: Loader }) {
  const [load, setLoad] = useState<EvaluationLoadState<LoadedEvidence<DocumentText>>>({ status: 'loading' });
  const [request] = useState(() => createEvaluationRequest<LoadedEvidence<DocumentText>>());
  const [retry, setRetry] = useState(0);
  const [parts, setParts] = useState<DocumentTextContinuation[]>([]);
  const [partLoad, setPartLoad] = useState<{ status: 'idle' | 'loading' } | { status: 'error'; message: string }>({ status: 'idle' });
  const [partRequest] = useState(() => createEvaluationRequest<LoadedEvidence<DocumentTextContinuation>>());
  const cancelPart = useRef<(() => void) | null>(null);
  useEffect(() => request.run((signal) => loader.loadText(code, source, signal, retry > 0), setLoad), [code, source, loader, request, retry]);
  useEffect(() => () => cancelPart.current?.(), []);
  const document = load.status === 'ready' ? load.value.data : null;
  const total = source.text.continuations ?? [];
  const next = total[parts.length];
  const loadNext = (reload: boolean) => {
    if (!next) return;
    const part = next.part;
    cancelPart.current = partRequest.run((signal) => loader.loadTextContinuation(code, source, part, signal, reload), (state) => {
      if (state.status !== 'ready') { setPartLoad(state.status === 'error' ? state : { status: 'loading' }); return; }
      setParts((loaded) => loaded.length === part - 2 ? [...loaded, state.value.data] : loaded);
      setPartLoad({ status: 'idle' });
    });
  };
  const more = next && <div className="evaluation-text-continuation">
    {partLoad.status === 'loading' && <p role="status">第{next.part}部のテキストを読み込んでいます…</p>}
    {partLoad.status === 'error' ? <Failure message={partLoad.message} retry={() => loadNext(true)} label={`第${next.part}部を再読み込み`} />
      : <button className="evaluation-button" disabled={!document || partLoad.status === 'loading'} onClick={() => loadNext(false)}>続きを読み込む（第{next.part}部／全{total.length + 1}部、全{source.text.characters.toLocaleString()}文字）</button>}
    {!document && <p className="evaluation-muted">第1部の読み込み後に、続きを読み込めます。</p>}
  </div>;
  return <section className="evaluation-text-reader" aria-label="取得テキストの閲覧と検索">
    <h4>取得テキスト（未構造化）</h4>
    <p className="evaluation-muted">原資料から文字を抽出できた範囲のみを表示します。画像内の文字や図表は欠落する場合があります。表の列順や改行は原資料と異なることがあります。金額・指標・評価としての構造化や検証を保証しません。</p>
    {source.role === 'evaluation_landing_page' && <p className="evaluation-warning-list">これは案内・索引ページのテキストです。リンク先の評価報告書の本文ではありません。</p>}
    {load.status === 'loading' && <p role="status">この資料のテキストを読み込んでいます…</p>}
    {load.status === 'error' && <Failure message={load.message} retry={() => setRetry((v) => v + 1)} label="テキストを再読み込み" />}
    {document && load.status === 'ready' ? <EvidenceDocumentText document={document} integrity={load.value.integrity} continuations={parts} totalParts={total.length + 1}>{more}</EvidenceDocumentText> : more}
  </section>;
}

/** Plain-text presentation is kept independent of fetching for deterministic rendering tests. */
export function EvidenceDocumentText({ document, integrity, continuations = [], totalParts = 1, children }: { document: DocumentText; integrity: LoadedEvidence<unknown>['integrity']; continuations?: DocumentTextContinuation[]; totalParts?: number; children?: React.ReactNode }) {
  const [query, setQuery] = useState('');
  const text = useMemo(() => document.text + continuations.map((part) => part.text).join(''), [document.text, continuations]);
  const matches = useMemo(() => findTextMatches(text, query), [text, query]);
  const split = totalParts > 1;
  const loadedParts = 1 + continuations.length;
  const complete = split ? loadedParts >= totalParts : !document.truncated;
  const loadedCharacters = document.exportedCharacters + continuations.reduce((sum, part) => sum + part.exportedCharacters, 0);
  return <>
      <IntegrityNote integrity={integrity} />
      {split
        ? <p className={complete ? 'evaluation-muted' : 'evaluation-warning-list'}>全文{document.characters.toLocaleString()}文字を{totalParts}部に分けて配信。第{loadedParts}部まで読み込み済み（{loadedCharacters.toLocaleString()}文字）。{complete ? '全文を読み込みました。' : '続きは本文の下の「続きを読み込む」で読み込めます。'}</p>
        : <p className={document.truncated ? 'evaluation-warning-list' : 'evaluation-muted'}>{document.exportedCharacters.toLocaleString()}文字を収録{document.truncated ? `（抽出全${document.characters.toLocaleString()}文字の一部）。配信上限による省略があります。続きは原資料で確認してください。` : '。'}</p>}
      <label className="evaluation-text-search">この資料の取得テキスト内を検索<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="例：子育て、評価、実績" /></label>
      {split && <p className="evaluation-muted">読み込み済みの範囲を検索しています（第1〜{loadedParts}部）。{!complete && '未読み込みの部分は検索しません。'}</p>}
      {query.trim() && <div className="evaluation-text-matches" role="status"><p>{matches.count.toLocaleString()}箇所が一致{matches.count > matches.snippets.length && `（先頭${matches.snippets.length}箇所を表示）`}。{split ? !complete && '読み込み済みの範囲だけを検索しています。' : document.truncated && '省略された範囲は検索しません。'}</p><ol>{matches.snippets.map((snippet, i) => <li key={i}>{snippet}</li>)}</ol></div>}
      <pre className="evaluation-raw-text evaluation-document-text" tabIndex={0} aria-label="取得テキスト">{text}</pre>
      {children}
      <p className="evaluation-muted">この画面の検索対象は、選択した資料の配信済みテキストだけです。</p>
  </>;
}

export function SourceDetail({ code, source, loader, onBack }: { code: string; source: EvidenceSource; loader: Loader; onBack?: () => void }) {
  useEffect(() => { const heading = document.getElementById('evaluation-source-title'); heading?.focus({ preventScroll: true }); heading?.closest('.sankey-body')?.scrollTo(0, 0); }, [source.id]);
  return <article className="evaluation-source-detail" aria-labelledby="evaluation-source-title">
    {onBack ? <button className="text-button" type="button" onClick={onBack}>← 資料一覧へ戻る</button>
      : <a href={dataUrl(evidenceHref(code))}>資料の選択を解除</a>}
    <h3 id="evaluation-source-title" tabIndex={-1}>{source.title}</h3>
    <p className="evaluation-source-meta"><span className="evaluation-badge">{ROLE_LABELS[source.role]}</span><span>{source.format.toUpperCase()}</span><span>{EVALUATION_TYPE_LABELS[source.evaluationType]}</span><span>{sourceAcquisitionLabel(source)}</span></p>
    <p><SourceLink url={source.url}>{sourceLinkLabel(source)}</SourceLink></p>
    {source.navigationReview && <aside className="evaluation-notice">
      <p>{source.navigationReview.method === 'official_body_review' ? '公式ページの本文・リンクを確認した追加出典です。' : '検索で見つかった候補です。公式出典との関係や内容の確認は完了していません。'} {source.navigationReview.rawArchiveState === 'collected' ? '原本ファイルは後日の収集で公式URLから保存しました。下の本文はその原本から抽出したものです。' : '原本ファイルと本文テキストは、このアプリにはまだ保存していません。'}</p>
      <p>公開主体：{source.navigationReview.publisher} ／ 確認：{formatEvaluationTimestamp(source.navigationReview.checkedAt)}</p>
      {source.navigationReview.notes && <p>{source.navigationReview.notes}</p>}
      <p><SourceLink url={source.navigationReview.evidenceUrl}>確認に使ったページ・資料</SourceLink>{source.navigationReview.originEvidenceUrl && <> ／ <SourceLink url={source.navigationReview.originEvidenceUrl}>公式サイトからの参照元</SourceLink></>}</p>
    </aside>}
    {source.acquisition.method === 'archive_member' && <p className="evaluation-notice">ZIP内の資料：{source.acquisition.memberPath}。原資料リンクはZIP格納元を開きます。表示テキストと原資料SHA-256は格納元ZIPではなく、この内部資料のものです。</p>}
    {source.acquisition.inputStatus === 'unsupported' && <p className="evaluation-warning-list">元の収集・内容確認では未対応・保留として記録されています。保存できた原資料と読めるテキストは、その状態と分けて表示しています。</p>}
    <YearLabels source={source} detailed />
    <p className="evaluation-muted">年度は資料の記載に基づきます。URL・ファイル更新日から評価年度や評価対象年度を推定していません。</p>
    <details className="evaluation-evidence"><summary>出典・確認根拠を表示</summary><div className="evaluation-evidence-body">
      <dl className="evaluation-provenance"><div><dt>確認状態</dt><dd>{source.verification.status === 'verified' ? '公式資料として確認済み' : source.verification.status === 'official_host_only' ? '公式ホストのみ確認済み・資料の関連性は未確認' : '未検証'}</dd></div><div><dt>評価との関連</dt><dd>{source.verification.evaluationRelevance === 'verified' ? '確認済み' : '未確認'}</dd></div><div><dt>取得日時</dt><dd>{source.acquisition.fetchedAt ? formatEvaluationTimestamp(source.acquisition.fetchedAt) : '未取得・未記録'}</dd></div><div><dt>収集時の記録</dt><dd>{DISCOVERY_LABELS[source.acquisition.inputStatus]}</dd></div><div><dt>HTTP</dt><dd>{source.acquisition.httpStatus ?? '未記録'}</dd></div><div className="evaluation-wide"><dt>原資料URL</dt><dd><SourceLink url={source.url}>{source.url}</SourceLink></dd></div><div className="evaluation-wide"><dt>取得原資料 SHA-256</dt><dd className="evaluation-hash">{source.acquisition.sourceSha256 ?? '未取得・未記録'}</dd></div><div className="evaluation-wide"><dt>ZIP格納元 SHA-256</dt><dd className="evaluation-hash">{source.acquisition.containerSha256 ?? '該当なし'}</dd></div><div className="evaluation-wide"><dt>配信テキスト SHA-256</dt><dd className="evaluation-hash">{source.text.textSha256 ?? '未取得・未記録'}</dd></div><div className="evaluation-wide"><dt>確認根拠</dt><dd>{source.verification.basis.join(' ／ ') || '未記録'}</dd></div></dl>
      <p className="evaluation-muted">タイトルの由来：{source.titleBasis === 'html_title' ? '公式HTMLのタイトル' : source.titleBasis === 'official_link_label' ? '公式ページのリンク表記' : source.titleBasis === 'source_filename' ? 'ファイル名（内容未要約）' : '収集時の資料名'}</p>
    </div></details>
    {source.text.status === 'available' ? <AcquiredText code={code} source={source} loader={loader} /> : <div className="evaluation-state"><h4>{TEXT_LABELS[source.text.status]}</h4><p>この画面で読めるテキストはまだありません。資料そのものの存在・公開状況や、自治体の評価内容を示すものではありません。</p></div>}
  </article>;
}

function MunicipalitySources({ entry, sourceId, loader, onSource, relief }: {
  entry: IndexEntry; sourceId: string; loader: Loader; relief: boolean; onSource: (id: string) => void;
}) {
  const lastLink = useRef<HTMLAnchorElement | null>(null);
  const previousSource = useRef(sourceId);
  const listHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!sourceId && previousSource.current) {
      (lastLink.current ?? listHeading.current)?.focus();
    }
    previousSource.current = sourceId;
  }, [sourceId]);
  const open = (event: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    lastLink.current = event.currentTarget;
    onSource(id);
  };
  const [load, setLoad] = useState<EvaluationLoadState<LoadedEvidence<MunicipalityEvidence>>>({ status: 'loading' });
  const [request] = useState(() => createEvaluationRequest<LoadedEvidence<MunicipalityEvidence>>());
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [onlyText, setOnlyText] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  useEffect(() => request.run((signal) => readSelectedSources(entry, signal, retry > 0), setLoad), [entry, request, retry]);
  useEffect(() => setLimit(PAGE_SIZE), [query, onlyText]);
  const data = load.status === 'ready' ? load.value.data : null;
  const selectedSource = data?.sources.find((source) => source.id === sourceId);
  const term = query.normalize('NFKC').trim().toLowerCase();
  const matches = useMemo(() => (data?.sources ?? []).filter((source) => (!onlyText || source.text.status === 'available') && `${source.title} ${source.format} ${source.years.map((year) => year.label).join(' ')}`.normalize('NFKC').toLowerCase().includes(term)), [data, term, onlyText]);
  return <>

    {load.status === 'loading' && <div className="evaluation-state" role="status">{entry.municipalityName} の資料一覧を読み込んでいます…</div>}
    {load.status === 'error' && <OfficialLinks homepage={entry.officialHomepage} fallback={entry.officialFallback} />}
    {load.status === 'error' && <Failure message={load.message} retry={() => setRetry((v) => v + 1)} label="資料一覧を再読み込み" />}
    {data && <>
      <IntegrityNote integrity={load.status === 'ready' ? load.value.integrity : 'sha256_unavailable'} />
      {sourceId && (selectedSource
        ? <SourceDetail key={selectedSource.id} code={entry.municipalityCode} source={selectedSource} loader={loader} onBack={() => onSource('')} />
        : <div className="evaluation-state" role="alert">
            <h3>この資料IDは選択中の自治体の一覧にありません</h3>
            <p>別の自治体の資料は読み込みません。資料一覧から選び直してください。</p>
            <button type="button" className="text-button" onClick={() => onSource('')}>資料一覧へ戻る</button>
          </div>)}
      <div hidden={!!sourceId}>
        <details className="evaluation-disclosure" open={!relief && (!data.sources.length || entry.evidenceStatus === 'official_fallback_only' || entry.evidenceStatus === 'no_verified_sources')}>
          <summary>公式サイト・探索状況・評価の案内（{data.evaluationPages.length}件）</summary>
          <OfficialLinks homepage={entry.officialHomepage} fallback={entry.officialFallback} />
      {isPrefectureEvaluationCode(entry.municipalityCode) ? <div className="evaluation-discovery"><p><strong>都道府県の評価資料の探索（2026年10月）</strong></p><p className="evaluation-muted">都道府県の公式ページに掲載された評価資料のリンクを確認し、原資料を保存しました。事務事業評価がない都道府県では、施策評価や「主要施策の成果」など、事業ごとの実績・金額が分かる公式資料を載せています。全資料の網羅は未確認で、資料区分は探索時の判断です。</p></div> : <div className="evaluation-discovery"><p><strong>旧収集台帳の探索記録：{DISCOVERY_LABELS[data.discovery.status]}</strong> ／ 検索試行の記録 {data.discovery.searchAttemptsCount.toLocaleString()}回</p><p className="evaluation-muted">全事業に対する収録割合・最新年度の網羅性は未確認です。{data.discovery.status === 'searched_not_found' ? '限られた検索条件で見つからなかった記録です。資料の未公開とは判断していません。' : data.discovery.status === 'blocked' ? '取得時にアクセス制約がありました。未対応形式や未公開とは区別しています。' : data.discovery.status === 'unsupported' ? '取得・内容確認に未対応・保留の記録があります。アクセス制約や未公開とは区別しています。' : ''}</p>{data.discovery.omittedRejectedSources > 0 && <p className="evaluation-warning-text">他自治体など出典が一致しない候補 {data.discovery.omittedRejectedSources.toLocaleString()}件を除外しています。旧台帳の取得記録があっても、この自治体の資料として確認できないものは表示しません。</p>}</div>}
      {data.evaluationPages.length > 0 && <section className="evaluation-entrypoints"><h3>確認済みの評価案内・索引</h3><p className="evaluation-muted">各自治体が公開する評価資料への入口です。案内ページの件数を評価報告書の件数とは数えません。</p><ul>{data.evaluationPages.map((id) => { const source = data.sources.find((item) => item.id === id)!; return <li key={id}><SourceLink url={source.url}>{source.title}</SourceLink></li>; })}</ul></section>}
        </details>
      {(!relief || data.sources.length > 0) && <section className="evaluation-source-browser" aria-label="資料一覧">
        <div className="evaluation-section-heading"><h3 ref={listHeading} tabIndex={-1}>{relief ? 'その他の資料・ページ' : '資料・ページを選ぶ'}</h3><p>{entry.substantiveTextDocumentCount.toLocaleString()}件の評価資料本文 ／ {Math.max(0, entry.textDocumentCount - entry.substantiveTextDocumentCount).toLocaleString()}件のその他の公式テキスト</p></div>
        <form className="evaluation-filters evaluation-source-filters" role="search" aria-label="選択中の自治体の資料名を検索" onSubmit={(e) => e.preventDefault()}><label>資料名・記載年・形式<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="例：令和、2024、PDF" /></label><label className="evaluation-checkbox"><input type="checkbox" checked={onlyText} onChange={(e) => setOnlyText(e.target.checked)} />取得テキストがある資料のみ</label><p className="evaluation-filter-help">資料名の検索です。本文を検索するには、資料を選んで「取得テキスト内を検索」を使ってください。</p></form>
        <p className="evaluation-directory-count" role="status">{matches.length.toLocaleString()}件{matches.length > limit && `中 ${limit}件を表示`}</p>
        {!matches.length && <div className="evaluation-state"><h4>{data.sources.length ? '条件に一致する資料がありません' : 'この一覧に収録した資料はありません'}</h4><p>評価の未実施・未公開とは判断していません。上の探索状況と公式サイト案内を確認してください。</p>{(query || onlyText) && <button className="evaluation-text-button" onClick={() => { setQuery(''); setOnlyText(false); }}>資料の条件をリセット</button>}</div>}
        <div className="evaluation-source-list">{matches.slice(0, limit).map((source) => <article key={source.id} className={`evaluation-source-card${source.id === sourceId ? ' evaluation-source-card-selected' : ''}`}>
          <div className="evaluation-card-title"><h4><a href={dataUrl(evidenceHref(entry.municipalityCode, source.id))} onClick={(event) => open(event, source.id)} aria-current={source.id === sourceId ? 'true' : undefined}>{source.title}</a></h4><span className="evaluation-badge">{ROLE_LABELS[source.role]}</span></div>
          <p className="evaluation-source-meta"><span>{source.format.toUpperCase()}</span><span>{EVALUATION_TYPE_LABELS[source.evaluationType]}</span><span>{sourceAcquisitionLabel(source)}</span><span className={`evaluation-badge${source.text.status === 'available' ? ' evaluation-badge-ok' : ''}`}>{TEXT_LABELS[source.text.status]}</span>{source.text.truncated && <span className="evaluation-badge evaluation-badge-partial">{source.text.continuations ? `全文を${source.text.continuations.length + 1}部に分けて配信` : 'テキストは一部省略'}</span>}</p>
          <YearLabels source={source} />
          {source.verification.status !== 'verified' && <p className="evaluation-warning-text">{source.verification.status === 'official_host_only' ? '公式ホストのみ確認済み。評価資料としての関連性は未確認です。' : '出典・関連性の確認待ち候補です。'}</p>}
          {source.text.preview && <p className="evaluation-source-preview">{source.text.preview}</p>}
          <div className="evaluation-inline-links"><a href={dataUrl(evidenceHref(entry.municipalityCode, source.id))} onClick={(event) => open(event, source.id)}>{source.text.status === 'available' ? '取得テキストを読む・検索' : '資料の確認状況を見る'}</a><SourceLink url={source.url}>{sourceLinkLabel(source)}</SourceLink></div>
        </article>)}</div>
        {matches.length > limit && <button className="evaluation-button evaluation-more" onClick={() => setLimit((v) => v + PAGE_SIZE)}>次の{Math.min(PAGE_SIZE, matches.length - limit)}件の資料を表示</button>}
      </section>}
      </div>
    </>}
  </>;
}

function ReliefDocuments({ code }: { code: string }) {
  const [load, setLoad] = useState<EvaluationLoadState<LoadedProjects>>({ status: 'loading' });
  const [retry, setRetry] = useState(0);
  useEffect(() => createEvaluationRequest<LoadedProjects>().run((signal) =>
    readSelectedProjects(code, signal, retry > 0), setLoad), [code, retry]);
  if (load.status === 'loading') return <p role="status">効果検証の原資料を読み込んでいます…</p>;
  if (load.status === 'error') return <Failure message={load.message} retry={() => setRetry(retry + 1)} />;
  const { shard } = load.value;
  if (!shard) return null;
  const { projects, sources } = shard.dataset;
  return <section className="evaluation-entrypoints">
    <h3>物価高騰対策の交付金事業の効果検証</h3>
    <p className="evaluation-muted">事業票の出典から、原資料の掲載箇所を確認できます。</p>
    <ul>{sources.flatMap((source) => source.documents
      .filter((doc) => doc.format === 'pdf' || doc.format === 'xlsx' || doc.format === 'html')
      .map((doc) => {
        const years = new Set(projects.filter(p => p.evidence[0]?.sha256 === doc.sha256)
          .map(p => p.evaluatedFiscalYear).filter(y => y !== null));
        const period = Array.from(years).sort().join('・');
        const format = doc.format === 'xlsx' ? 'Excel' : doc.format.toUpperCase();
        const title = doc.message?.replace(/(?:\s*[(（［【\[]\s*(?:PDF|Excel|XLSX)[^）)】\]］]*[）)】\]］])+\s*$/i, '').trim();
        return <li key={source.id + doc.url}>
          <SourceLink url={doc.url}>{title || '効果検証資料'}（{format}）</SourceLink>
          <div>{period && `${period}年度 `}{doc.projectCount ? `${doc.projectCount}事業` : '関連記載'}
            {doc.hashBasis === 'document-text' && ' ／ 公表本文を確認'}
            {source.sourcePageUrl !== doc.url && <> ／ <SourceLink url={source.sourcePageUrl}>公表ページ</SourceLink></>}
          </div>
        </li>;
      }))}</ul>
    <IntegrityNote integrity={shard.integrity} />
  </section>;
}

function Sources({ code, source, onSource, relief }: {
  code: string; source: string; relief: boolean; onSource: (id: string) => void;
}) {
  const [load, setLoad] = useState<EvaluationLoadState<EvidenceIndex>>({ status: 'loading' });
  const [loader] = useState(() => createEvidenceLoader());
  const [retry, setRetry] = useState(0);
  useEffect(() => createEvaluationRequest<EvidenceIndex>().run((signal) =>
    readSelectedIndex(code, signal, retry > 0), setLoad), [code, retry]);
  if (load.status === 'loading') return <p role="status">資料の収録状況を読み込んでいます…</p>;
  if (load.status === 'error') return <Failure message={load.message} retry={() => setRetry((n) => n + 1)} />;
  const entry = load.value.municipalities.find((item) => item.municipalityCode === code);
  if (!entry) return <p role="status">この自治体の資料情報は未収録です。</p>;
  return <>
    <MunicipalitySources relief={relief} entry={entry} sourceId={source} loader={loader} onSource={onSource} />
    <p className="evaluation-muted evaluation-shard-note">自治体コード {code} · 収集記録 {formatEvaluationTimestamp(load.value.snapshotAt)} · 全事業の網羅性は未確認です。</p>
  </>;
}

interface BrowserProps {
  visible: boolean;
  code: string;
  name: string;
  coverage?: CoverageEntry;
  firstCosts?: Extract<EvaluationPanel, { tab: 'costs' }>;
  panel: EvaluationPanel;
  onPanelChange: (panel: EvaluationPanel) => void;
}

/** Only fetch the selected region, and only mount each reader on first use. */
export function EvaluationBrowser({ code, name, coverage, panel, firstCosts, onPanelChange, visible }: BrowserProps) {
  // 各タブは初回だけ読み込み、閉じるまで絞り込み・選択・スクロール位置を保持する。
  type Visits = { [K in EvaluationPanel['tab']]?: Extract<EvaluationPanel, { tab: K }> };
  const [visits, setVisits] = useState<Visits>({});
  useEffect(() => { setVisits((prev) => ({ ...prev, [panel.tab]: panel })); }, [panel]);
  const evaluationCode = code.length === 2 ? `${code}000` : code;
  const sources = panel.tab === 'sources' ? panel : visits.sources;
  const requested = panel.tab === 'costs' ? panel : visits.costs;
  // URLで個票や年度を明示したときは、地図の既定値で上書きしない。
  const costs = requested && !requested.kind && !requested.fiscalYear && !requested.recordId ? firstCosts ?? requested : requested;
  const search = panel.tab === 'projects' ? panel : visits.projects;
  const hasCosts = coverage?.level === 0 || !!costs || !!firstCosts;
  const hasProjects = hasCosts || coverage?.level === 1 || !!search || !coverage;

  return <>
    <nav className="evaluation-nav" aria-label="事務事業評価の表示">
      {hasCosts && <button type="button" aria-pressed={panel.tab === 'costs'}
        onClick={() => onPanelChange(costs ?? firstCosts ?? { tab: 'costs' })}>事業コスト</button>}
      {hasProjects && <button type="button" aria-pressed={panel.tab === 'projects'}
        onClick={() => onPanelChange(search ?? { tab: 'projects' })}>事業票を検索</button>}
      <button type="button" aria-pressed={panel.tab === 'sources'}
        onClick={() => onPanelChange(sources ?? { tab: 'sources' })}>資料・本文</button>
    </nav>
    {(costs || search) && <div className="evaluation-structured" hidden={panel.tab === 'sources'}>
      <MunicipalityEvaluations code={evaluationCode} name={name} active={visible ? panel.tab : null} costs={costs} search={search} onPanelChange={onPanelChange} />
    </div>}
    {sources && <div className="sankey-body evaluation-content" hidden={panel.tab !== 'sources'}>
      {coverage?.projectScope === 'price-relief' && !sources.source && <ReliefDocuments key={evaluationCode} code={evaluationCode} />}
      <Sources code={evaluationCode} relief={coverage?.projectScope === 'price-relief'} source={sources.source ?? ''} onSource={(source) => onPanelChange({ tab: 'sources', source })} />
    </div>}
  </>;
}
