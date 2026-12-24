export function program(gl: WebGL2RenderingContext, vs: string, fs: string): { p: WebGLProgram; u: (n: string) => WebGLUniformLocation | null } {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, "#version 300 es\nprecision highp float;\nprecision highp int;\n" + src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error("Shader: " + gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error("Program: " + gl.getProgramInfoLog(p));
  const cache = new Map<string, WebGLUniformLocation | null>();
  return { p, u: (n) => { if (!cache.has(n)) cache.set(n, gl.getUniformLocation(p, n)); return cache.get(n)!; } };
}
/** An instanced quad batch whose attributes are packed floats: sizes gives the components of each attribute. */
export class Batch {
  vao: WebGLVertexArrayObject; buffer: WebGLBuffer; stride: number; count = 0;
  private capacity = 0;
  private gl: WebGL2RenderingContext;
  constructor(gl: WebGL2RenderingContext, quad: WebGLBuffer, sizes: number[]) {
    this.gl = gl;
    this.vao = gl.createVertexArray()!;
    this.buffer = gl.createBuffer()!;
    this.stride = sizes.reduce((a, b) => a + b, 0);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    let o = 0;
    sizes.forEach((n, i) => { gl.enableVertexAttribArray(i + 1); gl.vertexAttribPointer(i + 1, n, gl.FLOAT, false, this.stride * 4, o * 4); gl.vertexAttribDivisor(i + 1, 1); o += n; });
    gl.bindVertexArray(null);
  }
  upload(data: Float32Array, count: number, dynamic = true) {
    const gl = this.gl;
    this.count = count;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    if (count > this.capacity) { this.capacity = Math.ceil(count * 1.5); gl.bufferData(gl.ARRAY_BUFFER, this.capacity * this.stride * 4, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW); }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * this.stride);
  }
  draw() { if (!this.count) return; const gl = this.gl; gl.bindVertexArray(this.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count); }
}
