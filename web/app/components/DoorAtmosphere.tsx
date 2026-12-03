"use client";

import { useEffect, useRef } from "react";

const vertexSource = `
attribute vec2 position;
varying vec2 uv;
void main() {
  uv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}`;

// All distances use the artwork's 1672 × 941 coordinates, including on mobile.
const fragmentSource = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv;
uniform float time;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
}
float fbm(vec2 p) {
  float n = 0.0, amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    n += amplitude * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 9.3;
    amplitude *= 0.5;
  }
  return n;
}
float gaussian(float p) { return exp(-p * p); }

void main() {
  vec2 p = vec2(uv.x * 1672.0, (1.0 - uv.y) * 941.0);
  if (p.x < 690.0 || p.y < 360.0) { gl_FragColor = vec4(0.0); return; }
  float dx = p.x - 1158.0;
  float distance = abs(dx);
  float breath = 0.65 + 0.25 * sin(time * 0.78) + 0.10 * sin(time * 1.13);

  // Advection runs away from the threshold; the floor sheet widens in perspective.
  float floorY = 728.0 + distance * (dx < 0.0 ? 0.22 : 0.14);
  vec2 flow = vec2(distance * 0.013 - time * 0.23, (p.y - floorY) * 0.046);
  float curl = fbm(flow * 0.63 + vec2(0.0, -time * 0.045));
  float billow = fbm(flow + vec2(curl * 2.8, curl * 1.9));
  float strands = fbm(flow * vec2(1.3, 2.7) + billow * 2.0);
  float floorEnvelope = gaussian((p.y - floorY + (curl - 0.5) * 40.0) / (21.0 + distance * 0.075));
  float spread = exp(-distance / 285.0) * smoothstep(690.0, 880.0, p.x);
  float floorFog = floorEnvelope * spread * smoothstep(0.28, 0.72, billow) * (0.45 + strands);

  // Thin wisps rise just outside the illuminated jamb, fed by the same moving field.
  float height = max(0.0, 722.0 - p.y);
  float plumeX = 1140.0 - height * 0.10 + sin(height * 0.035 - time * 0.55) * (5.0 + height * 0.025);
  vec2 rising = vec2((p.x - plumeX) * 0.045, p.y * 0.019 + time * 0.20);
  float plumeNoise = fbm(rising + fbm(rising * 0.65) * 2.0);
  float plume = gaussian((p.x - plumeX) / (25.0 + height * 0.10))
    * exp(-height / 148.0) * (1.0 - smoothstep(700.0, 758.0, p.y))
    * smoothstep(0.27, 0.73, plumeNoise);

  float warmth = gaussian(dx / 120.0) * gaussian((p.y - 701.0) / 145.0);
  vec3 fogColor = mix(vec3(0.68, 0.74, 0.77), vec3(1.0, 0.79, 0.46), warmth);
  float fog = floorFog * 0.65 + plume * 0.43;

  // Light remains anchored to the slit and its reflection, never to the screen.
  float slit = gaussian((p.x - 1158.0) / 25.0)
    * smoothstep(408.0, 492.0, p.y) * (1.0 - smoothstep(718.0, 762.0, p.y));
  float threshold = gaussian(dx / 89.0) * gaussian((p.y - 724.0) / 26.0);
  float reflection = gaussian((dx + (p.y - 724.0) * 0.08) / 32.0)
    * smoothstep(724.0, 745.0, p.y) * exp(-max(0.0, p.y - 745.0) / 105.0);
  float halo = gaussian(dx / 86.0) * gaussian((p.y - 602.0) / 155.0);
  float light = (slit * 0.12 + threshold * 0.25 + reflection * 0.075 + halo * 0.08) * breath;
  vec3 color = fogColor * fog + vec3(1.0, 0.75, 0.38) * light;
  // Fade only the entrance; the noise field itself has no loop or reset seam.
  color *= smoothstep(0.0, 2.0, time);
  gl_FragColor = vec4(color, 1.0);
}`;

export default function DoorAtmosphere() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let dispose: (() => void) | undefined;

    const start = () => {
      dispose?.();
      dispose = undefined;
      if (motion.matches) return;
      canvas.style.removeProperty("visibility");
      const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
      if (!gl) return;

      const shaders: WebGLShader[] = [];
      const compile = (type: number, source: string) => {
        const shader = gl.createShader(type);
        if (!shader) return null;
        shaders.push(shader);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
      };
      const vertex = compile(gl.VERTEX_SHADER, vertexSource);
      const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
      const program = gl.createProgram();
      const buffer = gl.createBuffer();
      const release = () => {
        shaders.forEach(shader => gl.deleteShader(shader));
        if (buffer) gl.deleteBuffer(buffer);
        if (program) gl.deleteProgram(program);
      };
      if (!vertex || !fragment || !program || !buffer) { release(); return; }
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { release(); return; }
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, "position");
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      const clock = gl.getUniformLocation(program, "time");
      // Soft mist needs no retina-sized framebuffer. Bound GPU work on large screens.
      const resize = () => {
        canvas.width = Math.min(1000, Math.round(canvas.getBoundingClientRect().width));
        canvas.height = Math.round(canvas.width * 941 / 1672);
        gl.viewport(0, 0, canvas.width, canvas.height);
      };
      resize();
      const sizes = new ResizeObserver(resize);
      sizes.observe(canvas);
      let visible = false, frame = 0, previous = 0, elapsed = 0;
      const render = (now: number) => {
        if (now - previous >= 1000 / 30) {
          elapsed += previous ? Math.min((now - previous) / 1000, 0.1) : 0;
          previous = now;
          gl.uniform1f(clock, elapsed);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        }
        frame = requestAnimationFrame(render);
      };
      const sync = () => {
        cancelAnimationFrame(frame);
        previous = 0;
        if (visible && !document.hidden) frame = requestAnimationFrame(render);
      };
      const intersection = new IntersectionObserver(entries => {
        visible = entries[0].isIntersecting;
        sync();
      });
      intersection.observe(canvas.parentElement!);
      document.addEventListener("visibilitychange", sync);
      const lost = (event: Event) => {
        event.preventDefault();
        dispose?.();
        dispose = undefined;
        canvas.style.visibility = "hidden";
      };
      canvas.addEventListener("webglcontextlost", lost);
      dispose = () => {
        cancelAnimationFrame(frame);
        sizes.disconnect();
        intersection.disconnect();
        document.removeEventListener("visibilitychange", sync);
        canvas.removeEventListener("webglcontextlost", lost);
        release();
      };
    };
    start();
    motion.addEventListener("change", start);
    return () => { dispose?.(); motion.removeEventListener("change", start); };
  }, []);

  return <canvas ref={canvasRef} className="boundary-scene-art door-atmosphere" width="1000" height="563" />;
}
