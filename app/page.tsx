import TraceApp from '@/components/TraceApp';
import savedBridge from '@/data/bridge.json';
import savedFixedFloat from '@/data/fixedfloat.json';
import savedSnapshot from '@/data/snapshot.json';
import savedTrace from '@/data/trace.json';
import type { BridgeData, FixedFloatData, Snapshot, Trace } from '@/lib/types';

export default function Page() {
  // The saved files render straight away. "Check wallets now" then reads the chain live.
  return (
    <TraceApp
      trace={savedTrace as unknown as Trace}
      snapshot={savedSnapshot as unknown as Snapshot}
      fixedFloat={savedFixedFloat as unknown as FixedFloatData}
      bridge={savedBridge as unknown as BridgeData}
    />
  );
}
