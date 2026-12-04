/**
 * A small left-to-right layered layout for the flow graph.
 *
 * 1. Rank: each node sits one column right of its furthest-left sender.
 * 2. Order: nodes in a column are sorted to keep arrows from crossing.
 * 3. Place: nodes line up with their neighbours while keeping a minimum gap.
 *
 * Pure functions, no DOM, so the same code runs on the server and in tests.
 */

export interface LayoutEdge {
  from: string;
  to: string;
}

export interface LayoutOptions {
  columnWidth: number;
  rowHeight: number;
}

export interface LayoutResult {
  /** Column and pixel position of every node. */
  nodes: Map<string, { rank: number; x: number; y: number }>;
  ranks: number;
  width: number;
  height: number;
}

/** Finds edges that close a cycle so ranking can ignore them. */
function backEdges(ids: string[], out: Map<string, string[]>): Set<string> {
  const state = new Map<string, 0 | 1 | 2>();
  const back = new Set<string>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const next of out.get(id) ?? []) {
      const seen = state.get(next) ?? 0;
      if (seen === 1) back.add(`${id}>${next}`);
      else if (seen === 0) visit(next);
    }
    state.set(id, 2);
  };
  for (const id of ids) if (!state.get(id)) visit(id);
  return back;
}

/** Keeps `gap` between neighbours while moving each as little as possible from where it wants to be. */
function separate(wanted: number[], gap: number): number[] {
  // Pool-adjacent-violators on the positions with the required gaps taken out.
  const blocks: { sum: number; count: number }[] = [];
  wanted.forEach((value, i) => {
    blocks.push({ sum: value - i * gap, count: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      const before = blocks[blocks.length - 2];
      if (before.sum / before.count <= last.sum / last.count) break;
      before.sum += last.sum;
      before.count += last.count;
      blocks.pop();
    }
  });
  const placed: number[] = [];
  for (const block of blocks) {
    for (let k = 0; k < block.count; k += 1) placed.push(block.sum / block.count + placed.length * gap);
  }
  return placed;
}

export function layoutGraph(ids: string[], edges: LayoutEdge[], options: LayoutOptions): LayoutResult {
  const { columnWidth, rowHeight } = options;
  const idSet = new Set(ids);
  const out = new Map<string, string[]>();
  const into = new Map<string, string[]>();
  for (const id of ids) {
    out.set(id, []);
    into.set(id, []);
  }
  const seenPairs = new Set<string>();
  for (const { from, to } of edges) {
    if (from === to || !idSet.has(from) || !idSet.has(to) || seenPairs.has(`${from}>${to}`)) continue;
    seenPairs.add(`${from}>${to}`);
    out.get(from)!.push(to);
    into.get(to)!.push(from);
  }

  // 1. Rank by longest path, ignoring edges that would close a loop.
  const back = backEdges(ids, out);
  const forwardOut = (id: string) => out.get(id)!.filter((next) => !back.has(`${id}>${next}`));
  const forwardIn = (id: string) => into.get(id)!.filter((prev) => !back.has(`${prev}>${id}`));
  const rank = new Map<string, number>();
  const pending = new Map(ids.map((id) => [id, forwardIn(id).length]));
  const ready = ids.filter((id) => pending.get(id) === 0);
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    rank.set(id, Math.max(0, ...forwardIn(id).map((prev) => (rank.get(prev) ?? 0) + 1)));
    for (const next of forwardOut(id)) {
      pending.set(next, pending.get(next)! - 1);
      if (pending.get(next) === 0) ready.push(next);
    }
  }
  // Pull each node as far right as its receivers allow, so senders sit next to what they feed.
  for (const id of [...order].reverse()) {
    const receivers = forwardOut(id);
    if (receivers.length) rank.set(id, Math.min(...receivers.map((next) => rank.get(next)!)) - 1);
  }
  const lowest = Math.min(...ids.map((id) => rank.get(id) ?? 0));
  for (const id of ids) rank.set(id, (rank.get(id) ?? 0) - lowest);
  const ranks = Math.max(0, ...ids.map((id) => rank.get(id)!)) + 1;

  // 2. Order within columns: sweep back and forth, sorting by the average position of neighbours.
  const columns: string[][] = Array.from({ length: ranks }, () => []);
  for (const id of ids) columns[rank.get(id)!].push(id);
  const position = new Map<string, number>();
  const index = () => columns.forEach((column) => column.forEach((id, i) => position.set(id, i)));
  index();
  const neighbours = (id: string, side: 'left' | 'right') =>
    [...into.get(id)!, ...out.get(id)!].filter((other) => (side === 'left' ? rank.get(other)! < rank.get(id)! : rank.get(other)! > rank.get(id)!));
  for (let sweep = 0; sweep < 12; sweep += 1) {
    const side = sweep % 2 === 0 ? 'left' : 'right';
    const sequence = side === 'left' ? columns : [...columns].reverse();
    for (const column of sequence) {
      const score = new Map(
        column.map((id) => {
          const near = neighbours(id, side);
          const mean = near.length ? near.reduce((total, other) => total + position.get(other)! / columns[rank.get(other)!].length, 0) / near.length : -1;
          return [id, mean];
        }),
      );
      // Nodes with no neighbour on this side keep their place relative to the node before them.
      let carried = 0;
      for (const id of column) {
        if (score.get(id) === -1) score.set(id, carried);
        else carried = score.get(id)!;
      }
      const before = new Map(column.map((id, i) => [id, i]));
      column.sort((a, b) => score.get(a)! - score.get(b)! || before.get(a)! - before.get(b)!);
      index();
    }
  }

  // 3. Vertical positions: start evenly spaced, then pull towards neighbours.
  const y = new Map<string, number>();
  const tallest = Math.max(1, ...columns.map((column) => column.length));
  for (const column of columns) {
    const offset = ((tallest - column.length) * rowHeight) / 2;
    column.forEach((id, i) => y.set(id, offset + i * rowHeight));
  }
  for (let pass = 0; pass < 24; pass += 1) {
    const sequence = pass % 2 === 0 ? columns : [...columns].reverse();
    for (const column of sequence) {
      const wanted = column.map((id) => {
        const near = [...into.get(id)!, ...out.get(id)!];
        return near.length ? near.reduce((total, other) => total + y.get(other)!, 0) / near.length : y.get(id)!;
      });
      separate(wanted, rowHeight).forEach((value, i) => y.set(column[i], value));
    }
  }
  const top = Math.min(0, ...ids.map((id) => y.get(id)!));
  const nodes = new Map<string, { rank: number; x: number; y: number }>();
  for (const id of ids) nodes.set(id, { rank: rank.get(id)!, x: rank.get(id)! * columnWidth, y: y.get(id)! - top });
  const height = Math.max(0, ...[...nodes.values()].map((node) => node.y));
  return { nodes, ranks, width: (ranks - 1) * columnWidth, height };
}
