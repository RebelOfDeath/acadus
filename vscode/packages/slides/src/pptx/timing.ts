/** Overlay steps as animations that start on a click. */

/** A shape, or one paragraph of it, with the steps on which it shows. */
export interface Animated {
  shape: number;
  /** Paragraph of the shape. The whole shape when absent. */
  paragraph?: number;
  /** One entry for each step. */
  visible: readonly boolean[];
  /** Whether the shape is a text box, which PowerPoint lists as built. */
  text: boolean;
  /** Whether the shape has a fill that appears with its text. */
  filled?: boolean;
}

interface Effect {
  target: Animated;
  show: boolean;
  /** The how manyth effect of this shape or paragraph. Effects on the same text need different groups. */
  group: number;
}

const START = '<p:stCondLst><p:cond delay="0"/></p:stCondLst>';

/** The `p:timing` element, or an empty string when nothing changes on a click. */
export function timingXml(animated: readonly Animated[], steps: number): string {
  let nextId = 3;
  const id = () => nextId++;
  const seen = new Map<Animated, number>();
  const builds = new Set<string>();

  const effectXml = ({ target, show, group }: Effect, first: boolean): string => {
    const { shape, paragraph } = target;
    const node = first ? 'clickEffect' : 'withEffect';
    const range =
      paragraph === undefined
        ? '/>'
        : `><p:txEl><p:pRg st="${paragraph}" end="${paragraph}"/></p:txEl></p:spTgt>`;
    if (target.text) {
      const build = paragraph === undefined ? '' : ' build="p"';
      const background = target.filled ? ' animBg="1"' : '';
      builds.add(`<p:bldP spid="${shape}" grpId="${group}"${build}${background}/>`);
    }
    return (
      `<p:par><p:cTn id="${id()}" presetID="1" presetClass="${show ? 'entr' : 'exit'}" presetSubtype="0" ` +
      `fill="hold"${target.text ? ` grpId="${group}"` : ''} nodeType="${node}">${START}<p:childTnLst><p:set>` +
      `<p:cBhvr><p:cTn id="${id()}" dur="1" fill="hold">${START}</p:cTn><p:tgtEl><p:spTgt spid="${shape}"${range}` +
      '</p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr>' +
      `<p:to><p:strVal val="${show ? 'visible' : 'hidden'}"/></p:to></p:set></p:childTnLst></p:cTn></p:par>`
    );
  };

  let clicks = '';
  for (let step = 1; step < steps; step++) {
    const effects: Effect[] = [];
    for (const target of animated) {
      const show = target.visible[step] === true;
      if (show === (target.visible[step - 1] === true)) continue;
      const group = seen.get(target) ?? 0;
      seen.set(target, group + 1);
      effects.push({ target, show, group });
    }
    if (effects.length === 0) continue;
    clicks +=
      `<p:par><p:cTn id="${id()}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>` +
      `<p:childTnLst><p:par><p:cTn id="${id()}" fill="hold">${START}<p:childTnLst>` +
      effects.map((effect, index) => effectXml(effect, index === 0)).join('') +
      '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>';
  }
  if (clicks === '') return '';
  return (
    '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>' +
    '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>' +
    `${clicks}</p:childTnLst></p:cTn>` +
    '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>' +
    '<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst>' +
    '</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>' +
    (builds.size > 0 ? `<p:bldLst>${[...builds].join('')}</p:bldLst>` : '') +
    '</p:timing>'
  );
}

/** What PowerPoint has for each of Beamer's transitions. */
const TRANSITIONS: Readonly<Record<string, string>> = {
  transblindshorizontal: '<p:blinds dir="horz"/>',
  transblindsvertical: '<p:blinds dir="vert"/>',
  transboxin: '<p:zoom dir="in"/>',
  transboxout: '<p:zoom dir="out"/>',
  transcover: '<p:cover dir="r"/>',
  transdissolve: '<p:dissolve/>',
  transfade: '<p:fade/>',
  transfly: '<p:cover dir="r"/>',
  transglitter: '<p:dissolve/>',
  transpush: '<p:push dir="r"/>',
  transsplithorizontalin: '<p:split orient="horz" dir="in"/>',
  transsplithorizontalout: '<p:split orient="horz" dir="out"/>',
  transsplitverticalin: '<p:split orient="vert" dir="in"/>',
  transsplitverticalout: '<p:split orient="vert" dir="out"/>',
  transuncover: '<p:pull dir="r"/>',
  transwipe: '<p:wipe dir="r"/>',
};

/** The `p:transition` element, or an empty string for a transition that PowerPoint does not have or need. */
export function transitionXml(name: string | undefined): string {
  const effect = name === undefined ? undefined : TRANSITIONS[name];
  return effect === undefined ? '' : `<p:transition spd="med">${effect}</p:transition>`;
}
