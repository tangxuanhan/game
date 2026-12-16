class TacticalAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private volume = 0.85;
  private lastPlayed: Record<string, number> = {};

  public setMuted(muted: boolean) {
    this.muted = muted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
  }

  public getVolume(): number {
    return this.volume;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.volume <= 0.005) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private canPlay(key: string, minIntervalMs: number): boolean {
    const now = performance.now();
    const prev = this.lastPlayed[key] ?? 0;
    if (now - prev < minIntervalMs) return false;
    this.lastPlayed[key] = now;
    return true;
  }

  private playNoiseBurst(duration: number, filterFreq: number, filterType: BiquadFilterType, gainAmount: number) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, ctx.currentTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.001, gainAmount * this.volume), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();
  }

  public playRifle() {
    if (!this.canPlay('rifle', 75)) return;
    this.playNoiseBurst(0.075, 1600, 'bandpass', 0.06);
  }

  public playHmg() {
    if (!this.canPlay('hmg', 60)) return;
    this.playNoiseBurst(0.09, 900, 'lowpass', 0.08);
  }

  public playSniper() {
    if (!this.canPlay('sniper', 180)) return;
    this.playNoiseBurst(0.16, 2200, 'highpass', 0.11);
  }

  public playRocket() {
    if (!this.canPlay('rocket', 220)) return;
    this.playNoiseBurst(0.28, 650, 'bandpass', 0.12);
  }

  public playAutocannon() {
    if (!this.canPlay('autocannon', 95)) return;
    this.playNoiseBurst(0.11, 520, 'bandpass', 0.10);
  }

  public playGrenadeLauncher() {
    if (!this.canPlay('grenade_launcher', 180)) return;
    this.playNoiseBurst(0.14, 380, 'lowpass', 0.11);
  }

  public playShotgun() {
    if (!this.canPlay('shotgun', 140)) return;
    this.playNoiseBurst(0.16, 1100, 'bandpass', 0.14);
  }

  public playJavelin() {
    if (!this.canPlay('javelin', 260)) return;
    this.playNoiseBurst(0.32, 920, 'bandpass', 0.12);
    const ctx = this.ensureContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(520, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(Math.max(0.001, 0.05 * this.volume), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.21);
  }

  public playHellfire() {
    if (!this.canPlay('hellfire', 260)) return;
    this.playNoiseBurst(0.28, 1250, 'bandpass', 0.11);
  }

  public playTankCannon() {
    if (!this.canPlay('tank_cannon', 280)) return;
    this.playNoiseBurst(0.42, 220, 'lowpass', 0.20);
    const ctx = this.ensureContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(38, ctx.currentTime + 0.22);
    gain.gain.setValueAtTime(Math.max(0.001, 0.16 * this.volume), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  }

  public playHowitzer() {
    if (!this.canPlay('howitzer', 450)) return;
    this.playNoiseBurst(0.55, 170, 'lowpass', 0.24);
    const ctx = this.ensureContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(28, ctx.currentTime + 0.32);
    gain.gain.setValueAtTime(Math.max(0.001, 0.18 * this.volume), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.34);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  }

  public playCram() {
    if (!this.canPlay('cram', 55)) return;
    this.playNoiseBurst(0.06, 1350, 'bandpass', 0.065);
  }

  public playBuildComplete() {
    if (!this.canPlay('build_complete', 250)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [440, 554.37, 659.25].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.06);
      gain.gain.setValueAtTime(Math.max(0.001, 0.055 * this.volume), now + idx * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.13);
    });
  }

  public playExplosion() {
    if (!this.canPlay('explosion', 140)) return;
    this.playNoiseBurst(0.45, 280, 'lowpass', 0.18);
  }

  public playSmoke() {
    if (!this.canPlay('smoke', 200)) return;
    this.playNoiseBurst(0.35, 2400, 'bandpass', 0.08);
  }

  public playOrderConfirm() {
    if (!this.canPlay('order', 90)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.055);
    gain.gain.setValueAtTime(Math.max(0.001, 0.05 * this.volume), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.065);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.07);
  }

  public playSectorCaptured(friendly: boolean) {
    if (!this.canPlay('sector', 400)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = friendly ? [523.25, 659.25] : [330, 261.63];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(Math.max(0.001, 0.07 * this.volume), now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.19);
    });
  }

  public playReload() {
    if (!this.canPlay('reload', 350)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [320, 480].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, now + idx * 0.07);
      gain.gain.setValueAtTime(Math.max(0.001, 0.025 * this.volume), now + idx * 0.07);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.04);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.07);
      osc.stop(now + idx * 0.07 + 0.045);
    });
  }

  public playRicochet() {
    if (!this.canPlay('ricochet', 140)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1950 + Math.random() * 500, now);
    osc.frequency.exponentialRampToValueAtTime(820, now + 0.11);
    gain.gain.setValueAtTime(Math.max(0.001, 0.04 * this.volume), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playPromote() {
    if (!this.canPlay('promote', 400)) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [587.33, 739.99, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.065);
      gain.gain.setValueAtTime(Math.max(0.001, 0.05 * this.volume), now + idx * 0.065);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.065 + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.065);
      osc.stop(now + idx * 0.065 + 0.17);
    });
  }
}

export const tacticalAudio = new TacticalAudioEngine();
