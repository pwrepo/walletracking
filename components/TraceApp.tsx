'use client';

import { useMemo, useState } from 'react';
import { buildFacts } from '@/lib/facts';
import { buildFixedFloat } from '@/lib/fixedfloat';
import { addressUrl, formatAmount, formatDay, formatTime } from '@/lib/format';
import { buildGraph, buildView } from '@/lib/model';
import type { FixedFloatData, Snapshot, Trace } from '@/lib/types';
import CheckProblems from './CheckProblems';
import Explanation from './Explanation';
import FixedFloatGraph from './FixedFloatGraph';
import FlowGraph from './FlowGraph';
import FreezeList from './FreezeList';
import HorizontalTimeline from './HorizontalTimeline';
import RawData from './RawData';
import Timeline from './Timeline';
import styles from './trace.module.css';

const TABS = [
  { id: 'graph', label: 'Flow graph' },
  { id: 'fixedfloat', label: 'FixedFloat graph' },
  { id: 'explain', label: 'Explanation' },
  { id: 'freeze', label: 'Freeze list' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'timeline2', label: 'Timeline 2' },
  { id: 'raw', label: 'Raw data' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function TraceApp({ trace, snapshot: saved, fixedFloat }: { trace: Trace; snapshot: Snapshot; fixedFloat: FixedFloatData }) {
  const [snapshot, setSnapshot] = useState(saved);
  const [status, setStatus] = useState<'saved' | 'checking' | 'live' | 'failed'>('saved');
  const [problem, setProblem] = useState('');
  const [tab, setTab] = useState<TabId>('graph');
  const [selected, setSelected] = useState<string | null>(null);

  const view = useMemo(() => buildView(trace, snapshot), [trace, snapshot]);
  const graph = useMemo(() => buildGraph(view), [view]);
  const facts = useMemo(() => buildFacts(trace, view), [trace, view]);
  const orders = useMemo(() => buildFixedFloat(facts, fixedFloat), [facts, fixedFloat]);

  async function check() {
    setStatus('checking');
    setProblem('');
    try {
      const response = await fetch('/api/refresh', { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? `The check failed (HTTP ${response.status}).`);
      setSnapshot(body as Snapshot);
      setStatus('live');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The check failed.');
      setStatus('failed');
    }
  }

  const holdersInTotal = view.holders.filter((wallet) => !wallet.uncertain).length;
  const staleInTotal = view.staleHolders.filter((wallet) => !wallet.uncertain).length;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{trace.meta.title}</h1>
          <p className={styles.subtitle}>{trace.meta.note}</p>
        </div>
        <div className={`${styles.check} ${styles.noPrint}`}>
          <button type="button" className={styles.primary} onClick={check} disabled={status === 'checking'}>
            {status === 'checking' ? 'Checking…' : 'Check wallets now'}
          </button>
          <p className={styles.checked} role="status">
            {status === 'checking'
              ? `Reading ${view.watched} wallets at about one request a second. Usually under 20 seconds, longer if TronGrid asks the app to wait.`
              : `${status === 'live' ? 'Live check' : 'Saved check'}: ${formatTime(view.checkedAt, false)}`}
          </p>
        </div>
      </header>

      {status === 'failed' && (
        <p className={styles.alert} role="alert">
          <strong>Check failed.</strong> {problem} The figures below are from the last good check.
        </p>
      )}
      <CheckProblems view={view} />

      <div className={status === 'checking' ? styles.stale : undefined}>
        <section className={`${styles.kpis} ${styles.noPrint}`} aria-label="Summary">
          <div className={`${styles.card} ${styles.hero}`}>
            <p className={styles.kpiLabel}>USDT in the group&apos;s wallets now</p>
            <p className={styles.heroValue}>{formatAmount(view.groupTotal)}</p>
            <p className={styles.kpiNote}>
              In {holdersInTotal} {holdersInTotal === 1 ? 'wallet' : 'wallets'}.{' '}
              {staleInTotal > 0
                ? `${staleInTotal} of the figures ${staleInTotal === 1 ? 'is' : 'are'} from an earlier check.`
                : 'Tether can freeze USDT on a law-enforcement request.'}
            </p>
          </div>
          <div className={styles.card}>
            <p className={styles.kpiLabel}>Sent through FixedFloat</p>
            <p className={styles.kpiValue}>{formatAmount(view.fixedFloat.total)}</p>
            <p className={styles.kpiNote}>USDT in {view.fixedFloat.orders} orders</p>
          </div>
          <div className={styles.card}>
            <p className={styles.kpiLabel}>
              Taken from{' '}
              {view.myWallet?.address ? (
                <a href={addressUrl(view.myWallet.address)} target="_blank" rel="noreferrer">
                  my wallet
                </a>
              ) : (
                'my wallet'
              )}
            </p>
            <p className={styles.kpiValue}>{formatAmount(view.stolen)}</p>
            <p className={styles.kpiNote}>USDT on 28 Nov 2026</p>
          </div>
          <div className={styles.card}>
            <p className={styles.kpiLabel}>Last fee-wallet top-up</p>
            <p className={styles.kpiValue}>{view.lastTopUp ? formatDay(view.lastTopUp.time) : 'None'}</p>
            <p className={styles.kpiNote}>{view.lastTopUp ? formatTime(view.lastTopUp.time, false).split(', ')[1] : ''}</p>
          </div>
        </section>

        {view.discovered.length > 0 && (
          <section className={`${styles.notice} ${styles.noPrint}`} aria-label="New movements">
            <p>
              <strong>
                {view.discovered.length} {view.discovered.length === 1 ? 'movement is' : 'movements are'} not in the saved trace.
              </strong>{' '}
              {view.discovered.length === 1 ? 'It is' : 'They are'} marked “new” in the graph and listed in the timeline.
            </p>
            <button
              type="button"
              className={styles.link}
              onClick={() => {
                setTab('timeline');
              }}
            >
              Open the timeline
            </button>
          </section>
        )}

        <div className={`${styles.tabs} ${styles.noPrint}`} role="tablist" aria-label="Views">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls={`panel-${item.id}`}
              className={tab === item.id ? styles.tabOn : styles.tab}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className={styles.card}>
          {tab === 'graph' && <FlowGraph graph={graph} view={view} selected={selected} onSelect={setSelected} />}
          {tab === 'fixedfloat' && <FixedFloatGraph view={orders} />}
          {tab === 'explain' && <Explanation trace={trace} view={view} facts={facts} fixedFloat={orders} />}
          {tab === 'freeze' && <FreezeList view={view} />}
          {tab === 'timeline' && <Timeline view={view} />}
          {tab === 'timeline2' && <HorizontalTimeline view={view} />}
          {tab === 'raw' && <RawData trace={trace} view={view} facts={facts} fixedFloat={orders} />}
        </section>
      </div>
    </main>
  );
}
