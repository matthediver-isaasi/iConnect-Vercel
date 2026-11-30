// PDF output with pdf-lib: one page of exactly width_mm × height_mm.
import {
  PDFDocument, rgb, clip, endPath, popGraphicsState, pushGraphicsState, rectangle,
} from 'pdf-lib';
import { MM_PER_PT } from './contract.js';

const pt = mm => mm / MM_PER_PT;
function color(hex) {
  const value = parseInt(hex.slice(1), 16);
  return rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
}

function imagePlacement(op, image) {
  const boxW = op.w, boxH = op.h;
  if (op.fit === 'stretch') return { x: op.x, y: op.y, w: boxW, h: boxH, clip: false };
  const scale = op.fit === 'cover'
    ? Math.max(boxW / image.width, boxH / image.height)
    : Math.min(boxW / image.width, boxH / image.height);
  const w = image.width * scale, h = image.height * scale;
  return { x: op.x + (boxW - w) / 2, y: op.y + (boxH - h) / 2, w, h, clip: op.fit === 'cover' };
}

export async function renderLayoutToPdf(layout, assets = {}, { title = 'Badge' } = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setProducer('iConnect badge renderer');
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  const width = pt(layout.width_mm), height = pt(layout.height_mm);
  const page = doc.addPage([width, height]);
  const top = mm => height - pt(mm);
  const fonts = new Map();
  const images = new Map();
  const font = async name => {
    if (!fonts.has(name)) fonts.set(name, await doc.embedFont(name));
    return fonts.get(name);
  };
  const image = async id => {
    if (!images.has(id)) {
      const asset = assets[id];
      if (!asset) throw new Error(`Badge image ${id} is missing from the render payload`);
      const bytes = Uint8Array.from(Buffer.from(asset.data_base64, 'base64'));
      images.set(id, asset.mime_type === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes));
    }
    return images.get(id);
  };

  for (const op of layout.ops) {
    if (op.kind === 'rect') {
      const border = op.stroke && op.strokeWidth > 0 ? { borderColor: color(op.stroke), borderWidth: pt(op.strokeWidth) } : {};
      const fill = op.fill ? { color: color(op.fill) } : {};
      if (op.r > 0) {
        const r = pt(op.r), w = pt(op.w), h = pt(op.h);
        const path = `M${r} 0 H${w - r} A${r} ${r} 0 0 1 ${w} ${r} V${h - r} A${r} ${r} 0 0 1 ${w - r} ${h} H${r} A${r} ${r} 0 0 1 0 ${h - r} V${r} A${r} ${r} 0 0 1 ${r} 0 Z`;
        page.drawSvgPath(path, { x: pt(op.x), y: top(op.y), ...fill, ...border });
      } else {
        page.drawRectangle({ x: pt(op.x), y: top(op.y + op.h), width: pt(op.w), height: pt(op.h), ...fill, ...border });
      }
    } else if (op.kind === 'ellipse') {
      const border = op.stroke && op.strokeWidth > 0 ? { borderColor: color(op.stroke), borderWidth: pt(op.strokeWidth) } : {};
      page.drawEllipse({ x: pt(op.x + op.w / 2), y: top(op.y + op.h / 2), xScale: pt(op.w / 2), yScale: pt(op.h / 2),
        ...(op.fill ? { color: color(op.fill) } : {}), ...border });
    } else if (op.kind === 'line') {
      page.drawLine({ start: { x: pt(op.x1), y: top(op.y1) }, end: { x: pt(op.x2), y: top(op.y2) },
        thickness: pt(op.strokeWidth), color: color(op.stroke) });
    } else if (op.kind === 'image') {
      const embedded = await image(op.asset_id);
      const place = imagePlacement(op, embedded);
      if (place.clip) page.pushOperators(pushGraphicsState(), rectangle(pt(op.x), top(op.y + op.h), pt(op.w), pt(op.h)), clip(), endPath());
      page.drawImage(embedded, { x: pt(place.x), y: top(place.y + place.h), width: pt(place.w), height: pt(place.h) });
      if (place.clip) page.pushOperators(popGraphicsState());
    } else if (op.kind === 'qr') {
      if (op.background) page.drawRectangle({ x: pt(op.x), y: top(op.y + op.side), width: pt(op.side), height: pt(op.side), color: color(op.background) });
      const fill = color(op.color);
      op.matrix.rows.forEach((runs, row) => runs.forEach(([col, len]) => {
        const x = op.x + (op.margin + col) * op.module, y = op.y + (op.margin + row) * op.module;
        page.drawRectangle({ x: pt(x), y: top(y + op.module), width: pt(len * op.module), height: pt(op.module), color: fill });
      }));
    } else if (op.kind === 'text') {
      const embedded = await font(op.font);
      for (const line of op.lines) {
        page.drawText(line.text, { x: pt(line.x_mm), y: top(line.baseline_mm), size: op.size_pt, font: embedded, color: color(op.color) });
      }
    }
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
