import type {
  AspectRatio,
  CaptionSegment,
  CaptionThemeConfig,
  ReframeMode,
} from '../types/studio';

interface ExportRenderOptions {
  videoUrl?: string;
  coverImageUrl?: string;
  audioBase64?: string;
  startSec: number;
  endSec: number;
  aspectRatio: AspectRatio;
  reframeMode: ReframeMode;
  reframeFocusX: number;
  segments: CaptionSegment[];
  captionTheme: CaptionThemeConfig;
  title: string;
  onProgress: (pct: number) => void;
}

function getDimensions(aspectRatio: AspectRatio): { width: number; height: number } {
  if (aspectRatio === '9:16') return { width: 1080, height: 1920 };
  if (aspectRatio === '1:1') return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function drawCaptionsOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTimeSec: number,
  segments: CaptionSegment[],
  theme: CaptionThemeConfig
) {
  const activeSeg = segments.find(
    (s) => currentTimeSec >= s.startSec && currentTimeSec <= s.endSec
  );
  if (!activeSeg) return;

  // Optimized subtitle font size reduced by 22-25% for sleek viral Shorts formatting (never covers faces/gameplay)
  const baseSize = Math.round(width * 0.038 * (theme.fontScale || 1));
  const fontFamily =
    theme.styleId === 'minimal-editorial'
      ? '"Plus Jakarta Sans", system-ui, sans-serif'
      : '"Outfit", system-ui, sans-serif';
  const weight = theme.styleId === 'minimal-editorial' ? '700' : '900';

  ctx.save();
  ctx.font = `${weight} ${baseSize}px ${fontFamily}`;
  ctx.textBaseline = 'middle';

  const maxLineWidth = width * 0.84;
  const words = activeSeg.words.length
    ? activeSeg.words
    : activeSeg.text.split(/\s+/).map((w) => ({
        text: w,
        startSec: activeSeg.startSec,
        endSec: activeSeg.endSec,
        emphasis: false,
      }));

  // Group into wrapped lines
  type LineWord = { text: string; active: boolean; spoken: boolean; emphasis?: boolean; width: number };
  const lines: LineWord[][] = [];
  let currentLine: LineWord[] = [];
  let currentWidth = 0;
  const spaceW = ctx.measureText(' ').width * 1.1;

  for (const w of words) {
    const label = theme.uppercase ? w.text.toUpperCase() : w.text;
    const wWidth = ctx.measureText(label).width;
    const active = currentTimeSec >= w.startSec && currentTimeSec <= w.endSec;
    const spoken = currentTimeSec > w.endSec;

    if (currentLine.length > 0 && currentWidth + spaceW + wWidth > maxLineWidth) {
      lines.push(currentLine);
      currentLine = [{ text: label, active, spoken, emphasis: w.emphasis, width: wWidth }];
      currentWidth = wWidth;
    } else {
      currentLine.push({ text: label, active, spoken, emphasis: w.emphasis, width: wWidth });
      currentWidth += (currentLine.length > 1 ? spaceW : 0) + wWidth;
    }
  }
  if (currentLine.length > 0) lines.push(currentLine);

  const lineHeight = baseSize * 1.28;
  const totalHeight = lines.length * lineHeight;
  // Positioned lower-third (~77% height) comfortably above YouTube Shorts bottom UI without blocking streamer faces
  let anchorY = height * 0.77;
  if (theme.position === 'top') anchorY = height * 0.22;
  if (theme.position === 'middle') anchorY = height * 0.52;

  const startY = anchorY - totalHeight / 2 + lineHeight / 2;

  // Broadcast box backdrop
  if (theme.styleId === 'broadcast-box') {
    const maxW = Math.max(
      ...lines.map((ln) => ln.reduce((s, w) => s + w.width, 0) + (ln.length - 1) * spaceW)
    );
    ctx.fillStyle = 'rgba(9, 10, 13, 0.88)';
    drawRoundedRect(
      ctx,
      width / 2 - maxW / 2 - 20,
      startY - lineHeight / 2 - 10,
      maxW + 40,
      totalHeight + 20,
      12
    );
    ctx.fill();
  }

  // Speaker label if enabled
  if (theme.showSpeakerLabel && activeSeg.speaker) {
    ctx.save();
    ctx.font = `700 ${Math.round(baseSize * 0.44)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = theme.accentColor || '#FFE600';
    ctx.textAlign = 'center';
    ctx.fillText(activeSeg.speaker.toUpperCase(), width / 2, startY - lineHeight * 0.85);
    ctx.restore();
  }

  lines.forEach((line, lineIdx) => {
    const totalLineW =
      line.reduce((acc, item) => acc + item.width, 0) + Math.max(0, line.length - 1) * spaceW;
    let cursorX = width / 2 - totalLineW / 2;
    const y = startY + lineIdx * lineHeight;

    line.forEach((word) => {
      // High-contrast outline on all words ensures razor-sharp legibility over any bright or chaotic video frame
      ctx.lineWidth = Math.max(4, Math.round(baseSize * 0.16));
      ctx.strokeStyle = 'rgba(0,0,0,0.96)';
      ctx.lineJoin = 'round';
      ctx.strokeText(word.text, cursorX, y);

      if (theme.styleId === 'karaoke' && word.active) {
        ctx.fillStyle = theme.accentColor || '#FFE600';
        drawRoundedRect(
          ctx,
          cursorX - 8,
          y - baseSize * 0.58,
          word.width + 16,
          baseSize * 1.16,
          8
        );
        ctx.fill();
        ctx.fillStyle = '#090A0D';
      } else if (word.active || (word.emphasis && theme.styleId === 'bold-pop')) {
        ctx.shadowColor = theme.accentColor || '#FFE600';
        ctx.shadowBlur = 12;
        ctx.fillStyle = theme.accentColor || '#FFE600';
      } else if (theme.styleId === 'karaoke' && !word.spoken) {
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
      } else {
        ctx.fillStyle = '#FFFFFF';
      }

      ctx.fillText(word.text, cursorX, y);
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      cursorX += word.width + spaceW;
    });
  });

  ctx.restore();
}

export function drawCtaBannerOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTimeSec: number,
  clipDuration: number,
  theme: CaptionThemeConfig
) {
  if (theme.showCtaBanner === false) return;
  const text = (theme.ctaText || '👍 Like & Share').trim();
  if (!text) return;

  const pos = theme.ctaPosition || 'bottom';
  if (pos === 'outro' && clipDuration - currentTimeSec > 4) {
    return;
  }

  ctx.save();
  const fontSize = Math.round(width * 0.030 * (theme.fontScale || 1));
  ctx.font = `700 ${fontSize}px "Outfit", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const textMetrics = ctx.measureText(text);
  const paddingX = Math.round(fontSize * 0.9);
  const paddingY = Math.round(fontSize * 0.42);
  const pillW = textMetrics.width + paddingX * 2;
  const pillH = fontSize + paddingY * 2;
  const pillX = (width - pillW) / 2;

  let pillY = height - pillH - Math.round(height * 0.055);
  if (pos === 'top') {
    pillY = Math.round(height * 0.045);
  } else if (pos === 'outro') {
    pillY = height * 0.76;
  }

  // Draw pill background with glassmorphism dark backing and accent border
  ctx.fillStyle = 'rgba(9, 10, 13, 0.88)';
  ctx.strokeStyle = theme.accentColor || '#B8FF3B';
  ctx.lineWidth = Math.max(2, Math.round(width * 0.0035));

  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.stroke();

  // Draw text
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(text, width / 2, pillY + pillH / 2);
  ctx.restore();
}

export function drawLowerHeadlineOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  title: string
) {
  if (!title) return;
  const cleanTitle = title.replace(/\s*#\w+/gi, '').trim().toUpperCase();
  if (!cleanTitle) return;

  ctx.save();

  // Positioned in the lower portion of the frame (63-65% height),
  // leaving the entire upper 60% of the video 100% clean and clear of text overlays!
  const titleFont = Math.max(15, Math.round(width * 0.034));
  ctx.font = `900 ${titleFont}px "Outfit", system-ui, sans-serif`;

  const maxLineW = width * 0.82;
  const words = cleanTitle.split(/\s+/);
  const lines: string[] = [];
  let cur = '';

  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width <= maxLineW) {
      cur = test;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);

  // Limit to at most 2 lines with clean ellipsis
  if (lines.length > 2) {
    lines.length = 2;
    while (lines[1].length > 4 && ctx.measureText(lines[1] + '...').width > maxLineW) {
      lines[1] = lines[1].slice(0, -1);
    }
    lines[1] = lines[1].trim() + '...';
  }

  const lineHeight = titleFont * 1.25;
  const contentH = lines.length * lineHeight;
  const paddingX = titleFont * 0.85;
  const paddingY = titleFont * 0.45;

  let maxMeasuredW = 0;
  for (const l of lines) {
    const w = ctx.measureText(l).width;
    if (w > maxMeasuredW) maxMeasuredW = w;
  }

  const boxW = Math.min(width * 0.88, maxMeasuredW + paddingX * 2);
  const boxH = contentH + paddingY * 2;
  const boxX = (width - boxW) / 2;
  const boxY = height * 0.64 - boxH / 2;

  // Drop shadow
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;

  // Dark glassmorphic plate
  ctx.fillStyle = 'rgba(10, 12, 17, 0.90)';
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 12);
  ctx.fill();

  // Vibrant neon lime border for scroll-stopping CTR
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = '#B8FF3B';
  ctx.stroke();

  // Render text with word-level climax highlight
  lines.forEach((line, idx) => {
    const lineY = boxY + paddingY + idx * lineHeight + lineHeight / 2;
    const lineWords = line.split(' ');
    const lineW = ctx.measureText(line).width;
    let startX = (width - lineW) / 2;

    lineWords.forEach((word, wIdx) => {
      const isClimaxWord =
        idx === lines.length - 1 &&
        (wIdx === lineWords.length - 1 || word.length >= 6 || /^[0-9]+%?$/.test(word));

      ctx.fillStyle = isClimaxWord ? '#B8FF3B' : '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.fillText(word, startX, lineY);
      startX += ctx.measureText(word + ' ').width;
    });
  });

  ctx.restore();
}

// Backward-compatible alias for existing callers
export function drawHookHeaderOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  title: string,
  _categoryBadge?: string
) {
  drawLowerHeadlineOnCanvas(ctx, width, height, title);
}

function drawAnimeStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  spikes: number,
  outerRadius: number,
  innerRadius: number,
  color: string
) {
  let rot = (Math.PI / 2) * 3;
  let x = cx;
  let y = cy;
  const step = Math.PI / spikes;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy - outerRadius);
  for (let i = 0; i < spikes; i++) {
    x = cx + Math.cos(rot) * outerRadius;
    y = cy + Math.sin(rot) * outerRadius;
    ctx.lineTo(x, y);
    rot += step;

    x = cx + Math.cos(rot) * innerRadius;
    y = cy + Math.sin(rot) * innerRadius;
    ctx.lineTo(x, y);
    rot += step;
  }
  ctx.lineTo(cx, cy - outerRadius);
  ctx.closePath();

  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  ctx.fill();
  ctx.restore();
}

export interface ThumbnailOptions {
  videoUrl?: string;
  coverImageUrl?: string;
  title: string;
  headline?: string;
  categoryBadge?: string;
  aspectRatio?: AspectRatio;
  timestampSec?: number;
  style?: 'anime' | 'cinematic';
}

export async function generateClipThumbnail(
  options: ThumbnailOptions
): Promise<{ blob: Blob; dataUrl: string }> {
  const targetRatio = options.aspectRatio || '9:16';
  const { width, height } = getDimensions(targetRatio);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = '#090A0D';
  ctx.fillRect(0, 0, width, height);

  let mediaSrc: HTMLVideoElement | HTMLImageElement | null = null;

  if (options.videoUrl) {
    const video = document.createElement('video');
    if (!options.videoUrl.startsWith('blob:') && !options.videoUrl.startsWith('data:')) {
      video.crossOrigin = 'anonymous';
    }
    video.preload = 'auto';
    video.muted = true;
    video.src = options.videoUrl;

    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 5000);
      video.onloadeddata = () => {
        clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(timer);
        resolve();
      };
    });

    const targetTime = options.timestampSec ?? 0.5;
    try {
      video.currentTime = targetTime;
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 1500);
        video.onseeked = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    } catch {
      // ignore seek error
    }
    mediaSrc = video;
  } else if (options.coverImageUrl) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = options.coverImageUrl;
    await new Promise<void>((resolve) => {
      img.onload = () => resolve();
      img.onerror = () => resolve();
    });
    mediaSrc = img;
  }

  // 1. Draw frame with saturated, punchy anime color grading pass
  if (mediaSrc) {
    const srcW = 'videoWidth' in mediaSrc ? mediaSrc.videoWidth : mediaSrc.naturalWidth;
    const srcH = 'videoHeight' in mediaSrc ? mediaSrc.videoHeight : mediaSrc.naturalHeight;

    if (srcW > 0 && srcH > 0) {
      ctx.save();
      // Anime filter grade: High contrast + saturated colors + bright highlights
      ctx.filter = 'contrast(1.28) saturate(1.42) brightness(1.05)';
      const scale = Math.max(width / srcW, height / srcH);
      const dw = srcW * scale;
      const dh = srcH * scale;
      const offsetX = (width - dw) / 2;
      const offsetY = (height - dh) / 2;
      ctx.drawImage(mediaSrc, offsetX, offsetY, dw, dh);
      ctx.restore();
    }
  }

  // 2. Procedural Manga Action Speed Lines (Dynamic Shonen anime effect radiating from focal action center)
  const seed = (options.title || 'CLIPPED').split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const focalX = width * 0.5;
  const focalY = height * 0.40;
  const innerRadius = width * 0.28; // Keeps face & subject crystal clear in center
  const outerRadius = Math.hypot(width, height) * 0.72;
  const totalSpeedLines = 52;

  ctx.save();
  for (let i = 0; i < totalSpeedLines; i++) {
    const angle = (i / totalSpeedLines) * Math.PI * 2 + ((seed % 10) * 0.05);
    const lineThickness = ((i + seed) % 4 === 0) ? 0.024 : 0.012;
    const alpha = ((i + seed) % 3 === 0) ? 0.28 : 0.14;

    const x1 = focalX + Math.cos(angle - lineThickness) * innerRadius;
    const y1 = focalY + Math.sin(angle - lineThickness) * innerRadius;
    const x2 = focalX + Math.cos(angle + lineThickness) * innerRadius;
    const y2 = focalY + Math.sin(angle + lineThickness) * innerRadius;
    const x3 = focalX + Math.cos(angle) * outerRadius;
    const y3 = focalY + Math.sin(angle) * outerRadius;

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.closePath();

    ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
    ctx.fill();
  }
  ctx.restore();

  // 3. Floating Anime Energy Sparks & Starlight Flares
  const themeColors = [
    { primary: '#FFE600', secondary: '#FF3D00' }, // Solar Fire
    { primary: '#00F0FF', secondary: '#0066FF' }, // Electric Cyan
    { primary: '#FF0055', secondary: '#9B00E8' }, // Neon Magenta
    { primary: '#00FF66', secondary: '#00B4D8' }, // Toxic Lime
  ];
  const activePalette = themeColors[seed % themeColors.length];

  const sparkCount = 14;
  for (let s = 0; s < sparkCount; s++) {
    const randX = ((seed * (s + 3) * 17) % (width - 120)) + 60;
    const randY = ((seed * (s + 7) * 31) % (height - 300)) + 150;
    const starSize = 10 + (s % 4) * 6;
    const color = s % 2 === 0 ? activePalette.primary : '#FFFFFF';
    drawAnimeStar(ctx, randX, randY, 4, starSize, starSize * 0.28, color);
  }

  // 4. Dramatic edge vignette to direct eye focus
  const vigGrad = ctx.createRadialGradient(
    focalX,
    focalY,
    width * 0.25,
    focalX,
    focalY,
    outerRadius
  );
  vigGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vigGrad.addColorStop(0.7, 'rgba(0, 0, 0, 0.32)');
  vigGrad.addColorStop(1, 'rgba(4, 6, 12, 0.88)');
  ctx.fillStyle = vigGrad;
  ctx.fillRect(0, 0, width, height);

  // 5. Bottom third cinematic contrast gradient
  const botGrad = ctx.createLinearGradient(0, height * 0.60, 0, height);
  botGrad.addColorStop(0, 'rgba(0,0,0,0)');
  botGrad.addColorStop(0.5, 'rgba(0,0,0,0.65)');
  botGrad.addColorStop(1, 'rgba(0,0,0,0.95)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, height * 0.60, width, height * 0.40);

  // 6. Crazy Anime Manga Impact Headline Banner (Tilted Shonen Ribbon)
  const headlineRaw = (options.headline || options.title || 'EPIC MOMENT')
    .replace(/#\w+/g, '')
    .trim()
    .toUpperCase();
  const headlineWords = headlineRaw.split(/\s+/).filter(Boolean);
  // Pick punchy 2-4 words for the thumbnail impact text
  const impactHeadline = headlineWords.slice(0, 4).join(' ');

  ctx.save();
  // Manga action banner tilt (-3.8 degrees)
  const bannerY = height * 0.72;
  ctx.translate(width / 2, bannerY);
  ctx.rotate(-0.066);

  const bannerFont = Math.max(28, Math.round(width * 0.068));
  ctx.font = `950 ${bannerFont}px "Outfit", system-ui, sans-serif`;

  const bannerMetrics = ctx.measureText(impactHeadline);
  const padX = bannerFont * 0.85;
  const padY = bannerFont * 0.42;
  const bannerW = Math.min(width * 0.92, bannerMetrics.width + padX * 2);
  const bannerH = bannerFont * 1.35 + padY * 2;
  const ribbonX = -bannerW / 2;
  const ribbonY = -bannerH / 2;

  // Draw angled action slash ribbon backing
  ctx.save();
  ctx.beginPath();
  const skew = 22;
  ctx.moveTo(ribbonX + skew, ribbonY);
  ctx.lineTo(ribbonX + bannerW, ribbonY);
  ctx.lineTo(ribbonX + bannerW - skew, ribbonY + bannerH);
  ctx.lineTo(ribbonX, ribbonY + bannerH);
  ctx.closePath();

  // Shadow
  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#08090C';
  ctx.fill();

  // Double glowing neon border
  ctx.shadowColor = activePalette.primary;
  ctx.shadowBlur = 16;
  ctx.lineWidth = 4;
  ctx.strokeStyle = activePalette.primary;
  ctx.stroke();
  ctx.restore();

  // Draw mini Shonen badge on top corner of ribbon
  ctx.save();
  const badgeText = '⚡ EPIC VIRAL SHORT';
  const badgeFontSize = Math.max(14, Math.round(bannerFont * 0.28));
  ctx.font = `900 ${badgeFontSize}px "Outfit", system-ui, sans-serif`;
  const badgeMetrics = ctx.measureText(badgeText);
  const bW = badgeMetrics.width + 20;
  const bH = badgeFontSize * 1.8;
  const bX = ribbonX + 24;
  const bY = ribbonY - bH / 2;

  ctx.fillStyle = activePalette.primary;
  drawRoundedRect(ctx, bX, bY, bW, bH, 6);
  ctx.fill();
  ctx.fillStyle = '#08090C';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, bX + bW / 2, bY + bH / 2);
  ctx.restore();

  // Draw Impact Headline Text with 3D black outline and dual-stop gradient
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Layer 1: Heavy black outline
  ctx.lineWidth = Math.max(12, Math.round(bannerFont * 0.22));
  ctx.strokeStyle = '#000000';
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 3;
  ctx.strokeText(impactHeadline, 0, 4);

  // Layer 2: Gradient fill
  const textGrad = ctx.createLinearGradient(0, -bannerFont / 2, 0, bannerFont / 2);
  textGrad.addColorStop(0, '#FFFFFF');
  textGrad.addColorStop(0.35, activePalette.primary);
  textGrad.addColorStop(1, activePalette.secondary);
  ctx.fillStyle = textGrad;
  ctx.fillText(impactHeadline, 0, 4);

  ctx.restore();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to create thumbnail blob'))),
      'image/jpeg',
      0.95
    );
  });

  return { blob, dataUrl };
}

export async function renderAndExportClip(
  options: ExportRenderOptions
): Promise<{ blob: Blob; mimeType: string; durationSec: number }> {

  const { width, height } = getDimensions(options.aspectRatio);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable in this browser.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  let safeStartSec = Math.max(0, options.startSec);
  let safeEndSec = Math.max(safeStartSec + 2, options.endSec);
  let clipDuration = Math.max(2, safeEndSec - safeStartSec);
  const stream = canvas.captureStream(30);

  let audioCtx: AudioContext | null = null;
  let audioSourceNode: AudioBufferSourceNode | null = null;
  let videoEl: HTMLVideoElement | null = null;
  let audioEl: HTMLAudioElement | null = null;
  let coverImg: HTMLImageElement | null = null;
  let frameTimerId: number | null = null;

  try {
    if (options.videoUrl) {
      videoEl = document.createElement('video');
      if (!options.videoUrl.startsWith('blob:') && !options.videoUrl.startsWith('data:')) {
        videoEl.crossOrigin = 'anonymous';
      }
      videoEl.preload = 'auto';
      videoEl.playsInline = true;
      // Muted video guarantees play() works in async background live-monitor loops
      videoEl.muted = true;
      videoEl.src = options.videoUrl;

      await new Promise<void>((resolve, reject) => {
        if (!videoEl) return reject(new Error('Missing video element.'));
        const timer = window.setTimeout(
          () => reject(new Error('Timed out loading source video for export.')),
          10000
        );
        videoEl.onloadeddata = () => {
          clearTimeout(timer);
          resolve();
        };
        videoEl.onerror = () => {
          clearTimeout(timer);
          reject(new Error('Could not load source video for export.'));
        };
      });

      // Resolve Infinity duration on browser MediaRecorder WebM blobs
      let actualDuration = videoEl.duration;
      if (!Number.isFinite(actualDuration) || actualDuration <= 0) {
        await new Promise<void>((resolve) => {
          if (!videoEl) return resolve();
          const timer = window.setTimeout(resolve, 1500);
          const onTime = () => {
            videoEl?.removeEventListener('timeupdate', onTime);
            clearTimeout(timer);
            resolve();
          };
          videoEl.addEventListener('timeupdate', onTime);
          videoEl.currentTime = 1e10;
        });
        actualDuration = Number.isFinite(videoEl.duration) && videoEl.duration > 0
          ? videoEl.duration
          : clipDuration;
      }

      safeStartSec = Math.max(0, Math.min(options.startSec, Math.max(0, actualDuration - 2)));
      safeEndSec = Math.max(safeStartSec + 1.5, Math.min(options.endSec, actualDuration));
      clipDuration = Math.max(1.5, safeEndSec - safeStartSec);

      // Seek to safeStartSec cleanly (even when safeStartSec === 0 after 1e10 trick)
      if (Math.abs(videoEl.currentTime - safeStartSec) > 0.05) {
        await new Promise<void>((resolve) => {
          if (!videoEl) return resolve();
          const timer = window.setTimeout(resolve, 1500);
          const onSeeked = () => {
            videoEl?.removeEventListener('seeked', onSeeked);
            clearTimeout(timer);
            resolve();
          };
          videoEl.addEventListener('seeked', onSeeked);
          videoEl.currentTime = safeStartSec;
        });
      }

      // Extract synchronized audio via decodeAudioData so muted videoEl doesn't silence export
      try {
        const res = await fetch(options.videoUrl);
        const buf = await res.arrayBuffer();
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtx = new AudioCtx();
        const decoded = await audioCtx.decodeAudioData(buf);
        const dest = audioCtx.createMediaStreamDestination();
        audioSourceNode = audioCtx.createBufferSource();
        audioSourceNode.buffer = decoded;
        audioSourceNode.connect(dest);
        dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      } catch {
        // Fallback: unmuted element capture if user gesture is present
        try {
          if (videoEl) {
            videoEl.muted = false;
            const AudioCtx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            audioCtx = audioCtx || new AudioCtx();
            const source = audioCtx.createMediaElementSource(videoEl);
            const dest = audioCtx.createMediaStreamDestination();
            source.connect(dest);
            dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
          }
        } catch {
          if (videoEl) videoEl.muted = true;
        }
      }
    } else {
      if (options.coverImageUrl) {
        coverImg = new Image();
        coverImg.crossOrigin = 'anonymous';
        coverImg.src = options.coverImageUrl;
        await new Promise<void>((resolve) => {
          if (!coverImg) return resolve();
          coverImg.onload = () => resolve();
          coverImg.onerror = () => resolve();
        });
      }

      if (options.audioBase64) {
        audioEl = new Audio(`data:audio/wav;base64,${options.audioBase64}`);
        await new Promise<void>((resolve) => {
          if (!audioEl) return resolve();
          audioEl.oncanplaythrough = () => resolve();
          audioEl.onerror = () => resolve();
        });
        try {
          audioCtx = new AudioContext();
          const source = audioCtx.createMediaElementSource(audioEl);
          const dest = audioCtx.createMediaStreamDestination();
          source.connect(dest);
          dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
        } catch {
          // Ignore audio capture failure
        }
      }
    }

    const drawSingleFrame = (elapsed: number) => {
      const currentClipTime = safeStartSec + elapsed;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#090A0D';
      ctx.fillRect(0, 0, width, height);

      const mediaSrc = videoEl || coverImg;
      if (mediaSrc) {
        const srcW = videoEl ? videoEl.videoWidth : coverImg?.naturalWidth || 1920;
        const srcH = videoEl ? videoEl.videoHeight : coverImg?.naturalHeight || 1080;

        if (srcW > 0 && srcH > 0) {
          if (options.reframeMode === 'fit-blur') {
            ctx.save();
            ctx.filter = 'blur(28px) brightness(0.45)';
            const coverScale = Math.max(width / srcW, height / srcH);
            const bw = srcW * coverScale;
            const bh = srcH * coverScale;
            ctx.drawImage(mediaSrc, (width - bw) / 2, (height - bh) / 2, bw, bh);
            ctx.restore();

            const fitScale = Math.min(width / srcW, height / srcH);
            const fw = srcW * fitScale;
            const fh = srcH * fitScale;
            ctx.drawImage(mediaSrc, (width - fw) / 2, (height - fh) / 2, fw, fh);
          } else if (options.reframeMode === 'split' && options.aspectRatio === '9:16') {
            const halfH = height / 2;
            const halfScale = Math.max(width / (srcW * 0.55), halfH / srcH);
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, width, halfH - 2);
            ctx.clip();
            ctx.drawImage(mediaSrc, 0, 0, srcW * 0.55, srcH, 0, 0, width, srcH * halfScale);
            ctx.restore();

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, halfH + 2, width, halfH - 2);
            ctx.clip();
            ctx.drawImage(
              mediaSrc,
              srcW * 0.45,
              0,
              srcW * 0.55,
              srcH,
              0,
              halfH + 2,
              width,
              srcH * halfScale
            );
            ctx.restore();
          } else {
            const zoom = videoEl ? 1 : 1 + (elapsed / clipDuration) * 0.06;
            const scale = Math.max(width / srcW, height / srcH) * zoom;
            const dw = srcW * scale;
            const dh = srcH * scale;
            const extraW = Math.max(0, dw - width);
            const offsetX = -(extraW * (options.reframeFocusX / 100));
            const offsetY = (height - dh) / 2;
            ctx.drawImage(mediaSrc, offsetX, offsetY, dw, dh);
          }
        }
      }

      const grad = ctx.createLinearGradient(0, height * 0.5, 0, height);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.68)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, height * 0.5, width, height * 0.5);

      drawCaptionsOnCanvas(
        ctx,
        width,
        height,
        currentClipTime,
        options.segments,
        options.captionTheme
      );

      if (options.aspectRatio === '9:16') {
        drawLowerHeadlineOnCanvas(ctx, width, height, options.title);
      }

      drawCtaBannerOnCanvas(
        ctx,
        width,
        height,
        elapsed,
        clipDuration,
        options.captionTheme
      );
    };

    // Draw initial frame before recorder starts so frame 0 is never blank
    drawSingleFrame(0);

    const preferredTypes = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType =
      preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || 'video/webm';

    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 16_000_000,
    });

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType }));
      };
    });

    recorder.start(250);
    if (audioCtx && audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }
    if (videoEl) {
      try {
        await videoEl.play();
      } catch {
        videoEl.muted = true;
        await videoEl.play();
      }
    }
    if (audioSourceNode) {
      const audioOffset = Math.min(safeStartSec, Math.max(0, (audioSourceNode.buffer?.duration || 0) - 0.5));
      audioSourceNode.start(0, audioOffset, clipDuration);
    }
    if (audioEl) {
      await audioEl.play().catch(() => {});
    }

    const startWall = performance.now();

    await new Promise<void>((resolve) => {
      const tick = () => {
        const elapsed = (performance.now() - startWall) / 1000;
        const pct = Math.min(92, Math.round((elapsed / clipDuration) * 92));
        options.onProgress(pct);

        drawSingleFrame(elapsed);

        const finishedByVideo =
          elapsed > 0.5 && videoEl && (videoEl.currentTime >= safeEndSec || videoEl.ended);
        const finishedByTime = elapsed >= clipDuration;

        if (finishedByVideo || finishedByTime) {
          if (frameTimerId !== null) {
            window.clearInterval(frameTimerId);
            frameTimerId = null;
          }
          resolve();
        }
      };

      // Use setInterval rather than requestAnimationFrame so background tabs keep rendering frames
      frameTimerId = window.setInterval(tick, 33);
    });

    if (videoEl) videoEl.pause();
    if (audioEl) audioEl.pause();
    try {
      audioSourceNode?.stop();
    } catch {
      // already stopped
    }
    recorder.stop();
    const rawBlob = await donePromise;
    if (rawBlob.size < 512) {
      throw new Error('Rendered video clip was empty.');
    }

    // Transcode canvas WebM to pristine H.264 / AAC MP4 via ffmpeg
    let finalBlob = rawBlob;
    let finalMime = mimeType;
    if (rawBlob.size <= 100 * 1024 * 1024) {
      try {
        options.onProgress(95);
        const form = new FormData();
        form.append('video', rawBlob, 'clip.webm');
        const tcRes = await fetch('/api/transcode-mp4', { method: 'POST', body: form });
        if (tcRes.ok) {
          const mp4Blob = await tcRes.blob();
          if (mp4Blob.size >= 2048) {
            finalBlob = mp4Blob;
            finalMime = 'video/mp4';
          }
        }
      } catch (tcErr) {
        console.warn('MP4 transcode fallback to webm:', tcErr);
      }
    }

    options.onProgress(100);
    return { blob: finalBlob, mimeType: finalMime, durationSec: clipDuration };
  } finally {
    if (frameTimerId !== null) {
      window.clearInterval(frameTimerId);
    }
    if (audioCtx) {
      await audioCtx.close().catch(() => {});
    }
  }
}
