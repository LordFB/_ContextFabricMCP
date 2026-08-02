import { Graph, LinkStyle, PointShape } from "@cosmos.gl/graph";

type LiveNode = { id: string; kind: string; name: string };
type LiveEdge = { id: string; type: string; sourceId: string; targetId: string; status: string; confidence: number };
type LivePage = { nodes?: LiveNode[]; edges?: LiveEdge[]; totals?: { nodes: number; edges: number } };

// Cosmos can render million-scale graphs, but the application also retains IDs,
// labels, edge semantics, and upload buffers. Keep that richer interactive
// working set inside a predictable renderer budget and leave the full graph in
// the paged Knowledge API.
const MAX_POINTS = 100_000, MAX_LINKS = 200_000, UPLOAD_DELAY_MS = 750;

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
  private readonly nodeOrder: string[] = [];
  private readonly edgeOrder: string[] = [];
  private totals = { nodes: 0, edges: 0 };
  private firstRender = true;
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
    for (const node of page.nodes ?? []) if (this.nodes.has(node.id)) this.nodes.set(node.id, node); else if (this.nodeOrder.length < MAX_POINTS) { this.nodes.set(node.id, node); this.nodeIndices.set(node.id, this.nodeOrder.length); this.nodeOrder.push(node.id); }
    for (const edge of page.edges ?? []) {
      if (!this.nodes.has(edge.sourceId) || !this.nodes.has(edge.targetId)) continue;
      if (this.edges.has(edge.id)) this.edges.set(edge.id, edge); else if (this.edgeOrder.length < MAX_LINKS) { this.edges.set(edge.id, edge); this.edgeOrder.push(edge.id); }
    }
    if (page.totals) this.totals = page.totals;
    this.scheduleUpload();
  }

  canAcceptMore(): boolean { return this.nodeOrder.length < MAX_POINTS && this.edgeOrder.length < MAX_LINKS; }

  reset(): void {
    if (this.uploadTimer !== undefined) window.clearTimeout(this.uploadTimer); this.uploadTimer = undefined;
    this.nodes.clear(); this.edges.clear(); this.nodeIndices.clear(); this.nodeOrder.length = 0; this.edgeOrder.length = 0; this.totals = { nodes: 0, edges: 0 }; this.firstRender = true;
    this.graph.destroy(); this.tooltip.remove();
  }

  refreshTheme(): void { this.graph.setConfigPartial({ backgroundColor: css("--bg"), pointDefaultColor: css("--accent"), linkDefaultColor: css("--muted") }); this.scheduleUpload(true); }

  private scheduleUpload(immediate = false): void {
    if (this.uploadTimer !== undefined) return;
    this.uploadTimer = window.setTimeout(() => { this.uploadTimer = undefined; this.upload(); }, immediate ? 0 : UPLOAD_DELAY_MS);
  }

  private upload(): void {
    const previous = this.graph.getPointPositions(), positions = new Float32Array(this.nodeOrder.length * 2), degrees = new Uint32Array(this.nodeOrder.length);
    this.nodeOrder.forEach((id, index) => { const seed = seededPosition(id, index); positions[index * 2] = previous[index * 2] ?? seed[0]; positions[index * 2 + 1] = previous[index * 2 + 1] ?? seed[1]; });
    let retainedCount = 0; for (const id of this.edgeOrder) { const edge = this.edges.get(id); if (edge && this.nodeIndices.has(edge.sourceId) && this.nodeIndices.has(edge.targetId)) retainedCount++; }
    const links = new Float32Array(retainedCount * 2), linkColors = new Float32Array(retainedCount * 4), linkStyles = new Float32Array(retainedCount);
    const muted = rgba(css("--muted"));
    let linkIndex = 0; for (const id of this.edgeOrder) { const edge = this.edges.get(id), source = edge ? this.nodeIndices.get(edge.sourceId) : undefined, target = edge ? this.nodeIndices.get(edge.targetId) : undefined; if (!edge || source === undefined || target === undefined) continue; const index = linkIndex++;
      links[index * 2] = source; links[index * 2 + 1] = target; degrees[source] = (degrees[source] ?? 0) + 1; degrees[target] = (degrees[target] ?? 0) + 1;
      const proposed = /proposed|pending/i.test(edge.status), inferred = !proposed && Number(edge.confidence) < .99, alpha = proposed ? .22 : inferred ? .34 : .48;
      linkColors.set([muted[0], muted[1], muted[2], alpha], index * 4); linkStyles[index] = proposed ? LinkStyle.Dotted : inferred ? LinkStyle.Dashed : LinkStyle.Solid;
    }
    const pointColors = new Float32Array(this.nodeOrder.length * 4), pointSizes = new Float32Array(this.nodeOrder.length), pointShapes = new Float32Array(this.nodeOrder.length), accent = rgba(css("--accent")), faint = rgba(css("--faint"));
    this.nodeOrder.forEach((id, index) => {
      const node = this.nodes.get(id)!, degree = degrees[index] ?? 0, strong = degree > 1, [red, green, blue] = strong ? accent : faint;
      pointColors.set([red, green, blue, strong ? .98 : .76], index * 4); pointSizes[index] = Math.min(8, 2.5 + Math.sqrt(degree));
      pointShapes[index] = /concept|domain/i.test(node.kind) ? PointShape.Circle : /package|application|system/i.test(node.kind) ? PointShape.Square : PointShape.Diamond;
    });
    this.graph.setPointPositions(positions, true); this.graph.setPointColors(pointColors); this.graph.setPointSizes(pointSizes); this.graph.setPointShapes(pointShapes);
    this.graph.setLinks(links); this.graph.setLinkColors(linkColors); this.graph.setLinkStyles(linkStyles); this.graph.render(.42, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 240);
    if (this.firstRender) this.firstRender = false; else this.graph.start(.28);
    this.onStats({ nodes: this.nodeOrder.length, edges: retainedCount, totalNodes: this.totals.nodes, totalEdges: this.totals.edges, capped: !this.canAcceptMore() });
  }

  private showTooltip(index: number, event: MouseEvent | undefined): void {
    const id = this.nodeOrder[index]; if (!id) return; const node = this.nodes.get(id); if (!node) return;
    this.tooltip.innerHTML = `<b>${this.escape(node.name)}</b><span>${this.escape(node.kind)}</span>`; this.tooltip.hidden = false;
    if (event && "offsetX" in event) { this.tooltip.style.left = `${event.offsetX + 14}px`; this.tooltip.style.top = `${event.offsetY + 14}px`; }
  }

  private escape(value: string): string { return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!)); }
}
