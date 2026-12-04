/**
 * Layout for the horizontal timeline: time runs left to right on one linear
 * scale, movements sit in rows by kind, and movements that happen close
 * together fan out above and below their row instead of hiding each other.
 *
 * Pure functions, no DOM, so the same code runs in the browser and in tests.
 */
import type { Transfer } from './types';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Clear space kept around every mark, so touching marks stay separate. */
const GAP = 2;
const MIN_RADIUS = 4;
const MAX_RADIUS = 8;
/** Room above the marks of a row for a short label. */
const ROW_HEADROOM = 22;
const ROW_FOOTROOM = 8;
const MIN_ROW_HEIGHT = 44;
export const AXIS_HEIGHT = 28;
const MIN_PX_PER_DAY = 64;
/** From this scale up a day can be wider than the screen, so hour labels carry the date too. */
const DATE_ON_HOURS_FROM = 900;

export type Tone = 'mine' | 'usdd' | 'usdt' | 'trx';

export interface TimelineRowSpec {
  id: string;
  label: string;
  match: (transfer: Transfer) => boolean;
}

/** Rows from top to bottom. A movement goes to the first row that matches it. */
export const TIMELINE_ROWS: TimelineRowSpec[] = [
  { id: 'topups', label: 'Fee-wallet top-ups', match: (t) => t.tag === 'fee-topup' },
  { id: 'drains', label: 'Drains', match: (t) => t.tag === 'drain' },
  { id: 'sweeps', label: 'Sweeps into pools', match: (t) => t.tag === 'sweep' },
  { id: 'fixedfloat', label: 'FixedFloat orders', match: (t) => t.tag === 'deposit' },
  { id: 'usdd', label: 'USDD', match: (t) => t.tag === 'convert' || t.token === 'USDD' },
  { id: 'moves', label: 'Other transfers', match: () => true },
];
/** Shown in this order, which follows the money: in, pooled, moved on, out. */
const DISPLAY_ORDER = ['topups', 'drains', 'sweeps', 'moves', 'fixedfloat', 'usdd'];

export interface TimelineRow {
  id: string;
  label: string;
  top: number;
  height: number;
  count: number;
}

export interface TimelineMark {
  transfer: Transfer;
  row: string;
  x: number;
  y: number;
  r: number;
  tone: Tone;
}

export interface TimelineTick {
  x: number;
  label: string;
  /** Midnight UTC. Minor ticks are hours within a day. */
  day: boolean;
}

export interface TimelineLayout {
  rows: TimelineRow[];
  marks: TimelineMark[];
  ticks: TimelineTick[];
  /** Start and end of the time axis, milliseconds, both at midnight UTC. */
  start: number;
  end: number;
  width: number;
  height: number;
}

export interface TimelineOptions {
  /** Horizontal scale. */
  pxPerDay: number;
  /** Extends the axis to at least this time, e.g. the latest check. ISO 8601. */
  until?: string;
}

export function toneOf(transfer: Transfer): Tone {
  if (transfer.token === 'TRX') return 'trx';
  if (transfer.path === 'mine') return 'mine';
  if (transfer.token === 'USDD' || transfer.tag === 'convert') return 'usdd';
  return 'usdt';
}

/** The axis runs from midnight UTC before the first movement to midnight UTC after the last one. */
export function timeDomain(transfers: Transfer[], until?: string): { start: number; end: number } | null {
  const known = [...transfers.map((transfer) => Date.parse(transfer.time)), until ? Date.parse(until) : NaN].filter((time) => !Number.isNaN(time));
  if (known.length === 0) return null;
  const start = Math.floor(Math.min(...known) / DAY) * DAY;
  return { start, end: Math.max(start + DAY, Math.ceil((Math.max(...known) + 1) / DAY) * DAY) };
}

/** The scale at which the whole axis fits a given width, with a floor so days never get too narrow to read. */
export function fitScale(transfers: Transfer[], width: number, until?: string): number {
  const domain = timeDomain(transfers, until);
  if (!domain) return MIN_PX_PER_DAY;
  return Math.max(MIN_PX_PER_DAY, width / ((domain.end - domain.start) / DAY));
}

/** Hours between labelled ticks at a given scale. 0 means days only. */
function hourStep(pxPerDay: number): number {
  if (pxPerDay >= 2000) return 1;
  if (pxPerDay >= 900) return 3;
  if (pxPerDay >= 400) return 6;
  if (pxPerDay >= 250) return 12;
  return 0;
}

export function layoutTimeline(transfers: Transfer[], options: TimelineOptions): TimelineLayout {
  const { pxPerDay } = options;
  const times = transfers.map((transfer) => Date.parse(transfer.time));
  const domain = timeDomain(transfers, options.until);
  if (!domain) return { rows: [], marks: [], ticks: [], start: 0, end: 0, width: 0, height: AXIS_HEIGHT };

  const { start, end } = domain;
  const width = ((end - start) / DAY) * pxPerDay;
  const xOf = (time: number) => ((time - start) / DAY) * pxPerDay;

  // Mark area encodes the amount for USDT and USDD. TRX is a different unit, so it gets the smallest mark.
  const largest = Math.max(1, ...transfers.filter((t) => t.token !== 'TRX').map((t) => Number(t.amount)));
  const radiusOf = (transfer: Transfer) =>
    transfer.token === 'TRX' ? MIN_RADIUS : MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * Math.sqrt(Number(transfer.amount) / largest);

  const byRow = new Map<string, { transfer: Transfer; x: number; r: number; dy: number }[]>();
  transfers
    .map((transfer, i) => ({ transfer, time: times[i] }))
    .filter((item) => !Number.isNaN(item.time))
    .sort((a, b) => a.time - b.time || a.transfer.id.localeCompare(b.transfer.id))
    .forEach(({ transfer, time }) => {
      const row = TIMELINE_ROWS.find((spec) => spec.match(transfer))!.id;
      const placed = byRow.get(row) ?? [];
      byRow.set(row, placed);
      const x = xOf(time);
      const r = radiusOf(transfer);
      // Only marks close in time can collide. Try the row's centre line first, then just above, just below, and so on.
      const near = placed.filter((other) => Math.abs(other.x - x) < r + other.r + GAP);
      const free = (dy: number) => near.every((other) => Math.hypot(other.x - x, other.dy - dy) >= r + other.r + GAP);
      let dy = 0;
      for (let step = 1; !free(dy); step += 1) dy = (step % 2 ? -1 : 1) * Math.ceil(step / 2) * 2;
      placed.push({ transfer, x, r, dy });
    });

  const rows: TimelineRow[] = [];
  const marks: TimelineMark[] = [];
  let top = AXIS_HEIGHT;
  for (const id of DISPLAY_ORDER) {
    const placed = byRow.get(id);
    if (!placed?.length) continue;
    const up = Math.max(...placed.map((mark) => mark.r - mark.dy));
    const down = Math.max(...placed.map((mark) => mark.r + mark.dy));
    const height = Math.max(MIN_ROW_HEIGHT, ROW_HEADROOM + up + down + ROW_FOOTROOM);
    // Centre the marks in the space under the label band.
    const centre = top + ROW_HEADROOM + (height - ROW_HEADROOM - ROW_FOOTROOM - up - down) / 2 + up;
    rows.push({ id, label: TIMELINE_ROWS.find((spec) => spec.id === id)!.label, top, height, count: placed.length });
    for (const mark of placed) marks.push({ transfer: mark.transfer, row: id, x: mark.x, y: centre + mark.dy, r: mark.r, tone: toneOf(mark.transfer) });
    top += height;
  }

  const ticks: TimelineTick[] = [];
  const step = hourStep(pxPerDay);
  for (let day = start; day <= end; day += DAY) {
    const date = new Date(day);
    const dayLabel = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
    ticks.push({ x: xOf(day), label: dayLabel, day: true });
    if (!step || day === end) continue;
    for (let hour = step; hour < 24; hour += step) {
      const clock = `${String(hour).padStart(2, '0')}:00`;
      ticks.push({ x: xOf(day + hour * HOUR), label: pxPerDay >= DATE_ON_HOURS_FROM ? `${dayLabel} ${clock}` : clock, day: false });
    }
  }

  return { rows, marks, ticks, start, end, width, height: top };
}

/** Groups a row's marks that sit close together, for labelling a burst once. */
export function clusterMarks(marks: TimelineMark[], maxGap = 14): TimelineMark[][] {
  const clusters: TimelineMark[][] = [];
  for (const mark of [...marks].sort((a, b) => a.x - b.x)) {
    const last = clusters[clusters.length - 1];
    if (last && mark.x - Math.max(...last.map((other) => other.x)) <= maxGap) last.push(mark);
    else clusters.push([mark]);
  }
  return clusters;
}
