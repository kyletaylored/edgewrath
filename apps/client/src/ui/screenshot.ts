/**
 * Composites visible HTML overlays (#hud, #menu) onto a 3D canvas screenshot without <foreignObject>,
 * so the resulting canvas stays origin-clean in every browser and personal account details marked
 * [data-redact] never appear in public report attachments.
 */

const SENSITIVE_INPUT_ID = /^(ad-q|ap-name|ap-cur|ap-new|ap-email|ac-dev|iv-email|si-|mg-)/;

function isTransparent(color: string): boolean {
  return !color || color === "transparent" || color === "rgba(0, 0, 0, 0)";
}

function roundPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (rad > 0 && typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, rad);
  } else {
    ctx.rect(x, y, w, h);
  }
}

function transformText(text: string, transform: string): string {
  if (transform === "uppercase") return text.toUpperCase();
  if (transform === "lowercase") return text.toLowerCase();
  if (transform === "capitalize") return text.replace(/\b\w/g, (c) => c.toUpperCase());
  return text;
}

function loadImage(src: string, timeoutMs = 150): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = window.setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

async function drawSvg(ctx: CanvasRenderingContext2D, svg: SVGSVGElement, rect: DOMRect): Promise<void> {
  if (rect.width <= 0 || rect.height <= 0) return;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(rect.width));
  clone.setAttribute("height", String(rect.height));
  const origShapes = [svg, ...svg.querySelectorAll("path, polygon, polyline, circle, rect, line, ellipse")];
  const cloneShapes = [clone, ...clone.querySelectorAll("path, polygon, polyline, circle, rect, line, ellipse")];
  for (let i = 0; i < origShapes.length; i++) {
    const orig = origShapes[i];
    const copy = cloneShapes[i];
    if (!orig || !copy) continue;
    const cs = getComputedStyle(orig);
    if (cs.stroke && cs.stroke !== "none") copy.setAttribute("stroke", cs.stroke);
    if (cs.strokeWidth) copy.setAttribute("stroke-width", cs.strokeWidth);
    if (cs.strokeLinecap) copy.setAttribute("stroke-linecap", cs.strokeLinecap);
    if (cs.strokeLinejoin) copy.setAttribute("stroke-linejoin", cs.strokeLinejoin);
    if (cs.fill) copy.setAttribute("fill", cs.fill);
  }
  const xml = new XMLSerializer().serializeToString(clone);
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`);
  if (img) ctx.drawImage(img, rect.left, rect.top, rect.width, rect.height);
}

function inputDisplayValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): {
  text: string;
  placeholder: boolean;
} {
  if (el instanceof HTMLSelectElement) {
    return { text: el.selectedOptions[0]?.textContent?.trim() ?? "", placeholder: false };
  }
  const sensitive =
    (el instanceof HTMLInputElement && (el.type === "password" || el.type === "email")) ||
    SENSITIVE_INPUT_ID.test(el.id) ||
    el.hasAttribute("data-redact");
  if (el.value) {
    return { text: sensitive ? "•••" : el.value, placeholder: false };
  }
  return { text: el.placeholder || "", placeholder: true };
}

export async function paintUiOverlay(ctx: CanvasRenderingContext2D, roots: readonly HTMLElement[]): Promise<void> {
  const range = document.createRange();

  const paintElement = async (el: Element): Promise<void> => {
    if (!el.isConnected) return;
    if (el instanceof HTMLElement && el.hidden) return;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return;
    const opacity = Number.parseFloat(style.opacity || "1");
    if (opacity <= 0) return;

    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * opacity;

    try {
      const rect = el.getBoundingClientRect();
      if (el instanceof SVGSVGElement) {
        await drawSvg(ctx, el, rect);
        return;
      }
      if (el instanceof HTMLImageElement) {
        return;
      }

      const radius = Number.parseFloat(style.borderTopLeftRadius) || 0;
      if (rect.width > 0 && rect.height > 0) {
        if (!isTransparent(style.backgroundColor)) {
          roundPath(ctx, rect.left, rect.top, rect.width, rect.height, radius);
          ctx.fillStyle = style.backgroundColor;
          ctx.fill();
        }
        const bt = Number.parseFloat(style.borderTopWidth) || 0;
        const br = Number.parseFloat(style.borderRightWidth) || 0;
        const bb = Number.parseFloat(style.borderBottomWidth) || 0;
        const bl = Number.parseFloat(style.borderLeftWidth) || 0;
        if (bt > 0 && bt === br && bt === bb && bt === bl && !isTransparent(style.borderTopColor)) {
          roundPath(ctx, rect.left + bt / 2, rect.top + bt / 2, rect.width - bt, rect.height - bt, radius);
          ctx.strokeStyle = style.borderTopColor;
          ctx.lineWidth = bt;
          ctx.stroke();
        } else {
          if (bt > 0 && !isTransparent(style.borderTopColor)) {
            ctx.fillStyle = style.borderTopColor;
            ctx.fillRect(rect.left, rect.top, rect.width, bt);
          }
          if (bb > 0 && !isTransparent(style.borderBottomColor)) {
            ctx.fillStyle = style.borderBottomColor;
            ctx.fillRect(rect.left, rect.bottom - bb, rect.width, bb);
          }
          if (bl > 0 && !isTransparent(style.borderLeftColor)) {
            ctx.fillStyle = style.borderLeftColor;
            ctx.fillRect(rect.left, rect.top, bl, rect.height);
          }
          if (br > 0 && !isTransparent(style.borderRightColor)) {
            ctx.fillStyle = style.borderRightColor;
            ctx.fillRect(rect.right - br, rect.top, br, rect.height);
          }
        }
      }

      if (el.hasAttribute("data-redact")) {
        if (rect.width > 0 && rect.height > 0) {
          ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          ctx.fillStyle = style.color;
          ctx.textBaseline = "middle";
          ctx.fillText("•••", rect.left, rect.top + rect.height / 2);
        }
        return;
      }

      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        if (rect.width <= 0 || rect.height <= 0) return;
        if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
          roundPath(
            ctx,
            rect.left + 0.5,
            rect.top + 0.5,
            rect.width - 1,
            rect.height - 1,
            el.type === "radio" ? 99 : 3,
          );
          ctx.strokeStyle = style.color;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          if (el.checked) {
            ctx.fillStyle = style.accentColor && style.accentColor !== "auto" ? style.accentColor : style.color;
            roundPath(ctx, rect.left + 3, rect.top + 3, rect.width - 6, rect.height - 6, el.type === "radio" ? 99 : 2);
            ctx.fill();
          }
          return;
        }
        if (el instanceof HTMLInputElement && el.type === "range") return;
        const { text, placeholder } = inputDisplayValue(el);
        if (!text) return;
        ctx.save();
        roundPath(ctx, rect.left, rect.top, rect.width, rect.height, radius);
        ctx.clip();
        const padLeft = Number.parseFloat(style.paddingLeft) || 8;
        ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        ctx.fillStyle = placeholder ? "rgba(170, 163, 152, 0.6)" : style.color;
        ctx.textBaseline = "middle";
        const y = el instanceof HTMLTextAreaElement ? rect.top + 18 : rect.top + rect.height / 2;
        ctx.fillText(text, rect.left + padLeft, y);
        ctx.restore();
        return;
      }

      const clips =
        rect.width > 0 && rect.height > 0 && (style.overflowX !== "visible" || style.overflowY !== "visible");
      if (clips) {
        ctx.save();
        roundPath(ctx, rect.left, rect.top, rect.width, rect.height, radius);
        ctx.clip();
      }

      const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const underline = style.textDecorationLine.includes("underline");

      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const raw = child.textContent ?? "";
          if (!raw.trim()) continue;
          ctx.font = font;
          ctx.fillStyle = style.color;
          ctx.textBaseline = "alphabetic";
          for (const m of raw.matchAll(/\S+/g)) {
            const start = m.index ?? 0;
            range.setStart(child, start);
            range.setEnd(child, start + m[0].length);
            const wr = range.getBoundingClientRect();
            if (wr.width <= 0 || wr.height <= 0) continue;
            const word = transformText(m[0], style.textTransform);
            ctx.fillText(word, wr.left, wr.top + wr.height * 0.78);
            if (underline) {
              ctx.fillRect(wr.left, wr.bottom - 1, wr.width, 1);
            }
          }
        } else if (child instanceof Element) {
          await paintElement(child);
        }
      }

      if (clips) ctx.restore();
    } finally {
      ctx.globalAlpha = prevAlpha;
    }
  };

  for (const root of roots) {
    await paintElement(root);
  }
}

export async function captureComposite(baseDataUrl: string, roots: readonly HTMLElement[]): Promise<Blob | null> {
  const visibleRoots = roots.filter((r) => r.isConnected && !r.hidden);
  if (visibleRoots.length === 0) {
    return (await fetch(baseDataUrl)).blob();
  }
  const baseImg = await loadImage(baseDataUrl, 2000);
  if (!baseImg || baseImg.naturalWidth <= 0 || baseImg.naturalHeight <= 0) {
    return (await fetch(baseDataUrl)).blob();
  }
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const canvas = document.createElement("canvas");
  canvas.width = baseImg.naturalWidth;
  canvas.height = baseImg.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return (await fetch(baseDataUrl)).blob();
  ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(canvas.width / vw, canvas.height / vh);
  await paintUiOverlay(ctx, visibleRoots);
  ctx.restore();
  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), "image/png");
    } catch {
      void fetch(baseDataUrl)
        .then((r) => r.blob())
        .then(resolve)
        .catch(() => resolve(null));
    }
  });
}
