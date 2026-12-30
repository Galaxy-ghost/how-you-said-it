import type { Letters } from "./fonts.ts";
import type { Box } from "./heads.ts";
import type { Cell, View } from "./land.ts";

type GL = WebGL2RenderingContext;

// Draws one picture: film, flat type, person. Everything it needs comes in as arguments.
import { writeLetter } from "./glyphs.ts";

const MAX_ROWS = 64;

const FILL_VS = `#version 300 es
layout(location=0) in vec2 p; layout(location=1) in vec3 c; uniform vec2 size; out vec3 ink;
void main(){ ink=c; gl_Position=vec4(p.x/size.x*2.-1., 1.-p.y/size.y*2., 0., 1.); }`;
const FILL_FS = `#version 300 es
precision mediump float; in vec3 ink; out vec4 o; void main(){ o=vec4(ink,1.); }`;

const MIX_VS = `#version 300 es
out vec2 uv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); uv=vec2(p.x,1.-p.y); gl_Position=vec4(p*2.-1.,0.,1.); }`;
const MIX_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D film, type, cover;
uniform vec4 crop;           // x y w h of the film that is in frame
uniform vec4 rows[${MAX_ROWS}]; // top, bottom, 1 where the person stands in front, ground
uniform int rowCount;
uniform float filmOn, coverOn, mirror;
uniform vec3 ground;
void main(){
  vec2 f=crop.xy+vec2(mirror>.5?1.-uv.x:uv.x,uv.y)*crop.zw;
  vec3 picture=texture(film,f).rgb;
  float front=0., flood=0.;
  for(int i=0;i<rowCount;i++) if(uv.y>=rows[i].x&&uv.y<rows[i].y){ front=rows[i].z; flood=rows[i].w; }
  float person=0.;
  if(front>.5 && coverOn>.5){
    float mask=texture(cover,f).r;
    // Joint bilateral upsampling only in the transition strip, in original film coordinates.
    if(mask>.001 && mask<.999){
      vec2 size=vec2(textureSize(cover,0));
      vec2 p=f*size-.5;
      vec2 total=vec2(0.);
      for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
        vec2 q=round(p)+vec2(x,y);
        vec2 sampleAt=(q+.5)/size;
        vec3 delta=texture(film,sampleAt).rgb-picture;
        float w=exp2(-1.65*dot(q-p,q-p))/(1.+35.*dot(delta,delta));
        total+=vec2(texture(cover,sampleAt).r,1.)*w;
      }
      mask=total.x/total.y;
    }
    person=smoothstep(.16,.84,mask);
  }
  picture=mix(ground,picture,filmOn);
  vec4 t=texture(type,vec2(uv.x,1.-uv.y));
  vec3 back=mix(picture,ground,flood);
  vec3 c=back*(1.-t.a)+t.rgb;
  o=vec4(mix(c,picture,person*front*filmOn),1.);
}`;

export class Stage {
  readonly gl;
  readonly canvas;
  private fill;
  private mix;
  private film;
  private cover;
  private covered;
  private outline;
  private quads;
  private outlineVao;
  private quadVao;
  private empty;
  private rows;
  private samples: number;
  private color!: WebGLRenderbuffer;
  private stencil!: WebGLRenderbuffer;
  private multi!: WebGLFramebuffer;
  private flat!: WebGLFramebuffer;
  private type!: WebGLTexture;
  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("This browser has no WebGL2.");
    this.gl = gl;
    this.canvas = canvas;
    this.fill = program(gl, FILL_VS, FILL_FS);
    this.mix = program(gl, MIX_VS, MIX_FS);
    this.film = texture(gl);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([20, 20, 20, 255]),
    );
    this.cover = texture(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1));
    this.covered = false;
    this.outline = new Float32Array(1 << 18);
    this.quads = new Float32Array(1 << 15);
    this.outlineVao = vertexArray(gl, [2]);
    this.quadVao = vertexArray(gl, [2, 3]);
    this.empty = gl.createVertexArray();
    this.rows = new Float32Array(MAX_ROWS * 4);
    this.samples = Math.min(
      8,
      gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA8, gl.SAMPLES)[0],
    );
  }

  resize(w: number, h: number) {
    const { gl, canvas } = this;
    if (canvas.width === w && canvas.height === h && this.multi) return;
    canvas.width = w;
    canvas.height = h;
    for (const b of [this.multi, this.flat]) if (b) gl.deleteFramebuffer(b);
    for (const r of [this.color, this.stencil]) if (r) gl.deleteRenderbuffer(r);
    if (this.type) gl.deleteTexture(this.type);
    const store = (format: number) => {
      const r = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, format, w, h);
      return r;
    };
    this.color = store(gl.RGBA8);
    this.stencil = store(gl.DEPTH24_STENCIL8);
    this.multi = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.multi);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.color);
    gl.framebufferRenderbuffer(
      gl.FRAMEBUFFER,
      gl.DEPTH_STENCIL_ATTACHMENT,
      gl.RENDERBUFFER,
      this.stencil,
    );
    this.type = texture(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error("Not enough graphics memory.");
    this.flat = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.flat);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.type, 0);
  }

  setFilm(source: TexImageSource) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.film);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  /** The cut-out for the frame just given, one byte a pixel, any size. */
  setCover(bytes: Uint8Array | null, w: number, h: number) {
    const { gl } = this;
    this.covered = !!bytes;
    if (!bytes) return;
    gl.bindTexture(gl.TEXTURE_2D, this.cover);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, bytes);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  draw(
    { cells, rows }: View,
    {
      crop,
      filmOn,
      ground,
      mirror,
    }: { crop: Box; filmOn: number; ground: number[]; mirror: boolean },
    face: Letters,
  ) {
    const { gl } = this;
    const W = this.canvas.width,
      H = this.canvas.height;
    let o = 0,
      q = 0;
    const quad = (c: Cell) => {
      const [r, g, b] = c.ink,
        x1 = c.x + c.w,
        y1 = c.y + c.h;
      for (const [x, y] of [
        [c.x, c.y],
        [x1, c.y],
        [c.x, y1],
        [c.x, y1],
        [x1, c.y],
        [x1, y1],
      ]) {
        quads[q++] = x;
        quads[q++] = y;
        quads[q++] = r;
        quads[q++] = g;
        quads[q++] = b;
      }
    };
    const needed = cells.reduce(
      (a, c) => a + (c.text ? face.glyph(c.text).points[0].length * 3 : 0),
      0,
    );
    if (needed > this.outline.length) this.outline = new Float32Array(needed * 2);
    if (cells.length * 30 > this.quads.length) this.quads = new Float32Array(cells.length * 60);
    const { outline, quads } = this;
    for (const c of cells)
      if (c.text) {
        o = writeLetter(face, c.text, c, c.weight, outline, o);
        quad(c);
      }
    const letterVerts = q / 5;
    for (const c of cells) if (!c.text) quad(c);
    const slabVerts = q / 5 - letterVerts;

    gl.viewport(0, 0, W, H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.multi);
    gl.clearColor(0, 0, 0, 0);
    gl.clearStencil(0);
    gl.stencilMask(255);
    gl.colorMask(true, true, true, true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.useProgram(this.fill.id);
    gl.uniform2f(this.fill.at("size"), W, H);

    upload(gl, this.outlineVao, outline, o);
    upload(gl, this.quadVao, quads, q);
    gl.enable(gl.STENCIL_TEST);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.ALWAYS, 0, 255);
    gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
    gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
    gl.bindVertexArray(this.outlineVao.id);
    gl.drawArrays(gl.TRIANGLES, 0, o / 2);
    gl.colorMask(true, true, true, true);
    gl.stencilFunc(gl.NOTEQUAL, 0, 255);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    gl.bindVertexArray(this.quadVao.id);
    gl.drawArrays(gl.TRIANGLES, 0, letterVerts);
    gl.disable(gl.STENCIL_TEST);
    if (slabVerts) gl.drawArrays(gl.TRIANGLES, letterVerts, slabVerts);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.multi);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.flat);
    gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const m = this.mix,
      count = Math.min(MAX_ROWS, rows.length);
    gl.useProgram(m.id);
    for (let i = 0; i < count; i++)
      this.rows.set([rows[i].y0 / H, rows[i].y1 / H, rows[i].behind ? 1 : 0, rows[i].flood], i * 4);
    gl.uniform4fv(m.at("rows"), this.rows);
    gl.uniform1i(m.at("rowCount"), count);
    gl.uniform4f(m.at("crop"), crop.x, crop.y, crop.w, crop.h);
    gl.uniform1f(m.at("filmOn"), filmOn);
    gl.uniform1f(m.at("coverOn"), this.covered ? 1 : 0);
    gl.uniform1f(m.at("mirror"), mirror ? 1 : 0);
    gl.uniform3fv(m.at("ground"), ground);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.cover);
    gl.uniform1i(m.at("cover"), 2);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.type);
    gl.uniform1i(m.at("type"), 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.film);
    gl.uniform1i(m.at("film"), 0);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    if (gl.isContextLost()) throw new Error("The graphics device ran out of memory.");
  }
  destroy() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

function program(gl: GL, vs: string, fs: string) {
  const id = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const s = gl.createShader(type);
    if (!s) throw new Error("Could not create shader.");
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(s) ?? "Shader failed");
    gl.attachShader(id, s);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(id) ?? "Link failed");
  const known: Record<string, WebGLUniformLocation | null> = {};
  return { id, at: (name: string) => (known[name] ??= gl.getUniformLocation(id, name)) };
}

function texture(gl: GL) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ])
    gl.texParameteri(gl.TEXTURE_2D, k, v);
  return t;
}

function vertexArray(gl: GL, sizes: number[]) {
  const id = gl.createVertexArray(),
    buffer = gl.createBuffer(),
    stride = sizes.reduce((a, b) => a + b, 0) * 4;
  gl.bindVertexArray(id);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  let offset = 0;
  sizes.forEach((n, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, offset);
    offset += n * 4;
  });
  gl.bindVertexArray(null);
  return { id, buffer };
}

function upload(
  gl: GL,
  { buffer }: ReturnType<typeof vertexArray>,
  data: Float32Array,
  length: number,
) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, length), gl.STREAM_DRAW);
}
