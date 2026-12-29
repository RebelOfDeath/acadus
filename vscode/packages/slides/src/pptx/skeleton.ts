/** The parts every presentation has: theme, master, layouts, notes master and document properties. */

import type { Package } from './opc';
import { attributes, escapeText, NAMESPACES } from './xml';

/** A place on a slide in EMU. */
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const EMU_PER_CM = 360000;

export const TYPES = {
  presentation:
    'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
  slide: 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml',
  notes: 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml',
  master: 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml',
  layout: 'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml',
  notesMaster: 'application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml',
  presentationProperties:
    'application/vnd.openxmlformats-officedocument.presentationml.presProps+xml',
  viewProperties: 'application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml',
  tableStyles: 'application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml',
  theme: 'application/vnd.openxmlformats-officedocument.theme+xml',
  core: 'application/vnd.openxmlformats-package.core-properties+xml',
  app: 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
} as const;

/** The look of the deck that new text takes over: what most of its text has. */
export interface Look {
  /** `#rrggbb`. */
  text: string;
  background: string;
  title: string;
  accent: string;
  font: string;
  titleFont: string;
  /** Hundredths of a point. */
  size: number;
  titleSize: number;
  titleBold: boolean;
  titleFrame: Frame;
}

export type LayoutName = 'title' | 'content' | 'titleOnly' | 'blank';

export const LAYOUTS: Readonly<Record<LayoutName, { part: string; type: string; name: string }>> = {
  title: { part: 'ppt/slideLayouts/slideLayout1.xml', type: 'title', name: 'Title Slide' },
  content: { part: 'ppt/slideLayouts/slideLayout2.xml', type: 'obj', name: 'Title and Content' },
  titleOnly: { part: 'ppt/slideLayouts/slideLayout3.xml', type: 'titleOnly', name: 'Title Only' },
  blank: { part: 'ppt/slideLayouts/slideLayout4.xml', type: 'blank', name: 'Blank' },
};

const MASTER = 'ppt/slideMasters/slideMaster1.xml';
const NOTES_MASTER = 'ppt/notesMasters/notesMaster1.xml';

export function frameXml(tag: 'a:xfrm' | 'p:xfrm', { x, y, width, height }: Frame): string {
  return `<${tag}><a:off x="${x}" y="${y}"/><a:ext cx="${width}" cy="${height}"/></${tag}>`;
}

export function solidFill(color: string): string {
  return `<a:solidFill><a:srgbClr val="${color.replace('#', '').toUpperCase()}"/></a:solidFill>`;
}

/** The background of a slide or layout from a picture that is already related to it. */
export function backgroundXml(relationship: string): string {
  return (
    `<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${relationship}"/><a:srcRect/>` +
    '<a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>'
  );
}

export const GROUP_ROOT =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>' +
  '<a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

function themeXml(look: Look): string {
  const color = (name: string, value: string) =>
    `<a:${name}><a:srgbClr val="${value.replace('#', '').toUpperCase()}"/></a:${name}>`;
  const font = (name: string, face: string) =>
    `<a:${name}><a:latin typeface="${face}"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (width: number) =>
    `<a:ln w="${width}" cap="flat" cmpd="sng" algn="ctr">${fill}<a:prstDash val="solid"/></a:ln>`;
  const effect = '<a:effectStyle><a:effectLst/></a:effectStyle>';
  return (
    '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Beamer">' +
    '<a:themeElements><a:clrScheme name="Beamer">' +
    color('dk1', look.text) +
    color('lt1', look.background) +
    color('dk2', look.title) +
    color('lt2', look.background) +
    color('accent1', look.accent) +
    color('accent2', '#1f77b4') +
    color('accent3', '#ff7f0e') +
    color('accent4', '#2ca02c') +
    color('accent5', '#9467bd') +
    color('accent6', '#8c564b') +
    color('hlink', look.accent) +
    color('folHlink', look.accent) +
    `</a:clrScheme><a:fontScheme name="Beamer">${font('majorFont', look.titleFont)}` +
    `${font('minorFont', look.font)}</a:fontScheme><a:fmtScheme name="Beamer">` +
    `<a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst>` +
    `<a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>` +
    `<a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst>` +
    `<a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements>` +
    '<a:objectDefaults/><a:extraClrSchemeLst/></a:theme>'
  );
}

function placeholder(
  id: number,
  name: string,
  type: string,
  index: number | undefined,
  frame: Frame | undefined,
  prompt: string,
  body = '<a:bodyPr/>',
): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>` +
    `<p:ph${attributes({ type, idx: index })}/></p:nvPr></p:nvSpPr>` +
    `<p:spPr>${frame ? frameXml('a:xfrm', frame) : ''}</p:spPr>` +
    `<p:txBody>${body}<a:lstStyle/>${prompt}</p:txBody></p:sp>`
  );
}

const TITLE_PROMPT =
  '<a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit the title</a:t></a:r></a:p>';
const BODY_PROMPT = ['First level', 'Second level', 'Third level']
  .map(
    (text, level) =>
      `<a:p><a:pPr lvl="${level}"/><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p>`,
  )
  .join('');

function levels(look: Look): string {
  const step = 285750;
  return Array.from({ length: 9 }, (_, level) => {
    const size = Math.round(look.size * [1, 0.92, 0.85][Math.min(level, 2)]!);
    return (
      `<a:lvl${level + 1}pPr marL="${step * (level + 1)}" indent="${-step}" algn="l" defTabSz="914400" rtl="0" ` +
      'eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:spcBef><a:spcPts val="600"/></a:spcBef>' +
      '<a:buClr><a:schemeClr val="accent1"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="&#8226;"/>' +
      `<a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>` +
      `<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${level + 1}pPr>`
    );
  }).join('');
}

function otherLevels(size: number): string {
  return Array.from(
    { length: 9 },
    (_, level) =>
      `<a:lvl${level + 1}pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">` +
      `<a:defRPr sz="${size}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>` +
      `<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${level + 1}pPr>`,
  ).join('');
}

const COLOR_MAP =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" ' +
  'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

export interface SkeletonInput {
  look: Look;
  slideWidth: number;
  slideHeight: number;
  /** Media parts for the backgrounds of layouts. */
  backgrounds: Partial<Record<LayoutName, string>>;
  slides: { part: string; section?: number }[];
  sections: string[];
  properties: { title?: string; author?: string; subject?: string; created: Date };
  hasNotes: boolean;
}

/** Adds everything but the slides. */
export function addSkeleton(pack: Package, input: SkeletonInput): void {
  const { look, slideWidth, slideHeight } = input;
  const margin = look.titleFrame.x;
  const top = Math.min(look.titleFrame.y + look.titleFrame.height, slideHeight / 2);
  const bodyTop = Math.round(top + slideHeight * 0.04);
  const bodyFrame: Frame = {
    x: margin,
    y: bodyTop,
    width: Math.max(slideWidth - 2 * margin, slideWidth / 4),
    height: Math.round(slideHeight * 0.9) - bodyTop,
  };

  pack.addXml('ppt/theme/theme1.xml', TYPES.theme, themeXml(look));

  const master = pack.relationshipsOf(MASTER);
  const layoutIds = Object.values(LAYOUTS)
    .map(
      ({ part }, index) =>
        `<p:sldLayoutId id="${2147483649 + index}" r:id="${master.part('slideLayout', part)}"/>`,
    )
    .join('');
  master.part('theme', 'ppt/theme/theme1.xml');
  const noInsets = '<a:bodyPr vert="horz" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0"';
  pack.addXml(
    MASTER,
    TYPES.master,
    `<p:sldMaster ${NAMESPACES}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill>` +
      `<a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP_ROOT}` +
      placeholder(
        2,
        'Title Placeholder 1',
        'title',
        undefined,
        look.titleFrame,
        TITLE_PROMPT,
        `${noInsets} anchor="ctr"><a:normAutofit/></a:bodyPr>`,
      ) +
      placeholder(
        3,
        'Text Placeholder 2',
        'body',
        1,
        bodyFrame,
        BODY_PROMPT,
        `${noInsets}><a:normAutofit/></a:bodyPr>`,
      ) +
      `</p:spTree></p:cSld>${COLOR_MAP}<p:sldLayoutIdLst>${layoutIds}</p:sldLayoutIdLst><p:txStyles><p:titleStyle>` +
      '<a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">' +
      `<a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/><a:defRPr sz="${look.titleSize}" b="${look.titleBold ? 1 : 0}" kern="1200">` +
      '<a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/>' +
      `<a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${levels(look)}</p:bodyStyle>` +
      `<p:otherStyle>${otherLevels(look.size)}</p:otherStyle></p:txStyles></p:sldMaster>`,
  );

  const big: Frame = {
    x: margin,
    y: Math.round(slideHeight * 0.25),
    width: bodyFrame.width,
    height: Math.round(slideHeight * 0.25),
  };
  const shapes: Record<LayoutName, string> = {
    title:
      placeholder(
        2,
        'Title 1',
        'ctrTitle',
        undefined,
        big,
        TITLE_PROMPT,
        '<a:bodyPr anchor="b"/>',
      ) +
      placeholder(
        3,
        'Subtitle 2',
        'subTitle',
        1,
        { ...big, y: Math.round(slideHeight * 0.54) },
        '<a:p><a:pPr marL="0" indent="0"><a:buNone/></a:pPr><a:r><a:rPr lang="en-US"/><a:t>Click to edit the subtitle</a:t></a:r></a:p>',
      ),
    content:
      placeholder(2, 'Title 1', 'title', undefined, undefined, TITLE_PROMPT) +
      placeholder(3, 'Content Placeholder 2', 'obj', 1, undefined, BODY_PROMPT).replace(
        ' type="obj"',
        '',
      ),
    titleOnly: placeholder(2, 'Title 1', 'title', undefined, undefined, TITLE_PROMPT),
    blank: '',
  };
  for (const [key, { part, type, name }] of Object.entries(LAYOUTS) as [
    LayoutName,
    (typeof LAYOUTS)[LayoutName],
  ][]) {
    const relationships = pack.relationshipsOf(part);
    relationships.part('slideMaster', MASTER);
    const picture = input.backgrounds[key];
    const background =
      picture === undefined ? '' : backgroundXml(relationships.part('image', picture));
    pack.addXml(
      part,
      TYPES.layout,
      `<p:sldLayout ${NAMESPACES} type="${type}" preserve="1"><p:cSld name="${name}">${background}<p:spTree>` +
        `${GROUP_ROOT}${shapes[key]}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    );
  }

  if (input.hasNotes) {
    const plain: Look = {
      ...look,
      text: '#000000',
      background: '#ffffff',
      title: '#000000',
      font: 'Arial',
      titleFont: 'Arial',
    };
    pack.addXml('ppt/theme/theme2.xml', TYPES.theme, themeXml(plain));
    pack.relationshipsOf(NOTES_MASTER).part('theme', 'ppt/theme/theme2.xml');
    pack.addXml(
      NOTES_MASTER,
      TYPES.notesMaster,
      `<p:notesMaster ${NAMESPACES}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill>` +
        `<a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP_ROOT}` +
        slideImage(slideWidth, slideHeight) +
        placeholder(3, 'Notes Placeholder 2', 'body', 1, NOTES_FRAME, BODY_PROMPT) +
        `</p:spTree></p:cSld>${COLOR_MAP}<p:notesStyle>${otherLevels(1200)}</p:notesStyle></p:notesMaster>`,
    );
  }

  addPresentation(pack, input);
  addProperties(pack, input);
}

const NOTES_WIDTH = 6858000;
const NOTES_HEIGHT = 9144000;
const NOTES_FRAME: Frame = { x: 685800, y: 4400550, width: 5486400, height: 3600450 };

/** The place for the small picture of the slide on a page of notes. */
function slideImage(slideWidth: number, slideHeight: number): string {
  const height = 3086100;
  const width = Math.min(Math.round((height * slideWidth) / slideHeight), NOTES_WIDTH - 685800);
  const frame = {
    x: Math.round((NOTES_WIDTH - width) / 2),
    y: 1143000,
    width,
    height: Math.round((width * slideHeight) / slideWidth),
  };
  return (
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" ' +
    'noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr>' +
    `${frameXml('a:xfrm', frame)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp>`
  );
}

/** Adds the notes of a slide. Each entry is a paragraph. */
export function addNotes(
  pack: Package,
  index: number,
  slidePart: string,
  paragraphs: readonly string[],
  slideWidth: number,
  slideHeight: number,
): void {
  const part = `ppt/notesSlides/notesSlide${index}.xml`;
  const relationships = pack.relationshipsOf(part);
  relationships.part('notesMaster', NOTES_MASTER);
  relationships.part('slide', slidePart);
  pack.relationshipsOf(slidePart).part('notesSlide', part);
  const text = paragraphs
    .map((line) =>
      line === ''
        ? '<a:p><a:endParaRPr lang="en-US"/></a:p>'
        : `<a:p><a:r><a:rPr lang="en-US"/><a:t>${escapeText(line)}</a:t></a:r></a:p>`,
    )
    .join('');
  pack.addXml(
    part,
    TYPES.notes,
    `<p:notes ${NAMESPACES}><p:cSld><p:spTree>${GROUP_ROOT}${slideImage(slideWidth, slideHeight)}` +
      placeholder(3, 'Notes Placeholder 2', 'body', 1, undefined, text) +
      '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>',
  );
}

/** A stable GUID for the section with this number, so that the file is reproducible. */
function sectionId(index: number): string {
  return `{ACAD0005-0000-4000-8000-${(index + 1).toString(16).toUpperCase().padStart(12, '0')}}`;
}

function addPresentation(pack: Package, input: SkeletonInput): void {
  const part = 'ppt/presentation.xml';
  pack.relationshipsOf('').part('officeDocument', part);
  const relationships = pack.relationshipsOf(part);
  const master = relationships.part('slideMaster', MASTER);
  const slideId = (index: number) => 256 + index;
  const slides = input.slides.map(
    (slide, index) =>
      `<p:sldId id="${slideId(index)}" r:id="${relationships.part('slide', slide.part)}"/>`,
  );
  const notes = input.hasNotes
    ? `<p:notesMasterIdLst><p:notesMasterId r:id="${relationships.part('notesMaster', NOTES_MASTER)}"/></p:notesMasterIdLst>`
    : '';
  relationships.part('presProps', 'ppt/presProps.xml');
  relationships.part('viewProps', 'ppt/viewProps.xml');
  relationships.part('theme', 'ppt/theme/theme1.xml');
  relationships.part('tableStyles', 'ppt/tableStyles.xml');

  let sections = '';
  if (input.sections.length > 0) {
    // Every slide has to be in a section, so the slides before the first one get their own.
    const names = [undefined, ...input.sections];
    sections = names
      .map((name, index) => {
        const ids = input.slides.flatMap((slide, at) =>
          (slide.section ?? -1) === index - 1 ? [`<p14:sldId id="${slideId(at)}"/>`] : [],
        );
        if (name === undefined && ids.length === 0) return '';
        return (
          `<p14:section${attributes({ name: name ?? 'Default Section', id: sectionId(index) })}>` +
          `<p14:sldIdLst>${ids.join('')}</p14:sldIdLst></p14:section>`
        );
      })
      .join('');
    sections =
      '<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}">' +
      '<p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">' +
      `${sections}</p14:sectionLst></p:ext></p:extLst>`;
  }
  const standard = input.slideWidth === 9144000 && input.slideHeight === 6858000;
  pack.addXml(
    part,
    TYPES.presentation,
    `<p:presentation ${NAMESPACES} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" ` +
      `r:id="${master}"/></p:sldMasterIdLst>${notes}<p:sldIdLst>${slides.join('')}</p:sldIdLst>` +
      `<p:sldSz cx="${input.slideWidth}" cy="${input.slideHeight}"${standard ? ' type="screen4x3"' : ''}/>` +
      `<p:notesSz cx="${NOTES_WIDTH}" cy="${NOTES_HEIGHT}"/><p:defaultTextStyle>${otherLevels(1800)}` +
      `</p:defaultTextStyle>${sections}</p:presentation>`,
  );
  pack.addXml(
    'ppt/presProps.xml',
    TYPES.presentationProperties,
    `<p:presentationPr ${NAMESPACES}/>`,
  );
  pack.addXml('ppt/viewProps.xml', TYPES.viewProperties, `<p:viewPr ${NAMESPACES}/>`);
  pack.addXml(
    'ppt/tableStyles.xml',
    TYPES.tableStyles,
    '<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>',
  );
}

function addProperties(pack: Package, input: SkeletonInput): void {
  const { title, author, subject, created } = input.properties;
  const root = pack.relationshipsOf('');
  root.part(
    'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
    'docProps/core.xml',
  );
  root.part('extended-properties', 'docProps/app.xml');
  const stamp = created.toISOString().replace(/\.\d+Z$/, 'Z');
  const element = (name: string, value: string | undefined) =>
    value ? `<${name}>${escapeText(value)}</${name}>` : '';
  pack.addXml(
    'docProps/core.xml',
    TYPES.core,
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
      'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      element('dc:title', title) +
      element('dc:subject', subject) +
      element('dc:creator', author) +
      element('cp:lastModifiedBy', author) +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created>` +
      `<dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`,
  );
  pack.addXml(
    'docProps/app.xml',
    TYPES.app,
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
      `<Application>Acadus</Application><Slides>${input.slides.length}</Slides></Properties>`,
  );
}
