'use client';

import { useMemo, useState } from 'react';
import type { BridgeView } from '@/lib/bridge';
import { buildExport, exportJson, exportMarkdown } from '@/lib/export';
import type { Facts } from '@/lib/facts';
import type { FixedFloatView } from '@/lib/fixedfloat';
import { formatTime } from '@/lib/format';
import type { View } from '@/lib/model';
import type { Trace } from '@/lib/types';
import styles from './trace.module.css';

const FORMATS = [
  { id: 'markdown', label: 'Markdown', extension: 'md', type: 'text/markdown' },
  { id: 'json', label: 'JSON', extension: 'json', type: 'application/json' },
] as const;
type FormatId = (typeof FORMATS)[number]['id'];

/** The whole trace as one file, for another organization's analyst, tools or AI model. */
export default function RawData({ trace, view, facts, fixedFloat, bridge }: { trace: Trace; view: View; facts: Facts; fixedFloat: FixedFloatView; bridge?: BridgeView }) {
  const [format, setFormat] = useState<FormatId>('markdown');
  const [copied, setCopied] = useState(false);

  const data = useMemo(() => buildExport(trace, view, facts, fixedFloat, bridge), [trace, view, facts, fixedFloat, bridge]);
  const text = useMemo(() => (format === 'markdown' ? exportMarkdown(data) : exportJson(data)), [data, format]);
  const chosen = FORMATS.find((item) => item.id === format)!;
  const kilobytes = Math.round(new TextEncoder().encode(text).length / 1024);
  // The name carries the time the balances were read, so two downloads are easy to tell apart.
  const fileName = `usdt-trace-${view.checkedAt.replace(/[-:]/g, '')}.${chosen.extension}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: `${chosen.type};charset=utf-8` }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className={`${styles.toolbar} ${styles.noPrint}`}>
        <div className={styles.filters}>
          <div className={styles.segmented} role="group" aria-label="Format">
            {FORMATS.map((item) => (
              <button key={item.id} type="button" aria-pressed={format === item.id} className={format === item.id ? styles.segmentOn : styles.segment} onClick={() => setFormat(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
          <span className={styles.hint}>
            {kilobytes} KB. {data.wallets.length} wallets, {data.transfers.length} single transfers, {data.summedRows.length} summed rows.
          </span>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={copy}>
            {copied ? 'Copied' : 'Copy all'}
          </button>
          <button type="button" className={styles.secondary} onClick={download}>
            Download {fileName}
          </button>
        </div>
      </div>
      <p className={styles.hint}>
        Everything on the trace in one file that explains itself, for an analyst at Tether, FixedFloat or an exchange to read or to load into their own AI model. Markdown reads best for a person or a model. JSON is
        for a program. Both hold the same data. Balances are from {formatTime(view.checkedAt, false)}, so check the wallets first. The file holds addresses and transaction hashes and no names, contact details or case
        numbers.
      </p>
      <pre className={styles.raw} tabIndex={0} aria-label={`The trace as ${chosen.label}`}>
        {text}
      </pre>
    </div>
  );
}
