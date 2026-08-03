import { Graph, LinkStyle, PointShape } from "@cosmos.gl/graph";

type LiveNode = { id: string; kind: string; name: string };
type LiveEdge = { id: string; type: string; sourceId: string; targetId: string; status: string; confidence: number };
type LivePage = { nodes?: LiveNode[]; edges?: LiveEdge[]; totals?: { nodes: number; edges: number } };

// Cosmos can render million-scale graphs, but the application also retains IDs,
// labels, edge semantics, and upload buffers. Keep that richer interactive
// working set inside a predictable renderer budget and leave the full graph in
// the paged Knowledge API.
export const LIVE_GRAPH_MAX_POINTS = 12_000, LIVE_GRAPH_MAX_LINKS = 24_000;
const UPLOAD_DELAY_MS = 750;

function css(name: string): string { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function rgba(hex: string, alpha = 1): [number, number, number, number] {
  const value = hex.startsWith("#") ? hex.slice(1) : "8d9ba9";
  const full = value.length === 3 ? value.split("").map(character => character + character).join("") : value.slice(0, 6);
  return [parseInt(full.slice(0, 2), 16) / 255, parseInt(full.slice(2, 4), 16) / 255, parseInt(full.slice(4, 6), 16) / 255, alpha];
}
function seededPosition(id: string, index: number): [number, number] {
  let hash = 2166136261; for (const character of id) { hash ^= character.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  const angle = ((hash >>> 0) / 4294967296) * Math.PI * 2 + index * .31, radius = 180 + (hash >>> 8) % 1_500;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

export class LiveKnowledgeGraph {
  private graph: Graph;
  private readonly nodes = new Map<string, LiveNode>();
  private readonly edges = new Map<string, LiveEdge>();
  private readonly nodeIndices = new Map<string, number>();
  private readonly edgeIndices = new Map<string, number>();
  private readonly nodeOrder: string[] = [];
  private readonly edgeOrder: string[] = [];
  private readonly positions = new Float32Array(LIVE_GRAPH_MAX_POINTS * 2);
  private readonly degrees = new Uint32Array(LIVE_GRAPH_MAX_POINTS);
  private readonly links = new Float32Array(LIVE_GRAPH_MAX_LINKS * 2);
  private readonly linkColors = new Float32Array(LIVE_GRAPH_MAX_LINKS * 4);
  private readonly linkStyles = new Float32Array(LIVE_GRAPH_MAX_LINKS);
  private readonly pointColors = new Float32Array(LIVE_GRAPH_MAX_POINTS * 4);
  private readonly pointSizes = new Float32Array(LIVE_GRAPH_MAX_POINTS);
  private readonly pointShapes = new Float32Array(LIVE_GRAPH_MAX_POINTS);
  private accent = rgba(css("--accent"));
  private faint = rgba(css("--faint"));
  private muted = rgba(css("--muted"));
  private totals = { nodes: 0, edges: 0 };
  private firstRender = true;
  private topologyDirty = false;
  private styleDirty = false;
  private pendingNewNodes = 0;
  private pendingNewEdges = 0;
  private uploadTimer: number | undefined;
  private readonly tooltip: HTMLDivElement;

  constructor(private readonly container: HTMLDivElement, private readonly onSelect: (id: string) => void, private readonly onStats: (stats: { nodes: number; edges: number; totalNodes: number; totalEdges: number; capped: boolean }) => void) {
    this.tooltip = document.createElement("div"); this.tooltip.className = "graph-tooltip"; this.tooltip.hidden = true; container.append(this.tooltip);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.graph = new Graph(container, {
      backgroundColor: css("--bg"), pointDefaultColor: css("--accent"), pointDefaultShape: PointShape.Circle,
      pointSizeScale: 1, pointOpacity: .94, pointOcclusionCulling: true, hoveredPointCursor: "pointer",
      linkDefaultColor: css("--muted"), linkOpacity: .34, linkDefaultWidth: 1, linkBlending: false,
      curvedLinks: false, linkDashLength: 5, linkDashGap: 4, transitionDuration: reduced ? 0 : 240,
      simulationDecay: 1_400, simulationGravity: .16, simulationCenter: .08, simulationRepulsion: .72,
      simulationLinkSpring: .72, simulationLinkDistance: 14, simulationFriction: .82, simulationCollision: .08,
      fitViewOnInit: true, fitViewDelay: 180, fitViewDuration: reduced ? 0 : 240, fitViewPadding: .16,
      randomSeed: "context-fabric", enableRightClickRepulsion: false,
      onPointClick: (index: number) => { const id = this.nodeOrder[index]; if (id) this.onSelect(id); },
      onPointMouseOver: (index: number, _position: [number, number], event: unknown) => this.showTooltip(index, event instanceof MouseEvent ? event : undefined),
      onPointMouseOut: () => { this.tooltip.hidden = true; }
    });
  }

  merge(page: LivePage): void {
    let topologyChanged = false, styleChanged = false;
    for (const node of page.nodes ?? []) {
      const existing = this.nodes.get(node.id), existingIndex = this.nodeIndices.get(node.id);
      if (existing) {
        this.nodes.set(node.id, node);
        if (existing.kind !== node.kind && existingIndex !== undefined) { this.updatePointVisual(existingIndex); styleChanged = true; }
      } else if (this.nodeOrder.length < LIVE_GRAPH_MAX_POINTS) {
        const index = this.nodeOrder.length, seed = seededPosition(node.id, index);
        this.nodes.set(node.id, node); this.nodeIndices.set(node.id, index); this.nodeOrder.push(node.id);
        this.positions[index * 2] = seed[0]; this.positions[index * 2 + 1] = seed[1]; this.updatePointVisual(index);
        topologyChanged = true; this.pendingNewNodes++;
      }
    }
    for (const edge of page.edges ?? []) {
      if (!this.nodes.has(edge.sourceId) || !this.nodes.has(edge.targetId)) continue;
      const existing = this.edges.get(edge.id), existingIndex = this.edgeIndices.get(edge.id);
      if (existing) {
        this.edges.set(edge.id, edge);
        if (existingIndex !== undefined && (existing.status !== edge.status || existing.confidence !== edge.confidence)) { this.updateEdgeVisual(existingIndex); styleChanged = true; }
      } else if (this.edgeOrder.length < LIVE_GRAPH_MAX_LINKS) {
        const source = this.nodeIndices.get(edge.sourceId), target = this.nodeIndices.get(edge.targetId);
        if (source === undefined || target === undefined) continue;
        const index = this.edgeOrder.length;
        this.edges.set(edge.id, edge); this.edgeIndices.set(edge.id, index); this.edgeOrder.push(edge.id);
        this.links[index * 2] = source; this.links[index * 2 + 1] = target;
        this.degrees[source] = (this.degrees[source] ?? 0) + 1; this.degrees[target] = (this.degrees[target] ?? 0) + 1; this.updatePointVisual(source); this.updatePointVisual(target); this.updateEdgeVisual(index);
        topologyChanged = true; styleChanged = true; this.pendingNewEdges++;
      }
    }
    if (page.totals) this.totals = page.totals;
    this.topologyDirty ||= topologyChanged; this.styleDirty ||= styleChanged;
    if (this.topologyDirty || this.styleDirty) this.scheduleUpload(); else this.emitStats();
  }

  canAcceptMore(): boolean { return this.nodeOrder.length < LIVE_GRAPH_MAX_POINTS && this.edgeOrder.length < LIVE_GRAPH_MAX_LINKS; }

  reset(): void {
    if (this.uploadTimer !== undefined) window.clearTimeout(this.uploadTimer); this.uploadTimer = undefined;
    this.nodes.clear(); this.edges.clear(); this.nodeIndices.clear(); this.edgeIndices.clear(); this.nodeOrder.length = 0; this.edgeOrder.length = 0; this.totals = { nodes: 0, edges: 0 }; this.firstRender = true;
    this.graph.destroy(); this.tooltip.remove();
  }

  refreshTheme(): void {
    this.accent = rgba(css("--accent")); this.faint = rgba(css("--faint")); this.muted = rgba(css("--muted"));
    this.nodeOrder.forEach((_id, index) => this.updatePointVisual(index)); this.edgeOrder.forEach((_id, index) => this.updateEdgeVisual(index)); this.styleDirty = true;
    this.graph.setConfigPartial({ backgroundColor: css("--bg"), pointDefaultColor: css("--accent"), linkDefaultColor: css("--muted") }); this.scheduleUpload(true);
  }

  private scheduleUpload(immediate = false): void {
    if (this.uploadTimer !== undefined) return;
    this.uploadTimer = window.setTimeout(() => { this.uploadTimer = undefined; this.upload(); }, immediate ? 0 : UPLOAD_DELAY_MS);
  }

  private upload(): void {
    const topologyChanged = this.topologyDirty, styleChanged = this.styleDirty, added = this.pendingNewNodes + this.pendingNewEdges;
    this.topologyDirty = false; this.styleDirty = false; this.pendingNewNodes = 0; this.pendingNewEdges = 0;
    if (topologyChanged) {
      const previous = this.graph.getPointPositions(), length = Math.min(previous.length, this.nodeOrder.length * 2);
      for (let index = 0; index < length; index++) if (Number.isFinite(previous[index])) this.positions[index] = previous[index]!;
      this.graph.setPointPositions(this.positions.subarray(0, this.nodeOrder.length * 2), true);
      this.graph.setLinks(this.links.subarray(0, this.edgeOrder.length * 2));
    }
    if (topologyChanged || styleChanged) {
      this.graph.setPointColors(this.pointColors.subarray(0, this.nodeOrder.length * 4)); this.graph.setPointSizes(this.pointSizes.subarray(0, this.nodeOrder.length)); this.graph.setPointShapes(this.pointShapes.subarray(0, this.nodeOrder.length));
      this.graph.setLinkColors(this.linkColors.subarray(0, this.edgeOrder.length * 4)); this.graph.setLinkStyles(this.linkStyles.subarray(0, this.edgeOrder.length));
      const transition = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200;
      this.graph.render(topologyChanged ? .16 : undefined, transition);
      if (this.firstRender) this.firstRender = false; else if (topologyChanged && added > 0) this.graph.start(.16);
    }
    this.emitStats();
  }

  private updatePointVisual(index: number): void {
    const id = this.nodeOrder[index], node = id ? this.nodes.get(id) : undefined; if (!node) return;
    const degree = this.degrees[index] ?? 0, strong = degree > 1, [red, green, blue] = strong ? this.accent : this.faint;
    this.pointColors.set([red, green, blue, strong ? .98 : .76], index * 4); this.pointSizes[index] = Math.min(8, 2.5 + Math.sqrt(degree));
    this.pointShapes[index] = /concept|domain/i.test(node.kind) ? PointShape.Circle : /package|application|system/i.test(node.kind) ? PointShape.Square : PointShape.Diamond;
  }

  private updateEdgeVisual(index: number): void {
    const id = this.edgeOrder[index], edge = id ? this.edges.get(id) : undefined; if (!edge) return;
    const proposed = /proposed|pending/i.test(edge.status), inferred = !proposed && Number(edge.confidence) < .99, alpha = proposed ? .22 : inferred ? .34 : .48;
    this.linkColors.set([this.muted[0], this.muted[1], this.muted[2], alpha], index * 4); this.linkStyles[index] = proposed ? LinkStyle.Dotted : inferred ? LinkStyle.Dashed : LinkStyle.Solid;
  }

  private emitStats(): void { this.onStats({ nodes: this.nodeOrder.length, edges: this.edgeOrder.length, totalNodes: this.totals.nodes, totalEdges: this.totals.edges, capped: !this.canAcceptMore() }); }

  private showTooltip(index: number, event: MouseEvent | undefined): void {
    const id = this.nodeOrder[index]; if (!id) return; const node = this.nodes.get(id); if (!node) return;
    this.tooltip.innerHTML = `<b>${this.escape(node.name)}</b><span>${this.escape(node.kind)}</span>`; this.tooltip.hidden = false;
    if (event && "offsetX" in event) { this.tooltip.style.left = `${event.offsetX + 14}px`; this.tooltip.style.top = `${event.offsetY + 14}px`; }
  }

  private escape(value: string): string { return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!)); }
}
