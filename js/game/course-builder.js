import * as THREE from 'three';
import { PALETTE, stripeTexture, checkerTexture, labelSprite } from './textures.js';

const lavaVert = /* glsl */`
  varying vec3 vPos;
  void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vPos = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`;
const lavaFrag = /* glsl */`
  uniform float uTime; uniform float uGray; varying vec3 vPos;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
  float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
  void main(){
    vec2 p = vPos.xz * 2.2;
    float n = noise(p + vec2(uTime*0.3, uTime*0.2))*0.6 + noise(p*2.3 - uTime*0.4)*0.4;
    vec3 col = mix(vec3(0.78,0.05,0.03), vec3(1.0,0.42,0.0), smoothstep(0.3,0.7,n));
    col = mix(col, vec3(1.0,0.92,0.35), smoothstep(0.78,0.95,n));
    float l = dot(col, vec3(0.3,0.59,0.11));
    col = mix(col, vec3(l), uGray);
    gl_FragColor = vec4(col, 0.8);
  }`;

function arch(width, height, colors, label) {
  const g = new THREE.Group();
  const tex = stripeTexture(colors, 10);
  tex.repeat.set(1, height * 2);
  const postMat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity: 0.85, roughness: 0.4 });
  const postGeo = new THREE.CylinderGeometry(0.05, 0.05, height, 12);
  for (const sx of [-1, 1]) {
    const p = new THREE.Mesh(postGeo, postMat);
    p.position.set((sx * width) / 2, height / 2, 0);
    g.add(p);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12),
      new THREE.MeshStandardMaterial({ color: colors[1], emissive: colors[1], emissiveIntensity: 0.3 }));
    ball.position.set((sx * width) / 2, height, 0);
    g.add(ball);
  }
  const top = new THREE.Mesh(new THREE.TorusGeometry(width / 2, 0.05, 10, 32, Math.PI),
    new THREE.MeshStandardMaterial({ color: colors[1], transparent: true, opacity: 0.85 }));
  top.position.y = height;
  g.add(top);
  const sp = labelSprite(label.text, { bg: label.bg, sub: label.sub, width: 1.1 });
  sp.position.y = height + width / 2 + 0.25;
  g.add(sp);
  g.userData.label = sp;
  return g;
}

export function buildCourseScene(model) {
  const root = new THREE.Group();
  const cs = model.cs;
  const animated = [];

  const lavaMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uGray: { value: 0 } },
    vertexShader: lavaVert, fragmentShader: lavaFrag, transparent: true, depthWrite: false,
  });
  const lavaGeo = new THREE.PlaneGeometry(cs, cs); lavaGeo.rotateX(-Math.PI / 2);
  const tileGeo = new THREE.BoxGeometry(cs * 0.92, 0.03, cs * 0.92);
  const tileMats = PALETTE.map((c) => new THREE.MeshStandardMaterial({ color: c, transparent: true, opacity: 0.62, roughness: 0.45 }));
  const startMat = new THREE.MeshStandardMaterial({ map: stripeTexture(['#2ee86b', '#ffffff'], 8), transparent: true, opacity: 0.8 });
  const goalMat = new THREE.MeshStandardMaterial({ map: checkerTexture('#ffffff', '#ffb400', 6), transparent: true, opacity: 0.85 });

  for (let r = 0; r < model.rows; r++) {
    for (let c = 0; c < model.cols; c++) {
      const t = model.type(c, r);
      const { x, z } = model.toLocal(c, r);
      if (t === '#') {
        const m = new THREE.Mesh(lavaGeo, lavaMat); m.position.set(x, 0.004, z); root.add(m);
      } else if (t === 'J') {
        // 岩漿縫：中間 0.44m 是岩漿，兩側是步道
        const halfGeo = new THREE.BoxGeometry(cs * 0.92, 0.03, cs * 0.26);
        for (const s of [-1, 1]) {
          const m = new THREE.Mesh(halfGeo, tileMats[1]); m.position.set(x, 0.015, z + s * cs * 0.36); root.add(m);
        }
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(cs, 0.44).rotateX(-Math.PI / 2), lavaMat);
        strip.position.set(x, 0.006, z); root.add(strip);
        const sign = labelSprite('跳！JUMP', { bg: '#ff7a00', width: 0.8 });
        sign.position.set(x, 0.75, z); root.add(sign);
        animated.push((tt) => { sign.position.y = 0.75 + Math.sin(tt * 4) * 0.08; });
      } else {
        const mat = t === 'S' ? startMat : t === 'G' ? goalMat : tileMats[(c * 3 + r) % tileMats.length];
        const m = new THREE.Mesh(tileGeo, mat); m.position.set(x, 0.015, z); root.add(m);
      }
    }
  }

  // 入口與終點拱門
  const s = model.toLocal(model.sc, model.sr);
  const enter = arch(cs * 0.95, 1.95, ['#ffffff', '#ff3d8b'], { text: '入口 START', bg: '#2ec46b', sub: '' });
  enter.position.set(s.x, 0, s.z + cs * 0.45);
  root.add(enter);

  const gpos = model.toLocal(model.gc, model.gr);
  const goal = arch(cs * 0.95, 1.95, ['#ffd23f', '#7b3cff'], { text: '終點 GOAL', bg: '#ff9f1c', sub: '' });
  goal.position.set(gpos.x, 0, gpos.z);
  root.add(goal);

  // 終點氣球
  for (let i = 0; i < 6; i++) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12),
      new THREE.MeshStandardMaterial({ color: PALETTE[i % PALETTE.length], roughness: 0.25, transparent: true, opacity: 0.9 }));
    b.scale.y = 1.2;
    const side = i < 3 ? -1 : 1;
    const bx = gpos.x + side * (cs * 0.47 + 0.1 + (i % 3) * 0.07);
    const by = 2.15 + (i % 3) * 0.2;
    b.position.set(bx, by, gpos.z + ((i % 3) - 1) * 0.12);
    root.add(b);
    const phase = i * 1.3;
    animated.push((tt) => { b.position.y = by + Math.sin(tt * 1.6 + phase) * 0.06; });
  }

  // 邊界彩色珠串
  const bd = model.bounds();
  const beads = [];
  const step = 0.5;
  for (let x = bd.minX; x <= bd.maxX + 1e-6; x += step) { beads.push([x, bd.minZ], [x, bd.maxZ]); }
  for (let z = bd.minZ + step; z < bd.maxZ - 1e-6; z += step) { beads.push([bd.minX, z], [bd.maxX, z]); }
  const beadMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.045, 10, 8), new THREE.MeshStandardMaterial({ roughness: 0.3 }), beads.length);
  const mtx = new THREE.Matrix4(), col = new THREE.Color();
  beads.forEach(([x, z], i) => {
    mtx.makeTranslation(x, 0.05, z); beadMesh.setMatrixAt(i, mtx);
    beadMesh.setColorAt(i, col.set(PALETTE[i % PALETTE.length]));
  });
  root.add(beadMesh);

  return {
    root,
    update(t) { lavaMat.uniforms.uTime.value = t; animated.forEach((f) => f(t)); },
  };
}
