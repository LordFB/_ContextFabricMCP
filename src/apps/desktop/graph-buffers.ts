const MINIMUM_CAPACITY = 16;

function nextCapacity(current: number, required: number): number {
  let capacity = Math.max(MINIMUM_CAPACITY, current);
  while (capacity < required) capacity = Math.max(capacity + 1, Math.ceil(capacity * 1.5));
  return capacity;
}

function growFloat32(current: Float32Array, length: number): Float32Array {
  if (current.length >= length) return current;
  const grown = new Float32Array(length); grown.set(current); return grown;
}

function growUint32(current: Uint32Array, length: number): Uint32Array {
  if (current.length >= length) return current;
  const grown = new Uint32Array(length); grown.set(current); return grown;
}

/** Reusable renderer storage that grows geometrically instead of imposing a graph-size cap. */
export class GrowableGraphBuffers {
  pointCapacity: number;
  linkCapacity: number;
  positions: Float32Array;
  degrees: Uint32Array;
  links: Float32Array;
  linkColors: Float32Array;
  linkStyles: Float32Array;
  pointColors: Float32Array;
  pointSizes: Float32Array;
  pointShapes: Float32Array;

  constructor(pointCapacity = 4_096, linkCapacity = 8_192) {
    this.pointCapacity = Math.max(MINIMUM_CAPACITY, pointCapacity);
    this.linkCapacity = Math.max(MINIMUM_CAPACITY, linkCapacity);
    this.positions = new Float32Array(this.pointCapacity * 2);
    this.degrees = new Uint32Array(this.pointCapacity);
    this.links = new Float32Array(this.linkCapacity * 2);
    this.linkColors = new Float32Array(this.linkCapacity * 4);
    this.linkStyles = new Float32Array(this.linkCapacity);
    this.pointColors = new Float32Array(this.pointCapacity * 4);
    this.pointSizes = new Float32Array(this.pointCapacity);
    this.pointShapes = new Float32Array(this.pointCapacity);
  }

  ensurePoints(required: number): void {
    if (required <= this.pointCapacity) return;
    this.pointCapacity = nextCapacity(this.pointCapacity, required);
    this.positions = growFloat32(this.positions, this.pointCapacity * 2);
    this.degrees = growUint32(this.degrees, this.pointCapacity);
    this.pointColors = growFloat32(this.pointColors, this.pointCapacity * 4);
    this.pointSizes = growFloat32(this.pointSizes, this.pointCapacity);
    this.pointShapes = growFloat32(this.pointShapes, this.pointCapacity);
  }

  ensureLinks(required: number): void {
    if (required <= this.linkCapacity) return;
    this.linkCapacity = nextCapacity(this.linkCapacity, required);
    this.links = growFloat32(this.links, this.linkCapacity * 2);
    this.linkColors = growFloat32(this.linkColors, this.linkCapacity * 4);
    this.linkStyles = growFloat32(this.linkStyles, this.linkCapacity);
  }
}
