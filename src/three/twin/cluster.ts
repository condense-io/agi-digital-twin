import * as THREE from 'three';
import { TELL_TALES, type TwinFrame } from '@/core/contracts';
import type { EffectSpan } from '@/story/contracts';
import { LAMP_COLOR } from '@/ui/health';
import { drawGlyph } from '@/ui/tellTaleGlyphs';
import { TOKENS } from '@/ui/tokens';
import { dialWarningCount, moreText, pickDialWarning, type DialWarningSpec } from './effects/dial';
import { TONE_COLOR, TONE_GLYPH } from './effects/tones';

const W = 1024;
const H = 384;
const MAX_KMH = 140;
/**
 * Dial-warning banner: right of the speed dial, just under the tell-tale strip, in the part of the screen the
 * steering-wheel rim never hides from the driver's eye (it covers the gear row and the SOC label while shown).
 */
const BANNER = { x: 392, y: 70, w: 608, h: 66, r: 12 } as const;

/**
 * The instrument cluster in front of the steering wheel: a CanvasTexture (1024×384) drawn with the same
 * tokens and glyphs as the HUD, emissive (toneMapped off, ×1.15) so it blooms slightly. Redrawn at ≤ 15 Hz
 * and only while the camera is in the cabin. It sits on the visible model's `screen_cluster` mount
 * (rig.cabin.clusterMount, whose +Z faces the driver's eye). Active 'dial-warning' story effects are drawn as a
 * banner (the most severe one, "+N more" when several are active): the AR dial warning seen from the cabin.
 */
export class ClusterScreen {
  readonly mesh: THREE.Mesh;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private mat: THREE.MeshBasicMaterial;
  private last = -1;
  /** the dial warning on the banner, its "+N more" text, second line and fitted title size (set on change only) */
  private warn: EffectSpan | null = null;
  private warnMore = '';
  private warnLine = '';
  private warnFont = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false });
    this.mat.color.setScalar(1.15);
    const g = new THREE.PlaneGeometry(0.34, 0.1275);
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.name = 'cluster_screen';
    this.mesh.visible = false;
    this.draw(null);
  }

  attach(mount: THREE.Object3D | null) {
    if (this.mesh.parent === mount) return;
    this.mesh.parent?.remove(this.mesh);
    mount?.add(this.mesh);
  }

  /**
   * `effects`: the story effects active now (the same array while unchanged). The most severe 'dial-warning' is
   * drawn as a banner; a change of warning redraws at once, otherwise the cluster redraws at ≤ 15 Hz while active.
   */
  update(frame: TwinFrame, wallNow: number, active: boolean, effects: readonly EffectSpan[] = []) {
    const w = pickDialWarning(effects);
    const more = w ? moreText(dialWarningCount(effects) - 1) : '';
    const changed = w !== this.warn || more !== this.warnMore;
    if (changed) {
      this.warn = w;
      this.warnMore = more;
      const d = w ? (w.effect as DialWarningSpec) : null;
      this.warnLine = d ? (d.dtc && d.detail ? `${d.dtc} · ${d.detail}` : (d.dtc ?? d.detail ?? '')) : '';
      this.warnFont = 0;
    }
    this.mesh.visible = active;
    if (!active) return;
    if (!changed && wallNow - this.last < 1 / 15) return;
    this.last = wallNow;
    this.draw(frame);
  }

  private draw(f: TwinFrame | null) {
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, W, H);
    const bg = c.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#071328');
    bg.addColorStop(1, '#03070f');
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(140,180,255,0.18)';
    c.lineWidth = 3;
    c.strokeRect(1.5, 1.5, W - 3, H - 3);

    // measured speed = mean of available wheel speeds (what a naïve cluster shows); twin = estimate
    const ws = f?.sensors.filter((s) => s.id.startsWith('ws.') && s.measured !== null) ?? [];
    const measured = ws.length ? Math.abs(ws.reduce((a, s) => a + (s.measured ?? 0), 0) / ws.length) : null;
    const twin = f ? Math.abs(f.speedKmh) : 0;

    // speed dial
    const cx = 210;
    const cy = 226;
    const R = 150;
    const a0 = Math.PI * 0.8;
    const a1 = Math.PI * 2.2;
    const ang = (v: number) => a0 + (a1 - a0) * Math.min(1, Math.max(0, v / MAX_KMH));
    c.lineCap = 'round';
    c.lineWidth = 10;
    c.strokeStyle = '#13284a';
    c.beginPath();
    c.arc(cx, cy, R, a0, a1);
    c.stroke();
    c.strokeStyle = TOKENS.accent;
    c.beginPath();
    c.arc(cx, cy, R, a0, ang(measured ?? 0));
    c.stroke();
    c.lineWidth = 3;
    c.strokeStyle = '#6E809E';
    c.fillStyle = TOKENS.textMid;
    c.font = "500 20px 'IBM Plex Mono', monospace";
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let v = 0; v <= MAX_KMH; v += 20) {
      const a = ang(v);
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * (R - 22), cy + Math.sin(a) * (R - 22));
      c.lineTo(cx + Math.cos(a) * (R - 12), cy + Math.sin(a) * (R - 12));
      c.stroke();
      c.fillText(String(v), cx + Math.cos(a) * (R - 44), cy + Math.sin(a) * (R - 44));
    }
    const needle = (v: number, color: string, w: number, len: number) => {
      const a = ang(v);
      c.strokeStyle = color;
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * 26, cy + Math.sin(a) * 26);
      c.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      c.stroke();
    };
    needle(twin, TOKENS.twin, 4, R - 4);
    if (measured !== null) needle(measured, TOKENS.textHi, 6, R - 18);
    c.fillStyle = TOKENS.textHi;
    c.font = "600 64px 'Inter Variable', 'Inter', sans-serif";
    c.fillText(measured === null ? '—' : Math.round(measured).toString(), cx, cy + 4);
    c.font = "500 20px 'IBM Plex Mono', monospace";
    c.fillStyle = TOKENS.textMid;
    c.fillText('km/h', cx, cy + 50);
    c.fillStyle = TOKENS.twin;
    c.fillText(`twin ${Math.round(twin)}`, cx, cy + 82);

    // gear
    const gears = ['P', 'R', 'N', 'D'] as const;
    c.font = "600 44px 'IBM Plex Mono', monospace";
    gears.forEach((g, i) => {
      const x = 470 + i * 58;
      const on = f?.gear === g;
      c.fillStyle = on ? TOKENS.textHi : '#2a3c5c';
      c.fillText(g, x, 150);
      if (on) {
        c.fillStyle = TOKENS.accent;
        c.fillRect(x - 18, 182, 36, 4);
      }
    });
    c.font = "500 20px 'IBM Plex Mono', monospace";
    c.fillStyle = TOKENS.textMid;
    c.fillText(f ? f.mode : '', 557, 228);

    // SOC + power
    const soc = f ? f.battery.soc : 0;
    const px = 730;
    c.textAlign = 'left';
    c.fillStyle = TOKENS.textMid;
    c.fillText('SOC', px, 112);
    c.fillStyle = TOKENS.textHi;
    c.font = "600 40px 'IBM Plex Mono', monospace";
    c.fillText(`${(soc * 100).toFixed(1)}%`, px, 156);
    c.fillStyle = '#13284a';
    c.fillRect(px, 186, 250, 12);
    c.fillStyle = TOKENS.accent;
    c.fillRect(px, 186, 250 * Math.max(0, Math.min(1, soc)), 12);
    const kw = f ? f.battery.powerKw : 0;
    c.font = "500 20px 'IBM Plex Mono', monospace";
    c.fillStyle = TOKENS.textMid;
    c.fillText(kw < 0 ? 'REGEN' : 'POWER', px, 236);
    c.fillStyle = TOKENS.textHi;
    c.fillText(`${kw < 0 ? '−' : ''}${Math.abs(kw).toFixed(1)} kW`, px + 100, 236);
    const mid = px + 125;
    c.fillStyle = '#13284a';
    c.fillRect(px, 254, 250, 8);
    c.fillStyle = kw < 0 ? TOKENS.twin : TOKENS.textHi;
    const w = Math.min(125, (Math.abs(kw) / 100) * 125);
    c.fillRect(kw < 0 ? mid - w : mid, 254, w, 8);

    // tell-tale strip (same mapping as the HUD)
    // every slot fits between the dial and the right edge (15 lamps since the expanded suite)
    const step = Math.min(58, (W - 24 - 300 - 40) / Math.max(1, TELL_TALES.length - 1));
    TELL_TALES.forEach((id, i) => {
      const st = f?.tellTales[id] ?? 'OFF';
      const x = 300 + i * step;
      const col = st === 'OFF' ? 'rgba(232,238,248,0.22)' : LAMP_COLOR[st];
      drawGlyph(c, id, x, 22, 40, col, st === 'NOT_AVAILABLE');
    });
    c.font = "500 16px 'IBM Plex Mono', monospace";
    c.fillStyle = '#4f6283';
    c.textAlign = 'right';
    c.fillText('SYNTHETIC', W - 24, H - 22);
    if (this.warn) this.drawWarning(this.warn.effect as DialWarningSpec);
    this.tex.needsUpdate = true;
  }

  /** The dial-warning banner: tone border, glyph, optional tell-tale, fitted title, DTC / detail line, "+N more". */
  private drawWarning(d: DialWarningSpec) {
    const c = this.ctx;
    const col = TONE_COLOR[d.tone];
    const b = BANNER;
    c.save();
    c.beginPath();
    c.roundRect(b.x, b.y, b.w, b.h, b.r);
    c.globalAlpha = 0.9;
    c.fillStyle = TOKENS.void;
    c.fill();
    c.globalAlpha = 1;
    c.lineWidth = 3;
    c.strokeStyle = col;
    c.stroke();
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    c.fillStyle = col;
    c.font = "600 34px 'Inter Variable', 'Inter', sans-serif";
    c.fillText(TONE_GLYPH[d.tone], b.x + 30, b.y + b.h / 2);
    let x = b.x + 56;
    if (d.lamp) {
      drawGlyph(c, d.lamp, x, b.y + 11, 44, col);
      x += 56;
    }
    const maxW = b.x + b.w - 20 - x - (this.warnMore ? 110 : 0);
    if (!this.warnFont) {
      let size = 28;
      for (; size > 20; size -= 2) {
        c.font = `600 ${size}px 'Inter Variable', 'Inter', sans-serif`;
        if (c.measureText(d.title).width <= maxW) break;
      }
      this.warnFont = size;
    }
    c.textAlign = 'left';
    c.fillStyle = TOKENS.textHi;
    c.font = `600 ${this.warnFont}px 'Inter Variable', 'Inter', sans-serif`;
    c.fillText(d.title, x, b.y + (this.warnLine ? 22 : b.h / 2), maxW);
    if (this.warnLine) {
      c.fillStyle = TOKENS.textMid;
      c.font = "500 20px 'IBM Plex Mono', monospace";
      c.fillText(this.warnLine, x, b.y + 48, b.x + b.w - 20 - x);
    }
    if (this.warnMore) {
      c.textAlign = 'right';
      c.fillStyle = TOKENS.textMid;
      c.font = "500 20px 'IBM Plex Mono', monospace";
      c.fillText(this.warnMore, b.x + b.w - 18, b.y + 22);
    }
    c.restore();
  }

  dispose() {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.tex.dispose();
  }
}
