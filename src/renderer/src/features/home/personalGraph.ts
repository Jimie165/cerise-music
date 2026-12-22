/**
 * Local Music Co-occurrence Graph & Personalized PageRank (PPR).
 * Inspired by X's GraphJet / SimClusters: builds a local multi-relational graph
 * connecting seed tracks/artists, external co-occurring playlists, and recalled candidates,
 * then runs power-iteration PPR from the user's interest seeds to surface high-consensus
 * community items while suppressing isolated 1-hop noise.
 */

export interface GraphEdgeInput {
  from: string;
  to: string;
  weight: number;
}

export interface PprResult {
  score: (node: string) => number;
  nodeCount: number;
  edgeCount: number;
}

interface Neighbor {
  to: number;
  weight: number;
}

export function runPersonalizedPageRank(
  edges: readonly GraphEdgeInput[],
  seeds: ReadonlyMap<string, number>,
  options: { alpha?: number; iterations?: number } = {},
): PprResult {
  const alpha = options.alpha ?? 0.25;
  const iterations = options.iterations ?? 12;

  const idOf = new Map<string, number>();
  const getId = (key: string) => {
    let id = idOf.get(key);
    if (id === undefined) {
      id = idOf.size;
      idOf.set(key, id);
    }
    return id;
  };

  // Deduplicate and merge parallel undirected edges.
  const adjMap: Map<number, number>[] = [];
  const addDirected = (u: number, v: number, w: number) => {
    while (adjMap.length <= u) adjMap.push(new Map());
    const row = adjMap[u];
    row.set(v, (row.get(v) ?? 0) + w);
  };

  let edgeCount = 0;
  for (const edge of edges) {
    if (!edge.from || !edge.to || edge.from === edge.to || edge.weight <= 0) continue;
    const u = getId(edge.from);
    const v = getId(edge.to);
    addDirected(u, v, edge.weight);
    addDirected(v, u, edge.weight);
    edgeCount++;
  }

  const n = idOf.size;
  if (n === 0 || seeds.size === 0) {
    return { score: () => 0, nodeCount: n, edgeCount };
  }

  // Build normalized teleport vector p from user seeds.
  const teleport = new Float64Array(n);
  let seedSum = 0;
  for (const [key, weight] of seeds) {
    if (weight <= 0) continue;
    const id = idOf.get(key);
    if (id === undefined) continue;
    teleport[id] += weight;
    seedSum += weight;
  }
  if (seedSum <= 0) {
    return { score: () => 0, nodeCount: n, edgeCount };
  }
  for (let i = 0; i < n; i++) teleport[i] /= seedSum;

  // Build compact transition lists.
  const adj: Neighbor[][] = Array.from({ length: n }, () => []);
  const deg = new Float64Array(n);
  for (let u = 0; u < n; u++) {
    const row = adjMap[u];
    if (!row) continue;
    let total = 0;
    for (const [v, w] of row) {
      adj[u].push({ to: v, weight: w });
      total += w;
    }
    deg[u] = total;
  }

  let rank = Float64Array.from(teleport);
  let next = new Float64Array(n);

  for (let iter = 0; iter < iterations; iter++) {
    next.fill(0);
    let danglingMass = 0;
    for (let u = 0; u < n; u++) {
      const r = rank[u];
      if (r === 0) continue;
      const d = deg[u];
      if (d <= 0) {
        danglingMass += r;
        continue;
      }
      const scale = ((1 - alpha) * r) / d;
      const neighbors = adj[u];
      for (let j = 0; j < neighbors.length; j++) {
        const nb = neighbors[j];
        next[nb.to] += scale * nb.weight;
      }
    }
    const restartScale = alpha + (1 - alpha) * danglingMass;
    for (let i = 0; i < n; i++) {
      next[i] += restartScale * teleport[i];
    }
    const tmp = rank;
    rank = next;
    next = tmp;
  }

  // Normalize non-seed rank mass onto a smooth [0, 3] log scale so it composes cleanly with other features.
  let maxNonSeed = 0;
  for (let i = 0; i < n; i++) {
    if (teleport[i] === 0 && rank[i] > maxNonSeed) maxNonSeed = rank[i];
  }
  const normBase = maxNonSeed > 1e-9 ? maxNonSeed : 1;

  return {
    nodeCount: n,
    edgeCount,
    score(node: string): number {
      const id = idOf.get(node);
      if (id === undefined) return 0;
      const raw = rank[id];
      if (raw <= 0) return 0;
      // Log-compressed relative PPR in [0, 3]
      return Math.min(3, (Math.log1p((raw / normBase) * 12) / Math.log1p(12)) * 3);
    },
  };
}

/**
 * Weighted Label Propagation on the local co-occurrence graph to partition the user's
 * listened & related artists into distinct taste communities.
 */
export function clusterTasteCommunities(
  edges: readonly GraphEdgeInput[],
  artistWeights: ReadonlyMap<string, number>,
  maxClusters = 4,
): string[][] {
  if (artistWeights.size === 0) return [];

  const idOf = new Map<string, number>();
  const keyOf: string[] = [];
  const getId = (key: string) => {
    let id = idOf.get(key);
    if (id === undefined) {
      id = keyOf.length;
      idOf.set(key, id);
      keyOf.push(key);
    }
    return id;
  };

  const adjMap: Map<number, number>[] = [];
  const addUndirected = (u: number, v: number, w: number) => {
    while (adjMap.length <= Math.max(u, v)) adjMap.push(new Map());
    adjMap[u].set(v, (adjMap[u].get(v) ?? 0) + w);
    adjMap[v].set(u, (adjMap[v].get(u) ?? 0) + w);
  };

  for (const edge of edges) {
    if (!edge.from || !edge.to || edge.from === edge.to || edge.weight <= 0) continue;
    addUndirected(getId(edge.from), getId(edge.to), edge.weight);
  }
  for (const artist of artistWeights.keys()) getId(`a:${artist}`);

  const n = keyOf.length;
  const nodeWeight = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const key = keyOf[i];
    if (key.startsWith('a:')) nodeWeight[i] = artistWeights.get(key.slice(2)) ?? 0;
  }

  // Deterministic update order: lower-weight nodes update first so core seed artists anchor clusters.
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => nodeWeight[a] - nodeWeight[b] || (adjMap[a]?.size ?? 0) - (adjMap[b]?.size ?? 0),
  );
  const label = Int32Array.from({ length: n }, (_, i) => i);

  for (let iter = 0; iter < 10; iter++) {
    let changed = false;
    for (const u of order) {
      const neighbors = adjMap[u];
      if (!neighbors || neighbors.size === 0) continue;
      const votes = new Map<number, number>();
      // Mild self-retention keeps distinct core artists from collapsing into one mega-cluster.
      if (nodeWeight[u] > 0) votes.set(label[u], nodeWeight[u] * 0.85);
      for (const [v, w] of neighbors) {
        const l = label[v];
        votes.set(l, (votes.get(l) ?? 0) + w * (1 + nodeWeight[v] * 0.25));
      }
      let bestLabel = label[u];
      let bestScore = -1;
      for (const [l, s] of votes) {
        if (s > bestScore || (s === bestScore && l < bestLabel)) {
          bestScore = s;
          bestLabel = l;
        }
      }
      if (bestLabel !== label[u]) {
        label[u] = bestLabel;
        changed = true;
      }
    }
    if (!changed) break;
  }

  const groups = new Map<number, { artists: string[]; totalWeight: number; coreCount: number }>();
  for (let i = 0; i < n; i++) {
    const key = keyOf[i];
    if (!key.startsWith('a:')) continue;
    const artistName = key.slice(2);
    const w = nodeWeight[i];
    const l = label[i];
    const g = groups.get(l) ?? { artists: [], totalWeight: 0, coreCount: 0 };
    g.artists.push(artistName);
    g.totalWeight += w;
    if (w > 0) g.coreCount += 1;
    groups.set(l, g);
  }

  return [...groups.values()]
    .filter((g) => g.coreCount > 0 && g.artists.length >= 2)
    .sort((a, b) => b.totalWeight - a.totalWeight || b.artists.length - a.artists.length)
    .slice(0, maxClusters)
    .map((g) =>
      g.artists.sort(
        (a, b) => (artistWeights.get(b) ?? 0) - (artistWeights.get(a) ?? 0) || a.localeCompare(b),
      ),
    );
}
