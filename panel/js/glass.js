/* The panel's picture: a strip of sound on a dark table, and three pieces of glass lying on it.
   The glass bends what is really under it. WebGL 1 on purpose: Premiere 22 to 26 run panels on
   Chromium 88 to 99. Without a graphics card LJGlass returns null and the panel draws a flat version. */
(function () {
'use strict';
const QUAD = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const BAR_V = `attribute vec2 a;attribute vec4 b;attribute vec4 c;uniform vec2 uRes;varying vec2 l;varying vec2 z;varying vec4 k;
void main(){z=b.zw;l=a*(b.zw+1.5);k=c;vec2 p=(b.xy+l)/uRes;gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,0.,1.);}`;
const BAR_F = `precision highp float;varying vec2 l;varying vec2 z;varying vec4 k;uniform float uPx;
void main(){float r=min(z.x,min(z.y,3.));vec2 q=abs(l)-z+r;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-r;
float a=clamp(.5-d*uPx,0.,1.)*k.a;gl_FragColor=vec4(k.rgb*a,a);}`;
const DOWN = `precision highp float;uniform sampler2D t;uniform vec2 uOut,uIn;
void main(){vec2 u=gl_FragCoord.xy*uOut;gl_FragColor=.25*(texture2D(t,u+uIn*vec2(1.,1.))+texture2D(t,u+uIn*vec2(-1.,1.))+texture2D(t,u+uIn*vec2(1.,-1.))+texture2D(t,u-uIn));}`;
const BLUR = `precision highp float;uniform sampler2D t;uniform vec2 uOut,uDir;
void main(){vec2 u=gl_FragCoord.xy*uOut;gl_FragColor=texture2D(t,u)*.227027
+(texture2D(t,u+uDir*1.384615)+texture2D(t,u-uDir*1.384615))*.316216
+(texture2D(t,u+uDir*3.230769)+texture2D(t,u-uDir*3.230769))*.070270;}`;
const GLASS = `precision highp float;
uniform vec2 uRes,uL,uSpin;uniform float uPx,uMag,uJoin,uGlow,uCore,uGap,uEdge,uTime,uWave,uWaveR,uWater;
uniform vec4 uS0,uS1,uS2,uQ0,uQ1,uQ2;uniform vec3 uLens,uCool,uMid,uWarm;
uniform sampler2D uE,uB1,uB2,uB3;
vec3 M;                                              // of the piece we are in: shoulder width, clearness, darkness
float box(vec2 p,vec4 s,float r){vec2 q=abs(p-s.xy)-s.zw+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
float field(vec2 p){                                 // distance to the glass; pieces that come close flow together
  float a=box(p,uS0,uQ0.x),b=box(p,uS1,uQ1.x),c=box(p,uS2,uQ2.x),k=uJoin;
  float w=clamp(.5+.5*(b-a)/k,0.,1.),h=max(k-abs(a-b),0.)/k,d=min(a,b)-h*h*k*.25;
  M=mix(uQ1.yzw,uQ0.yzw,w);
  w=clamp(.5+.5*(c-d)/k,0.,1.);h=max(k-abs(d-c),0.)/k;d=min(d,c)-h*h*k*.25;
  M=mix(uQ2.yzw,M,w);return d;
}
float water(vec2 p){                                 // light that moves on the bottom of a glass of water
  vec2 q=p*2.3-250.,i=q;float c=1.;
  for(int n=0;n<4;n++){float t=uTime*(1.-3.5/float(n+1));i=q+vec2(cos(t-i.x)+sin(t+i.y),sin(t-i.y)+cos(t+i.x));c+=1./length(vec2(q.x/(sin(i.x+t)/.005),q.y/(cos(i.y+t)/.005)));}
  c=1.17-pow(c*.25,1.4);return min(pow(abs(c),8.),1.6);
}
// The dark table and the light around the lens. Everything here is measured from the outline of the glass itself, so
// the halo stays on the edge while the glass moves, stretches or is pressed. in_: seen through the clear lens.
vec3 table(vec2 p,float in_){
  vec2 v=(p-uLens.xy)/uLens.z;float r=length(v);vec2 u=v/max(r,.001);
  r=mix(r,1.+box(p,uS0,uQ0.x)/uLens.z,uQ0.z);
  vec3 c=mix(vec3(.0150,.0200,.0470),vec3(.0070,.0085,.0230),clamp(p.y/uRes.y,0.,1.));
  float m=dot(u,uSpin),ring=exp(-pow((r-1.02)/.155,2.));
  vec3 tint=mix(uMid,m>0.?uCool:uWarm,smoothstep(0.,.85,abs(m)));
  c+=tint*ring*uGlow*.78*(.62+.38*abs(m));           // the same width all the way round
  c+=mix(uMid,tint,.35)*exp(-r*r*.62)*uGlow*.22;
  vec2 q=v+uL*.34*in_,k=q+uL*.22*in_;                // inside, the light lies away from the lamp
  float a=mix(r*r,dot(q,q),in_),b=mix(r*r,dot(k,k),in_);
  c+=uMid*exp(-a*1.9)*uCore*.95+uCool*exp(-b*4.6)*uCore*.22;
  if(uWater>.02&&r<1.05)c+=mix(uMid,uCool,.72)*water(v)*exp(-a)*uWater;
  if(uWave>.002)c+=mix(uCool,uMid,.35)*exp(-pow((r-uWaveR)/.085,2.))*uWave;   // the ring that a press sends out
  return c;
}
vec3 under(vec2 p,float soft,float in_){
  vec2 u=vec2(p.x,uRes.y-p.y)/uRes;
  vec3 e=texture2D(uE,u).rgb,a=texture2D(uB1,u).rgb,b=texture2D(uB2,u).rgb,c=texture2D(uB3,u).rgb;
  return table(p,in_)+mix(e*1.3+a*.30,a*.45+b*.55,soft)+b*.50+c*.62;
}
vec3 sky(vec3 r,float spot){                         // what the glass mirrors: one soft lamp, one coloured light opposite
  float k=max(dot(r,normalize(vec3(uL*.86,.60))),0.),f=max(dot(r,normalize(vec3(-uL*.92,.46))),0.);
  return vec3(.90,.96,1.)*(pow(k,14.)*.85+pow(k,70.)*2.6*spot)+mix(uMid,uCool,.55)*pow(f,9.)*1.15+vec3(.035,.055,.12);
}
void main(){
  vec2 p=vec2(gl_FragCoord.x,uRes.y*uPx-gl_FragCoord.y)/uPx;
  float d=field(p);vec3 m=M;
  vec3 o=under(p,0.,0.);
  float sh=field(p+uL*vec2(5.,10.));                 // the buttons throw a shadow; the lens is a light and throws none
  o*=1.-.66*exp(-max(sh,0.)/15.)*step(0.,d)*(1.-M.y);
  o*=1.-.58*exp(-max(d,0.)/4.)*step(0.,d)*uQ0.z;     // a thin dark line keeps the edge of the lens clean
  float cov=clamp(.5-d*uPx,0.,1.);
  if(cov>0.){
    vec2 g=vec2(field(p+vec2(.75,0.))-field(p-vec2(.75,0.)),field(p+vec2(0.,.75))-field(p-vec2(0.,.75)));
    g/=max(length(g),.0001);
    float bev=m.x,clear=m.y,dark=m.z,t=clamp(-d/bev,0.,1.),u=1.-t;
    float h=pow(max(1.-pow(u,2.4),0.),1./2.4),s=min(pow(u,1.4)*pow(max(h,.05),-1.4),5.);
    vec3 n=normalize(vec3(g*s,1.)),I=vec3(0.,0.,-1.);
    float deep=bev*.95*h+uGap*mix(.35,1.,clear);
    vec2 mag=(p-uLens.xy)*uMag*clear;
    vec3 col,b=refract(I,n,1./1.46);
    vec2 pg=p+b.xy/-b.z*deep-mag;
    if(clear>.02){
      vec3 a=refract(I,n,1./1.37),c=refract(I,n,1./1.57);
      col=vec3(under(p+a.xy/-a.z*deep-mag,1.-clear,clear).r,under(pg,1.-clear,clear).g,under(p+c.xy/-c.z*deep-mag,1.-clear,clear).b);
    }else col=under(pg,1.,0.);
    float milk=1.-clear;
    col=mix(col,vec3(.0165,.0225,.0520),dark);
    col+=milk*mix(vec3(.050,.062,.100),vec3(.012,.016,.030),dark*.9);
    float F=.03+.97*pow(1.-n.z,4.),facing=dot(g,uL);
    col=col*(1.-F*.55)+sky(reflect(I,n),clear)*(mix(.05,.15,clear)+F)*mix(.62,1.,clear);
    // light runs along inside the edge and splits into its colours; most of it leaves on the side away from the lamp
    float e=-d/max(uLens.z,1.);
    vec3 band=exp(-pow((vec3(e)-vec3(.050,.064,.080))/vec3(.036,.042,.050),vec3(2.)));
    float turn=.5+.5*dot(g,uSpin);
    vec3 hue=mix(uWarm*1.25,uCool*1.15,smoothstep(.25,.75,turn));
    col+=band*hue*clear*uEdge*(.22+.95*pow(max(-facing,0.),1.5)+.55*pow(max(facing,0.),2.2));
    col+=mix(uCool,vec3(1.),.35)*pow(max(-facing,0.),3.)*pow(u,3.4)*mix(.10,.85,clear);
    col+=vec3(.90,.96,1.)*smoothstep(1.4,.2,-d)*(mix(.10,.31,clear)+.95*pow(max(facing,0.),1.5)+.55*pow(max(-facing,0.),2.4));
    o=mix(o,col,cov);
  }
  o=1.-exp(-o*1.55);
  o+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)*.0062;
  gl_FragColor=vec4(o,1.);
}`;

window.LJGlass = function (canvas, software) {
  const gl = canvas.getContext('webgl', {alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: !software});
  if (!gl) return null;
  const FLOATS = 10, MAX = 2600, data = new Float32Array(MAX * 6 * FLOATS);
  let W = 0, H = 0, sizes = [], P, quad, bars;

  function program(v, f) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return {p, u, at: name => gl.getAttribLocation(p, name)};
  }
  function target(w, h) {
    const t = gl.createTexture(), f = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return {t, f, w, h};
  }
  function build() {
    P = {bar: program(BAR_V, BAR_F), down: program(QUAD, DOWN), blur: program(QUAD, BLUR), glass: program(QUAD, GLASS)};
    quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    bars = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bars);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    W = H = 0; sizes = [];
  }
  build();

  function fit(w, h) {
    if (w === W && h === H) return;
    for (const s of sizes) for (const t of s) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); }
    canvas.width = W = w; canvas.height = H = h;
    const q = n => [Math.max(1, Math.round(w / n)), Math.max(1, Math.round(h / n))];
    sizes = [[target(w, h)]].concat([2, 4, 8].map(n => [target(...q(n)), target(...q(n))]));
  }
  function full(pr, to) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.f : null);
    gl.viewport(0, 0, to ? to.w : W, to ? to.h : H);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    const a = pr.at('a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  const CORNER = [-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1];

  /* s: w,h,px · bars [[x,y,halfW,halfH,r,g,b,a],…] · shapes ×3 {x,y,w,h,r,bevel,clear,dark} · lens [x,y,r] · light, spin, colours */
  function draw(s) {
    if (gl.isContextLost()) return;
    fit(Math.max(1, Math.round(s.w * s.px)), Math.max(1, Math.round(s.h * s.px)));
    gl.disable(gl.DEPTH_TEST); gl.activeTexture(gl.TEXTURE0);
    // 1. the sound
    const n = Math.min(s.bars.length, MAX); let o = 0;
    for (let i = 0; i < n; i++) { const b = s.bars[i]; for (let v = 0; v < 6; v++) { data[o++] = CORNER[v * 2]; data[o++] = CORNER[v * 2 + 1]; for (let j = 0; j < 8; j++) data[o++] = b[j]; } }
    const E = sizes[0][0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, E.f); gl.viewport(0, 0, E.w, E.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (n) {
      gl.useProgram(P.bar.p); gl.uniform2f(P.bar.u.uRes, s.w, s.h); gl.uniform1f(P.bar.u.uPx, s.px);
      gl.bindBuffer(gl.ARRAY_BUFFER, bars); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, o));
      let at = 0;
      for (const [name, size] of [['a', 2], ['b', 4], ['c', 4]]) { const l = P.bar.at(name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, FLOATS * 4, at * 4); at += size; }
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArrays(gl.TRIANGLES, 0, n * 6); gl.disable(gl.BLEND);
      for (const name of ['a', 'b', 'c']) gl.disableVertexAttribArray(P.bar.at(name));
    }
    // 2. its glow, at three sizes
    let from = E;
    for (let i = 1; i < 4; i++) {
      const [a, b] = sizes[i];
      gl.useProgram(P.down.p); gl.bindTexture(gl.TEXTURE_2D, from.t); gl.uniform2f(P.down.u.uOut, 1 / a.w, 1 / a.h); gl.uniform2f(P.down.u.uIn, .75 / from.w, .75 / from.h); full(P.down, a);
      gl.useProgram(P.blur.p); gl.uniform2f(P.blur.u.uOut, 1 / a.w, 1 / a.h);
      gl.bindTexture(gl.TEXTURE_2D, a.t); gl.uniform2f(P.blur.u.uDir, 1 / a.w, 0); full(P.blur, b);
      gl.bindTexture(gl.TEXTURE_2D, b.t); gl.uniform2f(P.blur.u.uDir, 0, 1 / a.h); full(P.blur, a);
      from = a;
    }
    // 3. the table, the glass and everything it bends
    const g = P.glass, u = g.u; gl.useProgram(g.p);
    [['uE', E], ['uB1', sizes[1][0]], ['uB2', sizes[2][0]], ['uB3', sizes[3][0]]].forEach(([name, t], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t.t); gl.uniform1i(u[name], i); });
    gl.uniform2f(u.uRes, s.w, s.h); gl.uniform1f(u.uPx, W / s.w);
    s.shapes.forEach((q, i) => {
      const gone = q.w < 1 || q.h < 1, r = Math.min(q.r, q.w / 2, q.h / 2);
      gl.uniform4f(u['uS' + i], gone ? -9999 : q.x, gone ? -9999 : q.y, gone ? 0 : q.w / 2, gone ? 0 : q.h / 2);
      gl.uniform4f(u['uQ' + i], gone ? 0 : r, Math.max(2, Math.min(q.bevel, q.w / 2, q.h / 2)), q.clear, q.dark || 0);
    });
    gl.uniform3f(u.uLens, s.lens[0], s.lens[1], Math.max(8, s.lens[2]));
    gl.uniform2f(u.uL, s.light[0], s.light[1]); gl.uniform2f(u.uSpin, Math.cos(s.spin), Math.sin(s.spin));
    gl.uniform3fv(u.uCool, s.cool); gl.uniform3fv(u.uMid, s.mid); gl.uniform3fv(u.uWarm, s.warm);
    for (const [name, v] of [['uMag', s.mag], ['uJoin', s.join], ['uGlow', s.glow], ['uCore', s.core], ['uGap', s.gap], ['uEdge', s.edge], ['uTime', s.time], ['uWater', s.water], ['uWave', s.wave[0]], ['uWaveR', s.wave[1]]]) gl.uniform1f(u[name], v);
    full(g, null); gl.activeTexture(gl.TEXTURE0);
  }
  return {draw, name() { const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'webgl'; }, free() { const e = gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); }};
};
})();
