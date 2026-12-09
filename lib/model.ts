// lib/model.ts: the token launch radar's model. Node standard library only,
// erasable TypeScript syntax only (no enums, no namespaces, no parameter
// properties), so Node 22+ runs it as-is.
//
// The board ranks every protocol in the snapshot that records no token (both
// gecko_id and symbol null) by an implied launch value built only from the
// snapshot's own figures:
//
//   implied = TVL x category multiple x growth factor x age factor x breadth factor
//
// - category multiple: the median market-cap/TVL ratio of the snapshot's
//   tokenized protocols in the same category, shrunk toward the global median
//   when a category has few tokenized peers. A protocol is priced the way the
//   market already prices its launched competitors.
// - growth factor: the 7-day TVL change, clamped, so a hot week lifts the
//   comp a little and a bad week discounts it.
// - age factor: log-scaled time tracked without a token; a protocol that has
//   held real TVL for years without launching is a bigger eventual launch.
// - breadth factor: one step per extra chain, capped; distribution across
//   chains is what a launch has to reward.
//
// Everything is a pure function of the snapshot bytes: same input, same board,
// byte for byte.

export type Protocol = {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl: number;
  ch7: number | null;
  listed: number | null; // epoch seconds, from the snapshot's listed_at (null when the snapshot records none)
  gecko: string | null;
  symbol: string | null;
  mcap: number | null;
};

export type Snapshot = {
  asOf: string;
  floor: number;
  watchlist: Set<string>; // the snapshot's own watchlist, as a slug set
  protocols: Protocol[];
};

export type Row = {
  slug: string;
  name: string;
  rank: number;
  implied: number;
  steps: string[];
  tvl: number;
  ch7: number | null;
  cat: string;
  chains: string[];
  watch: boolean;
  days: number | null;
  base: number;
  mult: number;
  gf: number;
  af: number;
  bf: number;
  peers: number;
  listedISO: string;
};

export type Radar = {
  asOf: string;
  floor: number;
  rows: Row[];
  scanned: number;
  tokenized: number;
  globalMultiple: number;
};

// ---------------------------------------------------------------- snapshot

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as {
    as_of: string;
    floor_usd: number;
    watchlist: string[];
    protocols: Record<string, unknown>[];
  };
  const protocols: Protocol[] = raw.protocols.map((p) => ({
    slug: String(p.slug),
    name: String(p.name),
    category: String(p.category),
    chains: (p.chains as string[]).map(String),
    tvl: Number(p.tvl_usd),
    ch7: p.change_7d === null || p.change_7d === undefined ? null : Number(p.change_7d),
    listed:
      p.listed_at === null || p.listed_at === undefined
        ? null
        : typeof p.listed_at === 'number'
          ? p.listed_at
          : Math.floor(Date.parse(String(p.listed_at) + 'T00:00:00Z') / 1000),
    gecko: (p.gecko_id as string | null) ?? null,
    symbol: (p.symbol as string | null) ?? null,
    mcap: p.mcap_usd === null || p.mcap_usd === undefined ? null : Number(p.mcap_usd),
  }));
  return {
    asOf: String(raw.as_of),
    floor: Number(raw.floor_usd),
    watchlist: new Set((raw.watchlist ?? []).map(String)),
    protocols,
  };
}

function isPreToken(p: Protocol): boolean {
  return p.gecko === null && p.symbol === null;
}

function isWatchlist(p: Protocol, snap: Snapshot): boolean {
  // The snapshot ships its own watchlist (the protocols at or above the floor
  // with no token recorded, wrapped/staked/bridged products aside); the board
  // flags exactly those slugs rather than re-deriving the house rule.
  return snap.watchlist.has(p.slug);
}

// ---------------------------------------------------------------- the model

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

// The category multiple table: for each category, the median mcap/TVL of the
// snapshot's tokenized protocols in it, shrunk toward the global median with
// a prior worth three peers, so a category with one lucky peer does not set
// its own price. Peer ratios are first winsorized at the global 90th
// percentile: a single tokenized micro-cap trading at hundreds of times its
// TVL must not price an entire category. Returns each multiple with the peer
// count behind it.
function categoryMultiples(snap: Snapshot): { table: Map<string, { mult: number; peers: number }>; global: number } {
  const raw: { cat: string; r: number }[] = [];
  for (const p of snap.protocols) {
    if (p.mcap !== null && p.mcap > 0 && p.tvl > 0) raw.push({ cat: p.category, r: p.mcap / p.tvl });
  }
  const sorted = raw.map((x) => x.r).sort((a, b) => a - b);
  const cap = sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.ceil(0.9 * sorted.length) - 1)] : 1;
  const ratios: number[] = [];
  const byCat = new Map<string, number[]>();
  for (const x of raw) {
    const r = Math.min(x.r, cap);
    ratios.push(r);
    const arr = byCat.get(x.cat) ?? [];
    arr.push(r);
    byCat.set(x.cat, arr);
  }
  const global = ratios.length > 0 ? median(ratios) : 1;
  const table = new Map<string, { mult: number; peers: number }>();
  for (const [cat, arr] of byCat) {
    const med = median(arr);
    const mult = (arr.length * med + 3 * global) / (arr.length + 3);
    table.set(cat, { mult, peers: arr.length });
  }
  return { table, global };
}

const DAY = 86400;

function score(p: Protocol, asOfSec: number, mult: number): { implied: number; gf: number; af: number; bf: number; days: number | null } {
  const gf = clamp(1 + clamp(p.ch7 ?? 0, -40, 40) * 0.008, 0.72, 1.32);
  // No listing date recorded: the age factor stays neutral rather than
  // inventing an age the snapshot does not give.
  const days = p.listed === null ? null : Math.max(0, Math.floor((asOfSec - p.listed) / DAY));
  const af = days === null ? 1 : Math.min(1.45, 1 + 0.35 * Math.log10(1 + days / 365));
  const bf = 1 + 0.04 * Math.min(Math.max(p.chains.length - 1, 0), 8);
  const implied = Math.max(1000, Math.round(p.tvl * mult * gf * af * bf));
  return { implied, gf, af, bf, days };
}

// ---------------------------------------------------------------- farm plans

const GAS: Record<string, string> = {
  Ethereum: 'about $2-8 in gas per transaction',
  Arbitrum: 'about $0.10-0.40 in gas per transaction',
  Base: 'about $0.02-0.15 in gas per transaction',
  Optimism: 'about $0.05-0.30 in gas per transaction',
  Solana: 'under $0.05 in fees per transaction',
  BSC: 'about $0.10-0.30 in gas per transaction',
  Polygon: 'about $0.01-0.05 in gas per transaction',
  Avalanche: 'about $0.10-0.40 in gas per transaction',
};

function gas(chain: string): string {
  return GAS[chain] ?? 'well under $1 in gas per transaction';
}

function money(x: number): string {
  if (x >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
  if (x >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
  return '$' + Math.round(x).toLocaleString('en-US');
}

type Ctx = { name: string; cat: string; chains: string[]; tvl: number };

function c0(ctx: Ctx): string {
  return ctx.chains[0] ?? 'its main chain';
}

function secondChainStep(ctx: Ctx): string {
  if (ctx.chains.length < 2) {
    return `Stay active on ${c0(ctx)} over months, not days: repeat the core action weekly so your history reads as a real user, not a one-off visit. Cost: ${gas(c0(ctx))} per session, roughly 20 minutes a week.`;
  }
  const c1 = ctx.chains[1];
  return `Repeat the same activity on ${c1}, ${ctx.name}'s second chain: multi-chain users are the cohort most past launches rewarded separately. Cost: one bridge or exchange withdrawal to fund the wallet ($1-10) plus ${gas(c1)}.`;
}

function recordStep(ctx: Ctx): string {
  return `Keep a record from day one: the wallet address you use, your first-use date, and rough volume or balance history with ${ctx.name}. If a token or points program is announced, eligibility has historically been checked against exactly this history. Cost: nothing but five minutes to note it down.`;
}

function watchStep(ctx: Ctx): string {
  return `Watch for the announcement, not the rumour: launches from protocols of ${ctx.name}'s size (${money(ctx.tvl)} in TVL) usually open a claim or conversion window measured in days, and unclaimed allocations are not re-issued. Cost: one check of the official account a week, two minutes.`;
}

function planFor(ctx: Ctx): string[] {
  const n = ctx.name;
  const g0 = gas(c0(ctx));
  const cat = ctx.cat;
  let steps: string[];
  if (cat === 'Dexs') {
    steps = [
      `Route the swaps you already make through ${n} on ${c0(ctx)} instead of your usual venue: two or three real swaps a week for 8-12 weeks builds the user history launches are measured against. Cost: the swap fee you would pay anyway, plus ${g0}.`,
      `Add $200-500 of liquidity to one of ${n}'s main pools and leave it for at least three months; LP balances at snapshot dates are a standard eligibility signal. Cost: ${g0} to deposit and withdraw, plus real impermanent-loss risk on the pair.`,
      secondChainStep(ctx),
      `Use the smaller features once each: a limit order, a different pair, the analytics page while signed in. Breadth of features used is cheap to record and has decided tiers in past distributions. Cost: ${g0} per extra action, under an hour in total.`,
      recordStep(ctx),
      watchStep(ctx),
    ];
  } else if (cat === 'Lending') {
    steps = [
      `Supply $200-1,000 of a major stablecoin or ETH on ${n} (${c0(ctx)}) and keep the position open for three months or more; supplied balance over time is the metric lending launches have used. Cost: ${g0} to supply and withdraw, plus smart-contract risk.`,
      `Borrow a small amount against the position once - even $50 repaid in full - so the wallet shows both sides of the market, then keep borrowing only what you actually need. Cost: a few dollars of interest at market rates plus ${g0}.`,
      secondChainStep(ctx),
      `Do not chase rate spikes by hopping in and out weekly: a steady position held through rate cycles is the history that reads as a real user. Cost: the yield difference versus the best farm elsewhere, by design.`,
      recordStep(ctx),
      watchStep(ctx),
    ];
  } else if (cat === 'Liquid Staking' || cat === 'Staking Pool' || cat === 'Liquid Restaking' || cat === 'Restaked BTC') {
    steps = [
      `Stake a modest amount you can leave untouched - $200-1,000 of the chain's native asset - through ${n} on ${c0(ctx)} and hold the receipt token for at least three months. Cost: ${g0}, plus the staking yield is paid as usual.`,
      `Use the receipt token once in a mainstream way (as collateral or in a large liquidity pool) rather than looping it through farms: one genuine integration use is worth more than leverage. Cost: ${g0} per move.`,
      `Top up in at least three separate months instead of one lump sum; repeated staking across time is the pattern points programs in this category have paid for. Cost: ${g0} per top-up.`,
      secondChainStep(ctx),
      recordStep(ctx),
      watchStep(ctx),
    ];
  } else if (cat === 'Bridge' || cat === 'Canonical Bridge' || cat === 'Cross Chain') {
    steps = [
      `Move funds you genuinely need on the other side through ${n}: four to six real transfers of $100+ over two to three months, varied routes where the bridge supports them. Cost: the bridge fee (usually 0.05-0.3%) plus ${g0} per transfer.`,
      `Bridge in both directions at least once; one-way traffic reads as an exit, round trips read as a user. Cost: the return transfer's fee and gas, same scale as the way out.`,
      `Vary the asset once (a stablecoin and the native asset, not only one) and keep each transfer a size you would move anyway - volume tiers have mattered in bridge launches. Cost: no extra spend beyond normal transfer fees.`,
      recordStep(ctx),
      watchStep(ctx),
    ];
  } else if (cat === 'Derivatives') {
    steps = [
      `Trade small on ${n} (${c0(ctx)}): open and close two or three modest positions a week for two months, sized so a total loss would not matter ($100-300 margin). Cost: trading fees of roughly 0.05-0.1% per side plus ${g0}, and real trading risk.`,
      `Post collateral and leave it through a full funding cycle instead of depositing per trade; standing collateral and open-interest history are the signals perp launches have weighted. Cost: the opportunity cost of idle collateral.`,
      `Try the second product surface once (options, a different market, or the vault) so the wallet is not single-feature. Cost: one small trade's fees, under an hour to learn the interface.`,
      secondChainStep(ctx),
      recordStep(ctx),
      watchStep(ctx),
    ];
  } else if (cat === 'CEX') {
    steps = [
      `Complete ${n}'s full account verification and make it an exchange you actually use: route your normal spot trades there for two to three months rather than opening the account and leaving it empty. Cost: the usual trading fees, no extra spend.`,
      `Hold a modest stable balance ($200+) on the exchange across at least two monthly snapshots; balance-holding is the simplest signal an exchange launch can use. Cost: exchange custody risk, which is the real price - keep the amount modest for that reason.`,
      `Use one product beyond spot (earn, convert, or a card/payment feature where offered) so the account shows breadth. Cost: an hour of setup, fees as published.`,
      recordStep(ctx),
      watchStep(ctx),
    ];
  } else if (cat === 'CDP') {
    steps = [
      `Open a small vault on ${n} (${c0(ctx)}): deposit collateral you already hold and mint $100-300 of the stablecoin, keeping the collateral ratio comfortably above liquidation. Cost: ${g0} to open and close, plus stability fees at the published rate.`,
      `Hold the position through at least one full quarter, topping up collateral if the ratio drifts; duration of open vaults is the natural metric for this category. Cost: monitoring time, minutes a week.`,
      `Use the minted stablecoin once inside the ecosystem (a swap or a deposit) so the wallet shows the full cycle, then repay in full at least once. Cost: ${g0} per action.`,
      secondChainStep(ctx),
      recordStep(ctx),
      watchStep(ctx),
    ];
  } else if (cat === 'Yield' || cat === 'Yield Aggregator' || cat === 'Risk Curators' || cat === 'Onchain Capital Allocator' || cat === 'Basis Trading') {
    steps = [
      `Deposit $200-1,000 into one of ${n}'s established vaults or curated markets on ${c0(ctx)} and leave it for a full quarter; time-weighted balance is the metric this category's launches have used. Cost: ${g0} to deposit and withdraw, plus the vault's stated risks.`,
      `Spread a second, smaller deposit into a different vault or curator strategy on ${n} rather than concentrating everything in the highest APY; breadth across strategies is easy to verify on-chain. Cost: ${g0} for the extra deposit.`,
      `Reinvest or restake the yield once instead of withdrawing it immediately - compounding history separates users from tourists. Cost: ${g0}, a few minutes.`,
      secondChainStep(ctx),
      recordStep(ctx),
      watchStep(ctx),
    ];
  } else if (cat === 'RWA' || cat === 'RWA Lending') {
    steps = [
      `Complete ${n}'s onboarding and eligibility checks early, before any token exists: for real-world-asset protocols the verified-user list is usually the distribution list. Cost: an hour of paperwork, no spend.`,
      `Make one real investment or deposit at the smallest size the platform allows and hold it to term; completed cycles, not account age alone, are what this category can verify. Cost: the minimum ticket, with the illiquidity that implies.`,
      `Keep every document the platform issues (statements, confirmations) with your wallet record: if a token conversion is offered, proving an early completed position quickly is the whole game. Cost: five minutes of filing.`,
      recordStep(ctx),
      watchStep(ctx),
    ];
  } else {
    steps = [
      `Use ${n}'s core product on ${c0(ctx)} the way it is meant to be used, weekly, for at least two to three months: sustained real usage is the one signal every launch in this space has measured. Cost: ${g0} per session.`,
      `Commit a modest amount you can leave in place ($200-1,000 of balance, stake, or position) and hold it through at least one full quarter rather than dipping in and out. Cost: the position's normal risks, plus ${g0} to enter and exit.`,
      secondChainStep(ctx),
      recordStep(ctx),
      watchStep(ctx),
    ];
  }
  return steps.map((s) => (s.length > 600 ? s.slice(0, 597) + '...' : s));
}

// ---------------------------------------------------------------- the board

export function buildRadar(snap: Snapshot): Radar {
  const { table, global } = categoryMultiples(snap);
  const asOfSec = Math.floor(Date.parse(snap.asOf + 'T00:00:00Z') / 1000);
  const pre = snap.protocols.filter(isPreToken);
  const rows: Row[] = pre.map((p) => {
    const entry = table.get(p.category) ?? { mult: global, peers: 0 };
    const s = score(p, asOfSec, entry.mult);
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied: s.implied,
      steps: planFor({ name: p.name, cat: p.category, chains: p.chains, tvl: p.tvl }),
      tvl: p.tvl,
      ch7: p.ch7,
      cat: p.category,
      chains: p.chains,
      watch: isWatchlist(p, snap),
      days: s.days,
      base: Math.round(p.tvl * entry.mult),
      mult: entry.mult,
      gf: s.gf,
      af: s.af,
      bf: s.bf,
      peers: entry.peers,
      listedISO: p.listed === null ? 'not recorded' : new Date(p.listed * 1000).toISOString().slice(0, 10),
    };
  });
  rows.sort((a, b) => b.implied - a.implied || b.tvl - a.tvl || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  return {
    asOf: snap.asOf,
    floor: snap.floor,
    rows,
    scanned: snap.protocols.length,
    tokenized: snap.protocols.length - pre.length,
    globalMultiple: global,
  };
}

// The board file's rows, in the deliverable's shape.
export function boardRows(radar: Radar): { slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[] }[] {
  return radar.rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied,
    farm_steps: r.steps,
  }));
}

// The dashboard's data, written beside the page as data.js. Field names are
// kept short on purpose: this file is the one big payload the page loads.
export function dataScript(radar: Radar): string {
  const data = {
    meta: {
      as_of: radar.asOf,
      floor: radar.floor,
      scanned: radar.scanned,
      pretoken: radar.rows.length,
      watchlist: radar.rows.filter((r) => r.watch).length,
      tokenized: radar.tokenized,
      global_multiple: Math.round(radar.globalMultiple * 1000) / 1000,
    },
    rows: radar.rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      rank: r.rank,
      cat: r.cat,
      chains: r.chains,
      tvl: Math.round(r.tvl),
      ch7: r.ch7,
      implied: r.implied,
      mult: Math.round((r.implied / r.tvl) * 1000) / 1000,
      watch: r.watch,
      days: r.days,
      listed: r.listedISO,
      base: r.base,
      catmult: Math.round(r.mult * 1000) / 1000,
      peers: r.peers,
      gf: Math.round(r.gf * 1000) / 1000,
      af: Math.round(r.af * 1000) / 1000,
      bf: Math.round(r.bf * 1000) / 1000,
      steps: r.steps,
    })),
  };
  return 'window.RADAR = ' + JSON.stringify(data) + ';\n';
}

// The board's own gate, restated from the bounty rules: returns a string
// describing the first problem, or null when the board is clean.
export function boardIssue(rows: { slug: string; rank: number; implied_value_usd: number; farm_steps: string[] }[], snap: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100..4000`;
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i].rank !== i + 1) return `ranks are not exactly 1..N (rank ${byRank[i].rank} at position ${i + 1})`;
    if (i > 0 && byRank[i].implied_value_usd > byRank[i - 1].implied_value_usd) {
      return `implied value rises at rank ${byRank[i].rank}`;
    }
  }
  const covered = new Set(rows.map((r) => r.slug));
  for (const slug of snap.watchlist) {
    if (!covered.has(slug)) return `watchlist protocol ${slug} is not on the board`;
  }
  for (const r of rows) {
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug}: implied value is not a positive whole number`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug}: ${r.farm_steps.length} farm steps, outside 3..12`;
    for (const s of r.farm_steps) {
      if (s.length < 20 || s.length > 600) return `${r.slug}: a farm step of ${s.length} characters, outside 20..600`;
    }
  }
  return null;
}
