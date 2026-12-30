import { Buffer } from "node:buffer";
import { deflateRawSync } from "node:zlib";

const EMU_PER_INCH = 914400;
const SLIDE_WIDTH_EMU = 10 * EMU_PER_INCH;
const SLIDE_HEIGHT_EMU = Math.round(7.5 * EMU_PER_INCH);

export type PptxTextRunOptions = {
  bold?: boolean;
  italic?: boolean;
  color?: string;
  size?: number;
  fontSize?: number;
  fontFace?: string;
};

export type PptxTextSegment = {
  text: string;
  options?: PptxTextRunOptions;
};

export type PptxTextBoxOptions = {
  x: number;
  y: number;
  w: number;
  h: number;
  align?: "left" | "center" | "right";
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  fontFace?: string;
  fill?: { color: string };
};

export type PptxImageOptions = {
  data: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type PptxTableCell = {
  text: string;
  options?: PptxTextRunOptions;
};

export type PptxTableOptions = {
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize?: number;
  color?: string;
  border?: { type?: string; color?: string; pt?: number };
  fill?: { color: string };
};

type SlideElement =
  | {
      kind: "text";
      segments: PptxTextSegment[];
      options: PptxTextBoxOptions;
    }
  | {
      kind: "image";
      mediaName: string;
      relId: string;
      x: number;
      y: number;
      w: number;
      h: number;
    }
  | {
      kind: "table";
      rows: PptxTableCell[][];
      options: PptxTableOptions;
    };

type MediaEntry = {
  name: string;
  ext: string;
  contentType: string;
  bytes: Buffer;
};

export class PptxSlide {
  readonly elements: SlideElement[] = [];
  readonly rels: Array<{ id: string; target: string }> = [];

  constructor(
    private readonly registerMedia: (dataUrl: string) => MediaEntry | null,
  ) {}

  addText(
    content: string | PptxTextSegment[],
    options: PptxTextBoxOptions,
  ): this {
    const segments: PptxTextSegment[] =
      typeof content === "string" ? [{ text: content }] : content;
    this.elements.push({ kind: "text", segments, options });
    return this;
  }

  addImage(options: PptxImageOptions): this {
    const media = this.registerMedia(options.data);
    if (!media) {
      return this;
    }
    const relId = `rId${this.rels.length + 2}`;
    this.rels.push({
      id: relId,
      target: `../media/${media.name}`,
    });
    this.elements.push({
      kind: "image",
      mediaName: media.name,
      relId,
      x: options.x,
      y: options.y,
      w: options.w,
      h: options.h,
    });
    return this;
  }

  addTable(rows: PptxTableCell[][], options: PptxTableOptions): this {
    this.elements.push({ kind: "table", rows, options });
    return this;
  }
}

export class PptxPresentation {
  private readonly slides: PptxSlide[] = [];
  private readonly media: MediaEntry[] = [];

  addSlide(): PptxSlide {
    const slide = new PptxSlide((dataUrl) => this.addMediaFromDataUrl(dataUrl));
    this.slides.push(slide);
    return slide;
  }

  toBuffer(): Buffer {
    const slides =
      this.slides.length > 0 ? this.slides : [new PptxSlide(() => null)];
    const entries: Array<{ name: string; data: Buffer }> = [];

    const addXml = (name: string, xml: string) => {
      entries.push({ name, data: Buffer.from(xml, "utf8") });
    };

    addXml(
      "[Content_Types].xml",
      buildContentTypesXml(slides.length, this.media),
    );
    addXml("_rels/.rels", ROOT_RELS_XML);
    addXml("ppt/presentation.xml", buildPresentationXml(slides.length));
    addXml(
      "ppt/_rels/presentation.xml.rels",
      buildPresentationRelsXml(slides.length),
    );
    addXml("ppt/slideMasters/slideMaster1.xml", SLIDE_MASTER_XML);
    addXml(
      "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      SLIDE_MASTER_RELS_XML,
    );
    addXml("ppt/slideLayouts/slideLayout1.xml", SLIDE_LAYOUT_XML);
    addXml(
      "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      SLIDE_LAYOUT_RELS_XML,
    );
    addXml("ppt/theme/theme1.xml", THEME_XML);

    for (let i = 0; i < slides.length; i++) {
      const slideIndex = i + 1;
      const slide = slides[i];
      if (!slide) {
        continue;
      }
      addXml(`ppt/slides/slide${slideIndex}.xml`, buildSlideXml(slide));
      addXml(
        `ppt/slides/_rels/slide${slideIndex}.xml.rels`,
        buildSlideRelsXml(slide.rels),
      );
    }

    for (const item of this.media) {
      entries.push({ name: `ppt/media/${item.name}`, data: item.bytes });
    }

    return buildZipArchive(entries);
  }

  private addMediaFromDataUrl(dataUrl: string): MediaEntry | null {
    const match = /^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl);
    if (!match || !match[1] || !match[2]) {
      return null;
    }
    const rawExt = match[1].toLowerCase();
    const ext = rawExt === "jpeg" ? "jpg" : rawExt;
    const contentType =
      ext === "jpg"
        ? "image/jpeg"
        : ext === "gif"
          ? "image/gif"
          : ext === "bmp"
            ? "image/bmp"
            : "image/png";
    const bytes = Buffer.from(match[2], "base64");
    const entry: MediaEntry = {
      name: `image${this.media.length + 1}.${ext}`,
      ext,
      contentType,
      bytes,
    };
    this.media.push(entry);
    return entry;
  }
}

function toEmu(inches: number): number {
  return Math.max(0, Math.round(inches * EMU_PER_INCH));
}

function normalizeColor(color?: string): string | null {
  if (!color) {
    return null;
  }
  const cleaned = color.replace(/^#/, "").trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(cleaned) ? cleaned : null;
}

function escapeXml(value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip XML 1.0 illegal control characters
  const sanitized = value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  return sanitized
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildRunXml(
  text: string,
  opts: PptxTextRunOptions,
  fallback: {
    fontSize?: number;
    bold?: boolean;
    italic?: boolean;
    color?: string;
    fontFace?: string;
  },
): string {
  const fontSize = opts.fontSize ?? opts.size ?? fallback.fontSize ?? 18;
  const sz = Math.max(100, Math.round(fontSize * 100));
  const bold = (opts.bold ?? fallback.bold) ? ' b="1"' : "";
  const italic = (opts.italic ?? fallback.italic) ? ' i="1"' : "";
  const color = normalizeColor(opts.color ?? fallback.color);
  const fontFace = opts.fontFace ?? fallback.fontFace;
  const fillXml = color
    ? `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`
    : "";
  const fontXml = fontFace
    ? `<a:latin typeface="${escapeXml(fontFace)}"/><a:ea typeface="${escapeXml(fontFace)}"/>`
    : "";

  return `<a:r><a:rPr lang="en-US" sz="${sz}"${bold}${italic} dirty="0">${fillXml}${fontXml}</a:rPr><a:t>${escapeXml(text)}</a:t></a:r>`;
}

function buildTextBoxXml(
  shapeId: number,
  segments: PptxTextSegment[],
  options: PptxTextBoxOptions,
): string {
  const x = toEmu(options.x);
  const y = toEmu(options.y);
  const cx = Math.max(1, toEmu(options.w));
  const cy = Math.max(1, toEmu(options.h));
  const algn =
    options.align === "center" ? "ctr" : options.align === "right" ? "r" : "l";
  const fillColor = normalizeColor(options.fill?.color);
  const shapeFillXml = fillColor
    ? `<a:solidFill><a:srgbClr val="${fillColor}"/></a:solidFill>`
    : "<a:noFill/>";

  const runsXml =
    segments.length > 0
      ? segments
          .map((seg) => buildRunXml(seg.text, seg.options ?? {}, options))
          .join("")
      : '<a:endParaRPr lang="en-US"/>';

  return `<p:sp>
  <p:nvSpPr>
    <p:cNvPr id="${shapeId}" name="TextBox ${shapeId}"/>
    <p:cNvSpPr txBox="1"/>
    <p:nvPr/>
  </p:nvSpPr>
  <p:spPr>
    <a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    ${shapeFillXml}
  </p:spPr>
  <p:txBody>
    <a:bodyPr wrap="square" rtlCol="0"/>
    <a:lstStyle/>
    <a:p><a:pPr algn="${algn}"/>${runsXml}</a:p>
  </p:txBody>
</p:sp>`;
}

function buildImageXml(
  shapeId: number,
  relId: string,
  xInches: number,
  yInches: number,
  wInches: number,
  hInches: number,
): string {
  const x = toEmu(xInches);
  const y = toEmu(yInches);
  const cx = Math.max(1, toEmu(wInches));
  const cy = Math.max(1, toEmu(hInches));

  return `<p:pic>
  <p:nvPicPr>
    <p:cNvPr id="${shapeId}" name="Picture ${shapeId}"/>
    <p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>
    <p:nvPr/>
  </p:nvPicPr>
  <p:blipFill>
    <a:blip r:embed="${relId}"/>
    <a:stretch><a:fillRect/></a:stretch>
  </p:blipFill>
  <p:spPr>
    <a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
  </p:spPr>
</p:pic>`;
}

function buildTableXml(
  shapeId: number,
  rows: PptxTableCell[][],
  options: PptxTableOptions,
): string {
  const x = toEmu(options.x);
  const y = toEmu(options.y);
  const cx = Math.max(1, toEmu(options.w));
  const cy = Math.max(1, toEmu(options.h));
  const colCount = Math.max(1, ...rows.map((r) => r.length));
  const rowCount = Math.max(1, rows.length);
  const colWidth = Math.max(1, Math.floor(cx / colCount));
  const rowHeight = Math.max(1, Math.floor(cy / rowCount));
  const borderColor = normalizeColor(options.border?.color) ?? "CCCCCC";
  const borderW = Math.round((options.border?.pt ?? 1) * 12700);
  const fillColor = normalizeColor(options.fill?.color);

  const borderXml = (tag: string) =>
    `<a:${tag} w="${borderW}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:srgbClr val="${borderColor}"/></a:solidFill></a:${tag}>`;
  const cellFillXml = fillColor
    ? `<a:solidFill><a:srgbClr val="${fillColor}"/></a:solidFill>`
    : "";

  const gridCols = Array.from(
    { length: colCount },
    () => `<a:gridCol w="${colWidth}"/>`,
  ).join("");

  const rowsXml = rows
    .map((row) => {
      const cellsXml = Array.from({ length: colCount }, (_, colIdx) => {
        const cell = row[colIdx] ?? { text: "" };
        const runXml = buildRunXml(cell.text ?? "", cell.options ?? {}, {
          fontSize: options.fontSize ?? 14,
          color: options.color ?? "333333",
        });
        return `<a:tc>
  <a:txBody><a:bodyPr/><a:lstStyle/><a:p>${runXml}</a:p></a:txBody>
  <a:tcPr>${borderXml("lnL")}${borderXml("lnR")}${borderXml("lnT")}${borderXml("lnB")}${cellFillXml}</a:tcPr>
</a:tc>`;
      }).join("");
      return `<a:tr h="${rowHeight}">${cellsXml}</a:tr>`;
    })
    .join("");

  return `<p:graphicFrame>
  <p:nvGraphicFramePr>
    <p:cNvPr id="${shapeId}" name="Table ${shapeId}"/>
    <p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr>
    <p:nvPr/>
  </p:nvGraphicFramePr>
  <p:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></p:xfrm>
  <a:graphic>
    <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
      <a:tbl>
        <a:tblPr firstRow="1" bandRow="1"/>
        <a:tblGrid>${gridCols}</a:tblGrid>
        ${rowsXml}
      </a:tbl>
    </a:graphicData>
  </a:graphic>
</p:graphicFrame>`;
}

function buildSlideXml(slide: PptxSlide): string {
  let shapeId = 2;
  const body = slide.elements
    .map((el) => {
      const id = shapeId++;
      if (el.kind === "text") {
        return buildTextBoxXml(id, el.segments, el.options);
      }
      if (el.kind === "image") {
        return buildImageXml(id, el.relId, el.x, el.y, el.w, el.h);
      }
      return buildTableXml(id, el.rows, el.options);
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${body}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
}

function buildSlideRelsXml(
  rels: Array<{ id: string; target: string }>,
): string {
  const imageRels = rels
    .map(
      (r) =>
        `<Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${r.target}"/>`,
    )
    .join("\n  ");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  ${imageRels}
</Relationships>`;
}

function buildContentTypesXml(slideCount: number, media: MediaEntry[]): string {
  const mediaExts = new Map<string, string>();
  for (const item of media) {
    mediaExts.set(item.ext, item.contentType);
  }
  const mediaDefaults = [...mediaExts.entries()]
    .map(([ext, ct]) => `<Default Extension="${ext}" ContentType="${ct}"/>`)
    .join("\n  ");
  const slideOverrides = Array.from(
    { length: slideCount },
    (_, i) =>
      `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
  ).join("\n  ");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${mediaDefaults}
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${slideOverrides}
</Types>`;
}

function buildPresentationXml(slideCount: number): string {
  const sldIds = Array.from(
    { length: slideCount },
    (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`,
  ).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>${sldIds}</p:sldIdLst>
  <p:sldSz cx="${SLIDE_WIDTH_EMU}" cy="${SLIDE_HEIGHT_EMU}"/>
  <p:notesSz cx="${SLIDE_HEIGHT_EMU}" cy="${SLIDE_WIDTH_EMU}"/>
</p:presentation>`;
}

function buildPresentationRelsXml(slideCount: number): string {
  const slideRels = Array.from(
    { length: slideCount },
    (_, i) =>
      `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`,
  ).join("\n  ");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  ${slideRels}
</Relationships>`;
}

const ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;

const SLIDE_MASTER_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`;

const SLIDE_MASTER_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;

const SLIDE_LAYOUT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;

const SLIDE_LAYOUT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

const THEME_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme">
  <a:themeElements>
    <a:clrScheme name="Office">
      <a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2>
      <a:accent1><a:srgbClr val="4F81BD"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2>
      <a:accent3><a:srgbClr val="9BBB59"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4>
      <a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6>
      <a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Office">
      <a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Office">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`;

// Minimal standard PKZIP writer (DEFLATE via node:zlib + CRC32)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    const byte = data[i] ?? 0;
    const tableEntry = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = tableEntry ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipArchive(
  entries: Array<{ name: string; data: Buffer }>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const uncompressed = entry.data;
    const compressed = deflateRawSync(uncompressed);
    const checksum = crc32(uncompressed);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBytes, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBytes);
    offset += localHeader.length + nameBytes.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}
