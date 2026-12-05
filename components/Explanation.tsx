'use client';

import { useMemo, useState } from 'react';
import type { BridgeView } from '@/lib/bridge';
import { buildExplanation, explanationText, type Block, type Cell } from '@/lib/explain';
import type { Facts } from '@/lib/facts';
import type { FixedFloatView } from '@/lib/fixedfloat';
import type { View } from '@/lib/model';
import type { Trace } from '@/lib/types';
import styles from './trace.module.css';

function Value({ cell }: { cell: Cell }) {
  if (typeof cell === 'string') return <>{cell}</>;
  // A shortened value is for the screen. Paper gets the full one, since nobody can click a printout.
  const text = cell.display ? (
    <>
      <span className={styles.screenOnly}>{cell.display}</span>
      <span className={styles.printOnly}>{cell.text}</span>
    </>
  ) : (
    cell.text
  );
  const body = cell.href ? (
    <a href={cell.href} target="_blank" rel="noreferrer" title={cell.display ? cell.text : undefined}>
      {text}
    </a>
  ) : (
    text
  );
  return cell.strong ? <strong>{body}</strong> : body;
}

function cellClass(cell: Cell | undefined): string | undefined {
  if (!cell || typeof cell === 'string') return undefined;
  // An address stays on one line: 34 characters on TRON, 42 on Ethereum. A transaction hash is too long for that and may wrap.
  return [cell.mono ? styles.mono : '', cell.mono && cell.text.length <= 42 ? styles.nowrap : '', cell.num ? styles.num : ''].filter(Boolean).join(' ') || undefined;
}

function BlockView({ block }: { block: Block }) {
  if (block.kind === 'para') {
    return (
      <p>
        {block.lead && <strong>{block.lead}. </strong>}
        {block.text}
      </p>
    );
  }
  if (block.kind === 'list') {
    return (
      <ul>
        {block.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
  }
  const pairs = block.head.length === 2;
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            {block.head.map((name, index) => (
              <th key={name} scope="col" className={cellClass(block.rows[0]?.[index])?.includes(styles.num) ? styles.num : undefined}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) =>
                pairs && index === 0 ? (
                  <th key={index} scope="row">
                    <Value cell={cell} />
                  </th>
                ) : (
                  <td key={index} className={cellClass(cell)}>
                    <Value cell={cell} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
        {block.foot && (
          <tfoot>
            <tr>
              {block.foot.map((cell, index) =>
                index === 0 ? (
                  <th key={index} scope="row">
                    <Value cell={cell} />
                  </th>
                ) : (
                  <td key={index} className={cellClass(cell)}>
                    <Value cell={cell} />
                  </td>
                ),
              )}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** A plain-language account of the trace for someone who has not seen it before. */
export default function Explanation({ trace, view, facts, fixedFloat, bridge }: { trace: Trace; view: View; facts: Facts; fixedFloat: FixedFloatView; bridge?: BridgeView }) {
  const [copied, setCopied] = useState(false);
  const sections = useMemo(() => {
    // The reader's own time zone, so a police report can give the local date of the theft next to UTC.
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return buildExplanation(facts, view.wallets, { timeZone, fixedFloat, bridge });
  }, [facts, view, fixedFloat, bridge]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(explanationText(sections, `${trace.meta.title}: explanation`));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className={styles.explain}>
      <div className={`${styles.toolbar} ${styles.noPrint}`}>
        <p className={styles.hint}>Written for someone who has not seen the trace before. The figures come from the trace and the latest check, so check the wallets before you copy or print this.</p>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={copy}>
            {copied ? 'Copied' : 'Copy as text'}
          </button>
          <button type="button" className={styles.secondary} onClick={() => window.print()}>
            Print or save as PDF
          </button>
        </div>
      </div>
      {sections.map((section) => (
        <section key={section.id} aria-labelledby={`explain-${section.id}`}>
          <h2 id={`explain-${section.id}`} className={styles.h2}>
            {section.title}
          </h2>
          {section.blocks.map((block, index) => (
            <BlockView key={index} block={block} />
          ))}
        </section>
      ))}
    </div>
  );
}
