export interface ReadRenderData {
  id: number;
  y: number;
  startX: number;
  endX: number;
  strand: number;
  mapq: number;
  color: [number, number, number, number];
  mismatches: Array<[number, number, number, number, number]>;
}

const BIN_SIZE = 10000;

export class ReadSpatialIndex {
  private bins: Map<number, number[]> = new Map();
  private sortedIndices: number[] = [];
  private starts: Float64Array = new Float64Array(0);
  private ends: Float64Array = new Float64Array(0);

  build(reads: Array<{ pos: number; seqLength: number }>) {
    this.bins.clear();
    const count = reads.length;
    this.starts = new Float64Array(count);
    this.ends = new Float64Array(count);
    this.sortedIndices = Array.from({ length: count }, (_, i) => i);

    for (let i = 0; i < count; i++) {
      const start = reads[i].pos - 1;
      const end = start + reads[i].seqLength;
      this.starts[i] = start;
      this.ends[i] = end;
      const binStart = Math.floor(start / BIN_SIZE);
      const binEnd = Math.floor(end / BIN_SIZE);
      for (let b = binStart; b <= binEnd; b++) {
        let bin = this.bins.get(b);
        if (!bin) {
          bin = [];
          this.bins.set(b, bin);
        }
        bin.push(i);
      }
    }

    this.sortedIndices.sort((a, b) => this.starts[a] - this.starts[b]);
  }

  queryRange(start: number, end: number): number[] {
    const result = new Set<number>();
    const binStart = Math.floor(start / BIN_SIZE);
    const binEnd = Math.floor(end / BIN_SIZE);

    for (let b = binStart; b <= binEnd; b++) {
      const bin = this.bins.get(b);
      if (bin) {
        for (const idx of bin) {
          if (this.ends[idx] >= start && this.starts[idx] <= end) {
            result.add(idx);
          }
        }
      }
    }

    return Array.from(result).sort((a, b) => this.starts[a] - this.starts[b]);
  }

  getStart(index: number): number {
    return this.starts[index];
  }

  getEnd(index: number): number {
    return this.ends[index];
  }
}

export class AlignmentWebGLRenderer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram | null = null;
  private readProgram: WebGLProgram | null = null;
  private baseProgram: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private readVao: WebGLVertexArrayObject | null = null;
  private baseVao: WebGLVertexArrayObject | null = null;
  private positionBuffer: WebGLBuffer | null = null;
  private instanceBuffer: WebGLBuffer | null = null;
  private baseInstanceBuffer: WebGLBuffer | null = null;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private readCount = 0;
  private baseCount = 0;
  private instanceBufferSize = 0;
  private baseInstanceBufferSize = 0;
  private dirty = true;
  private pendingFrame: number | null = null;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: true,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      throw new Error('WebGL2 not supported');
    }

    this.gl = gl;
    this.dpr = window.devicePixelRatio || 1;
    this.initShaders();
    this.initBuffers();
  }

  markDirty() {
    if (!this.dirty) {
      this.dirty = true;
      this.scheduleRender();
    }
  }

  private scheduleRender() {
    if (this.pendingFrame !== null) return;
    this.pendingFrame = requestAnimationFrame(() => {
      this.pendingFrame = null;
      this.flushRender();
    });
  }

  private flushRender() {
    if (!this.dirty) return;
    this.dirty = false;
    this.doRender();
  }

  private initShaders() {
    const gridVS = `
      attribute vec2 a_position;
      uniform vec2 u_resolution;
      varying vec2 v_uv;
      void main() {
        vec2 clipSpace = (a_position / u_resolution) * 2.0 - 1.0;
        clipSpace.y = -clipSpace.y;
        gl_Position = vec4(clipSpace, 0.0, 1.0);
        v_uv = a_position / u_resolution;
      }
    `;

    const gridFS = `
      precision mediump float;
      varying vec2 v_uv;
      uniform float u_pixelSize;
      uniform float u_basesPerPixel;
      void main() {
        float gridSize = u_pixelSize * u_basesPerPixel;
        vec2 grid = fract(v_uv * u_resolution / gridSize);
        if (grid.x < 0.02 || grid.y < 0.02) {
          gl_FragColor = vec4(0.9, 0.9, 0.95, 0.5);
        } else {
          discard;
        }
      }
    `;

    this.program = this.createProgram(gridVS, gridFS);

    const readVS = `
      attribute vec2 a_position;
      attribute float a_id;
      attribute float a_y;
      attribute float a_startX;
      attribute float a_endX;
      attribute float a_strand;
      attribute float a_mapq;
      attribute vec4 a_color;
      attribute float a_isMismatch;
      attribute vec4 a_mismatchColor;

      uniform vec2 u_resolution;
      uniform float u_yScale;
      uniform float u_xOffset;
      uniform float u_baseWidth;

      varying vec4 v_color;
      varying float v_isMismatch;

      void main() {
        float x = mix(a_startX, a_endX, a_position.x);
        float y = a_y + a_position.y * u_yScale;
        x = (x - u_xOffset) * u_baseWidth;

        vec2 position = vec2(x, y);
        vec2 clipSpace = (position / u_resolution) * 2.0 - 1.0;
        clipSpace.y = -clipSpace.y;

        gl_Position = vec4(clipSpace, 0.0, 1.0);
        v_color = a_isMismatch > 0.5 ? a_mismatchColor : a_color;
        v_isMismatch = a_isMismatch;
      }
    `;

    const readFS = `
      precision mediump float;
      varying vec4 v_color;
      varying float v_isMismatch;

      void main() {
        gl_FragColor = v_color;
      }
    `;

    this.readProgram = this.createProgram(readVS, readFS);

    const baseVS = `
      attribute vec2 a_position;
      attribute float a_x;
      attribute float a_y;
      attribute vec4 a_color;
      attribute float a_base;

      uniform vec2 u_resolution;
      uniform float u_xOffset;
      uniform float u_baseWidth;
      uniform float u_baseHeight;
      uniform float u_showBases;

      varying vec4 v_color;
      varying float v_base;

      void main() {
        float x = (a_x - u_xOffset) * u_baseWidth + a_position.x * u_baseWidth;
        float y = a_y + a_position.y * u_baseHeight;

        vec2 position = vec2(x, y);
        vec2 clipSpace = (position / u_resolution) * 2.0 - 1.0;
        clipSpace.y = -clipSpace.y;

        gl_Position = vec4(clipSpace, 0.0, 1.0);
        v_color = a_color;
        v_base = a_base;
      }
    `;

    const baseFS = `
      precision mediump float;
      varying vec4 v_color;

      void main() {
        gl_FragColor = v_color;
      }
    `;

    this.baseProgram = this.createProgram(baseVS, baseFS);
  }

  private createProgram(vsSource: string, fsSource: string): WebGLProgram | null {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fsSource);

    if (!vs || !fs) return null;

    const program = gl.createProgram();
    if (!program) return null;

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('Program link error:', gl.getProgramInfoLog(program));
      return null;
    }

    return program;
  }

  private compileShader(type: number, source: string): WebGLShader | null {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) return null;

    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('Shader compile error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }

    return shader;
  }

  private initBuffers() {
    const gl = this.gl;

    const quadPositions = new Float32Array([
      0, 0, 1, 0, 0, 1,
      0, 1, 1, 0, 1, 1,
    ]);

    this.positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, quadPositions, gl.STATIC_DRAW);

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    const posLoc = gl.getAttribLocation(this.program!, 'a_position');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.readVao = gl.createVertexArray();
    gl.bindVertexArray(this.readVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    const readPosLoc = gl.getAttribLocation(this.readProgram!, 'a_position');
    gl.enableVertexAttribArray(readPosLoc);
    gl.vertexAttribPointer(readPosLoc, 2, gl.FLOAT, false, 0, 0);

    this.instanceBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);

    const readAttribs = [
      { name: 'a_id', size: 1, type: gl.FLOAT, divisor: 1 },
      { name: 'a_y', size: 1, type: gl.FLOAT, divisor: 1 },
      { name: 'a_startX', size: 1, type: gl.FLOAT, divisor: 1 },
      { name: 'a_endX', size: 1, type: gl.FLOAT, divisor: 1 },
      { name: 'a_strand', size: 1, type: gl.FLOAT, divisor: 1 },
      { name: 'a_mapq', size: 1, type: gl.FLOAT, divisor: 1 },
      { name: 'a_color', size: 4, type: gl.FLOAT, divisor: 1 },
      { name: 'a_isMismatch', size: 1, type: gl.FLOAT, divisor: 1 },
      { name: 'a_mismatchColor', size: 4, type: gl.FLOAT, divisor: 1 },
    ];

    let stride = 0;
    for (const attr of readAttribs) {
      stride += attr.size * 4;
    }

    let offset = 0;
    for (const attr of readAttribs) {
      const loc = gl.getAttribLocation(this.readProgram!, attr.name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, attr.size, attr.type, false, stride, offset);
      gl.vertexAttribDivisor(loc, attr.divisor);
      offset += attr.size * 4;
    }

    gl.bindVertexArray(null);

    this.baseVao = gl.createVertexArray();
    gl.bindVertexArray(this.baseVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    const basePosLoc = gl.getAttribLocation(this.baseProgram!, 'a_position');
    gl.enableVertexAttribArray(basePosLoc);
    gl.vertexAttribPointer(basePosLoc, 2, gl.FLOAT, false, 0, 0);

    this.baseInstanceBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.baseInstanceBuffer);

    const baseAttribs = [
      { name: 'a_x', size: 1, type: gl.FLOAT, divisor: 1 },
      { name: 'a_y', size: 1, type: gl.FLOAT, divisor: 1 },
      { name: 'a_color', size: 4, type: gl.FLOAT, divisor: 1 },
      { name: 'a_base', size: 1, type: gl.FLOAT, divisor: 1 },
    ];

    stride = 0;
    for (const attr of baseAttribs) {
      stride += attr.size * 4;
    }

    offset = 0;
    for (const attr of baseAttribs) {
      const loc = gl.getAttribLocation(this.baseProgram!, attr.name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, attr.size, attr.type, false, stride, offset);
      gl.vertexAttribDivisor(loc, attr.divisor);
      offset += attr.size * 4;
    }

    gl.bindVertexArray(null);
  }

  setSize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.gl.canvas.width = width * this.dpr;
    this.gl.canvas.height = height * this.dpr;
    this.gl.viewport(0, 0, width * this.dpr, height * this.dpr);
  }

  updateReads(reads: ReadRenderData[], _yScale: number) {
    const gl = this.gl;
    const FLOATS_PER_INSTANCE = 18;
    const totalFloats = reads.length * FLOATS_PER_INSTANCE * 2;
    const neededBytes = totalFloats * 4;

    if (neededBytes > this.instanceBufferSize) {
      const newSize = Math.max(neededBytes * 2, 16 * 1024 * 1024);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, newSize, gl.DYNAMIC_DRAW);
      this.instanceBufferSize = newSize;
    }

    const data = new Float32Array(totalFloats);
    let offset = 0;

    for (const read of reads) {
      data[offset++] = read.id;
      data[offset++] = read.y;
      data[offset++] = read.startX;
      data[offset++] = read.endX;
      data[offset++] = read.strand;
      data[offset++] = read.mapq;
      data[offset++] = read.color[0];
      data[offset++] = read.color[1];
      data[offset++] = read.color[2];
      data[offset++] = read.color[3];
      data[offset++] = 0;
      data[offset++] = 0;
      data[offset++] = 0;
      data[offset++] = 0;
      data[offset++] = 0;

      for (const mm of read.mismatches) {
        data[offset++] = read.id;
        data[offset++] = read.y;
        data[offset++] = mm[0];
        data[offset++] = mm[1];
        data[offset++] = read.strand;
        data[offset++] = read.mapq;
        data[offset++] = 0;
        data[offset++] = 0;
        data[offset++] = 0;
        data[offset++] = 0;
        data[offset++] = 1;
        data[offset++] = mm[2];
        data[offset++] = mm[3];
        data[offset++] = mm[4];
        data[offset++] = 1;
      }
    }

    this.readCount = offset / FLOATS_PER_INSTANCE;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, offset));
  }

  updateReferenceBases(bases: Array<{ x: number; y: number; color: [number, number, number, number]; base: number }>) {
    const gl = this.gl;
    const FLOATS_PER_BASE = 7;
    const neededBytes = bases.length * FLOATS_PER_BASE * 4;

    if (neededBytes > this.baseInstanceBufferSize) {
      const newSize = Math.max(neededBytes * 2, 4 * 1024 * 1024);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.baseInstanceBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, newSize, gl.DYNAMIC_DRAW);
      this.baseInstanceBufferSize = newSize;
    }

    const data = new Float32Array(bases.length * FLOATS_PER_BASE);
    let offset = 0;

    for (const b of bases) {
      data[offset++] = b.x;
      data[offset++] = b.y;
      data[offset++] = b.color[0];
      data[offset++] = b.color[1];
      data[offset++] = b.color[2];
      data[offset++] = b.color[3];
      data[offset++] = b.base;
    }

    this.baseCount = bases.length;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.baseInstanceBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
  }

  private renderParams: {
    xOffset: number;
    baseWidth: number;
    yScale: number;
    pixelSize: number;
    basesPerPixel: number;
    showBases: boolean;
    referenceY: number;
  } | null = null;

  render(params: {
    xOffset: number;
    baseWidth: number;
    yScale: number;
    pixelSize: number;
    basesPerPixel: number;
    showBases: boolean;
    referenceY: number;
  }) {
    this.renderParams = params;
    this.markDirty();
  }

  private doRender() {
    const gl = this.gl;
    const params = this.renderParams;
    if (!params) return;
    const { xOffset, baseWidth, yScale, pixelSize, basesPerPixel, showBases } = params;

    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    if (this.program) {
      gl.useProgram(this.program);
      gl.uniform2f(gl.getUniformLocation(this.program, 'u_resolution'), this.width * this.dpr, this.height * this.dpr);
      gl.uniform1f(gl.getUniformLocation(this.program, 'u_pixelSize'), pixelSize);
      gl.uniform1f(gl.getUniformLocation(this.program, 'u_basesPerPixel'), basesPerPixel);

      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
    }

    if (this.readProgram && this.readCount > 0) {
      gl.useProgram(this.readProgram);
      gl.uniform2f(gl.getUniformLocation(this.readProgram, 'u_resolution'), this.width * this.dpr, this.height * this.dpr);
      gl.uniform1f(gl.getUniformLocation(this.readProgram, 'u_yScale'), yScale);
      gl.uniform1f(gl.getUniformLocation(this.readProgram, 'u_xOffset'), xOffset);
      gl.uniform1f(gl.getUniformLocation(this.readProgram, 'u_baseWidth'), baseWidth);

      gl.bindVertexArray(this.readVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.readCount);
      gl.bindVertexArray(null);
    }

    if (showBases && this.baseProgram && this.baseCount > 0) {
      gl.useProgram(this.baseProgram);
      gl.uniform2f(gl.getUniformLocation(this.baseProgram, 'u_resolution'), this.width * this.dpr, this.height * this.dpr);
      gl.uniform1f(gl.getUniformLocation(this.baseProgram, 'u_xOffset'), xOffset);
      gl.uniform1f(gl.getUniformLocation(this.baseProgram, 'u_baseWidth'), baseWidth);
      gl.uniform1f(gl.getUniformLocation(this.baseProgram, 'u_baseHeight'), yScale * 0.8);
      gl.uniform1f(gl.getUniformLocation(this.baseProgram, 'u_showBases'), showBases ? 1 : 0);

      gl.bindVertexArray(this.baseVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.baseCount);
      gl.bindVertexArray(null);
    }

    gl.disable(gl.BLEND);
  }

  destroy() {
    const gl = this.gl;
    if (this.pendingFrame !== null) {
      cancelAnimationFrame(this.pendingFrame);
    }
    if (this.program) gl.deleteProgram(this.program);
    if (this.readProgram) gl.deleteProgram(this.readProgram);
    if (this.baseProgram) gl.deleteProgram(this.baseProgram);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.readVao) gl.deleteVertexArray(this.readVao);
    if (this.baseVao) gl.deleteVertexArray(this.baseVao);
    if (this.positionBuffer) gl.deleteBuffer(this.positionBuffer);
    if (this.instanceBuffer) gl.deleteBuffer(this.instanceBuffer);
    if (this.baseInstanceBuffer) gl.deleteBuffer(this.baseInstanceBuffer);
  }
}
