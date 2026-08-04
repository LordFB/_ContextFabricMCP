import { Graph, LinkStyle, PointShape } from "@cosmos.gl/graph";
import { GrowableGraphBuffers } from "./graph-buffers.js";
import { radialSpawnPosition } from "./radial-spawn.js";

type LiveNode = { id: string; kind: string; name: string };
type LiveEdge = { id: string; type: string; sourceId: string; targetId: string; status: string; confidence: number };
type LivePage = { nodes?: LiveNode[]; edges?: LiveEdge[]; totals?: { nodes: number; edges: number }; hasMore?: boolean };
const UPLOAD_DELAY_MS = 750;

function css(name: string): string { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function rgba(hex: string, alpha = 1): [number, number, number, number] {
  const value = hex.startsWith("#") ? hex.slice(1) : "8d9ba9";
  const full = value.length === 3 ? value.split("").map(character => character + character).join("") : value.slice(0, 6);
  return [parseInt(full.slice(0, 2), 16) / 255, parseInt(full.slice(2, 4), 16) / 255, parseInt(full.slice(4, 6), 16) / 255, alpha];
}
export class LiveKnowledgeGraph {
  private graph: Graph;
  private readonly nodes = new Map<string, LiveNode>();
  private readonly edges = new Map<string, LiveEdge>();
  private readonly nodeIndices = new Map<string, number>();
  private readonly edgeIndices = new Map<string, number>();
  private readonly nodeOrder: string[] = [];
  private readonly edgeOrder: string[] = [];
  private readonly buffers = new GrowableGraphBuffers();
  private accent = rgba(css("--accent"));
  private faint = rgba(css("--faint"));
  private muted = rgba(css("--muted"));
  private totals = { nodes: 0, edges: 0 };
  private loading = false;
  private firstRender = true;
  private topologyDirty = false;
  private styleDirty = false;
  private pendingNewNodes = 0;
  private pendingNewEdges = 0;
  private uploadTimer: number | undefined;
  private readonly tooltip: HTMLDivElement;

  constructor(private readonly container: HTMLDivElement, private readonly onSelect: (id: string) => void, private readonly onStats: (stats: { nodes: number; edges: number; totalNodes: number; totalEdges: number; loading: boolean }) => void) {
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
    if (page.totals) this.totals = page.totals;
    this.loading = Boolean(page.hasMore);
    const expectedSpawnNodes = Math.max(this.totals.nodes, this.nodeOrder.length + (page.nodes?.length ?? 0));
    for (const node of page.nodes ?? []) {
      const existing = this.nodes.get(node.id), existingIndex = this.nodeIndices.get(node.id);
      if (existing) {
        this.nodes.set(node.id, node);
        if (existing.kind !== node.kind && existingIndex !== undefined) { this.updatePointVisual(existingIndex); styleChanged = true; }
      } else {
        const index = this.nodeOrder.length, seed = radialSpawnPosition(index, expectedSpawnNodes);
        this.buffers.ensurePoints(index + 1);
        this.nodes.set(node.id, node); this.nodeIndices.set(node.id, index); this.nodeOrder.push(node.id);
        this.buffers.positions[index * 2] = seed[0]; this.buffers.positions[index * 2 + 1] = seed[1]; this.updatePointVisual(index);
        topologyChanged = true; this.pendingNewNodes++;
      }
    }
    for (const edge of page.edges ?? []) {
      if (!this.nodes.has(edge.sourceId) || !this.nodes.has(edge.targetId)) continue;
      const existing = this.edges.get(edge.id), existingIndex = this.edgeIndices.get(edge.id);
      if (existing) {
        this.edges.set(edge.id, edge);
        if (existingIndex !== undefined && (existing.status !== edge.status || existing.confidence !== edge.confidence)) { this.updateEdgeVisual(existingIndex); styleChanged = true; }
      } else {
        const source = this.nodeIndices.get(edge.sourceId), target = this.nodeIndices.get(edge.targetId);
        if (source === undefined || target === undefined) continue;
        const index = this.edgeOrder.length;
        this.buffers.ensureLinks(index + 1);
        this.edges.set(edge.id, edge); this.edgeIndices.set(edge.id, index); this.edgeOrder.push(edge.id);
        this.buffers.links[index * 2] = source; this.buffers.links[index * 2 + 1] = target;
        this.buffers.degrees[source] = (this.buffers.degrees[source] ?? 0) + 1; this.buffers.degrees[target] = (this.buffers.degrees[target] ?? 0) + 1; this.updatePointVisual(source); this.updatePointVisual(target); this.updateEdgeVisual(index);
        topologyChanged = true; styleChanged = true; this.pendingNewEdges++;
      }
    }
    this.topologyDirty ||= topologyChanged; this.styleDirty ||= styleChanged;
    if (this.topologyDirty || this.styleDirty) this.scheduleUpload(); else this.emitStats();
  }

  reset(): void {
    if (this.uploadTimer !== undefined) window.clearTimeout(this.uploadTimer); this.uploadTimer = undefined;
    this.nodes.clear(); this.edges.clear(); this.nodeIndices.clear(); this.edgeIndices.clear(); this.nodeOrder.length = 0; this.edgeOrder.length = 0; this.totals = { nodes: 0, edges: 0 }; this.loading = false; this.firstRender = true;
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
      for (let index = 0; index < length; index++) if (Number.isFinite(previous[index])) this.buffers.positions[index] = previous[index]!;
      this.graph.setPointPositions(this.buffers.positions.subarray(0, this.nodeOrder.length * 2), true);
      this.graph.setLinks(this.buffers.links.subarray(0, this.edgeOrder.length * 2));
    }
    if (topologyChanged || styleChanged) {
      this.graph.setPointColors(this.buffers.pointColors.subarray(0, this.nodeOrder.length * 4)); this.graph.setPointSizes(this.buffers.pointSizes.subarray(0, this.nodeOrder.length)); this.graph.setPointShapes(this.buffers.pointShapes.subarray(0, this.nodeOrder.length));
      this.graph.setLinkColors(this.buffers.linkColors.subarray(0, this.edgeOrder.length * 4)); this.graph.setLinkStyles(this.buffers.linkStyles.subarray(0, this.edgeOrder.length));
      const transition = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200;
      this.graph.render(topologyChanged ? .16 : undefined, transition);
      if (this.firstRender) this.firstRender = false; else if (topologyChanged && added > 0) this.graph.start(.16);
    }
    this.emitStats();
  }

  private updatePointVisual(index: number): void {
    const id = this.nodeOrder[index], node = id ? this.nodes.get(id) : undefined; if (!node) return;
    const degree = this.buffers.degrees[index] ?? 0, strong = degree > 1, [red, green, blue] = strong ? this.accent : this.faint;
    this.buffers.pointColors.set([red, green, blue, strong ? .98 : .76], index * 4); this.buffers.pointSizes[index] = Math.min(8, 2.5 + Math.sqrt(degree));
    this.buffers.pointShapes[index] = /concept|domain/i.test(node.kind) ? PointShape.Circle : /package|application|system/i.test(node.kind) ? PointShape.Square : PointShape.Diamond;
  }

  private updateEdgeVisual(index: number): void {
    const id = this.edgeOrder[index], edge = id ? this.edges.get(id) : undefined; if (!edge) return;
    const proposed = /proposed|pending/i.test(edge.status), inferred = !proposed && Number(edge.confidence) < .99, alpha = proposed ? .22 : inferred ? .34 : .48;
    this.buffers.linkColors.set([this.muted[0], this.muted[1], this.muted[2], alpha], index * 4); this.buffers.linkStyles[index] = proposed ? LinkStyle.Dotted : inferred ? LinkStyle.Dashed : LinkStyle.Solid;
  }

  private emitStats(): void { this.onStats({ nodes: this.nodeOrder.length, edges: this.edgeOrder.length, totalNodes: this.totals.nodes, totalEdges: this.totals.edges, loading: this.loading }); }

  private showTooltip(index: number, event: MouseEvent | undefined): void {
    const id = this.nodeOrder[index]; if (!id) return; const node = this.nodes.get(id); if (!node) return;
    this.tooltip.innerHTML = `<b>${this.escape(node.name)}</b><span>${this.escape(node.kind)}</span>`; this.tooltip.hidden = false;
    if (event && "offsetX" in event) { this.tooltip.style.left = `${event.offsetX + 14}px`; this.tooltip.style.top = `${event.offsetY + 14}px`; }
  }

  private escape(value: string): string { return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!)); }
}
