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

test('nodes asked to the top take the top row, and what feeds them gathers under it', () => {
  // Two pools with six collectors each. Left alone, the chain through pool B sits below pool A's.
  const edges = [
    ...Array.from({ length: 6 }, (_, i) => ({ from: `a${i}`, to: 'poolA' })),
    ...Array.from({ length: 6 }, (_, i) => ({ from: `b${i}`, to: 'poolB' })),
    { from: 'poolA', to: 'payerA' },
    { from: 'poolB', to: 'payerB' },
    { from: 'payerA', to: 'exchange' },
    { from: 'payerB', to: 'exchange' },
  ];
  const ids = [...new Set(edges.flatMap((edge) => [edge.from, edge.to]))];
  const path = ['b3', 'poolB', 'payerB', 'exchange'];
  const plain = layoutGraph(ids, edges, options);
  assert.ok(path.some((id) => plain.nodes.get(id)!.y > 0), 'left alone, the path is not on the top row');

  const { nodes } = layoutGraph(ids, edges, { ...options, topRow: path });
  for (const id of path) assert.equal(nodes.get(id)!.y, 0, id);
  for (const [id, node] of nodes) {
    if (!path.includes(id)) assert.ok(node.y >= options.rowHeight, `${id} shares the top row`);
  }
  // The columns stay as they were, and so does the spacing within them.
  for (const id of ids) assert.equal(nodes.get(id)!.rank, plain.nodes.get(id)!.rank, id);
  const columns = new Map<number, number[]>();
  for (const node of nodes.values()) columns.set(node.rank, [...(columns.get(node.rank) ?? []), node.y]);
  for (const ys of columns.values()) {
    ys.sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i += 1) assert.ok(ys[i] - ys[i - 1] >= options.rowHeight - 1e-6);
  }
  // The other collectors of pool B come before every collector of pool A.
  const lowestB = Math.max(...[0, 1, 2, 4, 5].map((i) => nodes.get(`b${i}`)!.y));
  const highestA = Math.min(...[0, 1, 2, 3, 4, 5].map((i) => nodes.get(`a${i}`)!.y));
  assert.ok(lowestB < highestA);
});

test('two nodes asked to the top in one column take the first two rows, in the order asked', () => {
  const edges = [
    { from: 'x', to: 'pool' },
    { from: 'y', to: 'pool' },
    { from: 'z', to: 'pool' },
    { from: 'pool', to: 'exit' },
  ];
  const { nodes } = layoutGraph(['x', 'y', 'z', 'pool', 'exit'], edges, { ...options, topRow: ['z', 'x', 'pool'] });
  assert.deepEqual(['z', 'x', 'pool'].map((id) => nodes.get(id)!.y), [0, 30, 0]);
  assert.ok(nodes.get('y')!.y >= 60);
  assert.equal(nodes.get('exit')!.y, 30, 'the top row is kept free in a column that has none of them');
});

test('asking for nothing, or for a node the graph does not have, changes nothing', () => {
  const edges = Array.from({ length: 12 }, (_, i) => ({ from: `c${i}`, to: i % 2 ? 'poolA' : 'poolB' }));
  edges.push({ from: 'poolA', to: 'exit' }, { from: 'poolB', to: 'exit' });
  const ids = [...new Set(edges.flatMap((edge) => [edge.from, edge.to]))];
  const plain = layoutGraph(ids, edges, options);
  assert.deepEqual(layoutGraph(ids, edges, { ...options, topRow: [] }), plain);
  assert.deepEqual(layoutGraph(ids, edges, { ...options, topRow: ['nobody'] }), plain);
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
