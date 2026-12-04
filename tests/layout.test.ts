import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutGraph } from '../lib/layout';

const options = { columnWidth: 200, rowHeight: 30 };

test('every flow points right and senders sit next to what they feed', () => {
  const edges = [
    { from: 'victim', to: 'collector' },
    { from: 'collector', to: 'pool' },
    { from: 'other', to: 'pool' },
    { from: 'pool', to: 'payer' },
    { from: 'payer', to: 'exchange' },
    { from: 'late', to: 'exchange' },
  ];
  const ids = [...new Set(edges.flatMap((edge) => [edge.from, edge.to]))];
  const { nodes, ranks } = layoutGraph(ids, edges, options);
  for (const edge of edges) assert.ok(nodes.get(edge.from)!.x < nodes.get(edge.to)!.x, `${edge.from} -> ${edge.to}`);
  assert.equal(ranks, 5);
  assert.equal(nodes.get('late')!.rank, nodes.get('exchange')!.rank - 1);
  assert.equal(nodes.get('other')!.rank, nodes.get('pool')!.rank - 1);
});

test('nodes in a column never sit closer than one row', () => {
  const edges = Array.from({ length: 12 }, (_, i) => ({ from: `c${i}`, to: i % 2 ? 'poolA' : 'poolB' }));
  edges.push({ from: 'poolA', to: 'exit' }, { from: 'poolB', to: 'exit' });
  const ids = [...new Set(edges.flatMap((edge) => [edge.from, edge.to]))];
  const { nodes } = layoutGraph(ids, edges, options);
  const columns = new Map<number, number[]>();
  for (const node of nodes.values()) columns.set(node.rank, [...(columns.get(node.rank) ?? []), node.y]);
  for (const ys of columns.values()) {
    ys.sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i += 1) assert.ok(ys[i] - ys[i - 1] >= options.rowHeight - 1e-6);
  }
  assert.ok([...nodes.values()].every((node) => node.y >= 0));
});

test('a loop of transfers does not hang the layout', () => {
  const edges = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'c', to: 'a' },
    { from: 'c', to: 'd' },
  ];
  const { nodes } = layoutGraph(['a', 'b', 'c', 'd'], edges, options);
  assert.equal(nodes.size, 4);
  assert.ok(nodes.get('a')!.x < nodes.get('b')!.x && nodes.get('b')!.x < nodes.get('c')!.x && nodes.get('c')!.x < nodes.get('d')!.x);
});

test('an empty graph lays out to nothing', () => {
  const result = layoutGraph([], [], options);
  assert.equal(result.nodes.size, 0);
  assert.equal(result.height, 0);
});
