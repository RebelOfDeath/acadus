/**
 * Marks for a copy of the deck, with which TeX writes where each element landed, and reading what it wrote.
 *
 * A mark adds no line and no space, and it must not move anything:
 * - Text is marked inside its paragraph, after `\leavevmode`, where the text itself would start the paragraph. The
 *   left edge comes from a `\vadjust` after the first line, so that centered text has one too.
 * - Between paragraphs a mark takes back the last skip, writes, and puts the skip back, since LaTeX looks at it.
 * - Pictures and tables go through a box, whose size TeX knows. A display formula cannot, since a mark after it would
 *   start another line, so it has marks inside and is set a second time in a box that is thrown away.
 * The style is written as it is at the mark, and the position as it is when the page is shipped.
 */
import { flattenElements, boxCommand, environmentEnd, textParts, trimRange } from './parse';
import { parseTable } from './tables';
import { argument, controlEnd, environmentName, groupEnd, skipSpace, stripComments } from './tex';
import { isTextCommand, textDefinitions } from './text';
import type {
  Box,
  Deck,
  FooterText,
  MarkedSource,
  MarkOptions,
  MeasuredPage,
  MeasuredText,
  Measurements,
  Slide,
  SlideElement,
  TextRange,
  TextStyle,
} from './types';

const TITLE = '-1';
const SUBTITLE = '-2';

/** Beamer colors that an export can use, by the name of the Beamer color. */
const BEAMER_COLORS = [
  'normal text',
  'structure',
  'alerted text',
  'example text',
  'title',
  'frametitle',
  'block title',
  'block body',
  'block title alerted',
  'block body alerted',
  'block title example',
  'block body example',
  'itemize item',
  'enumerate item',
];

// One line, since the lines of the copy are those of the document. `|` gets its usual meaning first, because a
// document may have made it active.
const DEFINITIONS = [
  '\\makeatletter\\edef\\acs@bar{\\catcode`\\noexpand\\|=\\the\\catcode`\\|\\relax}\\catcode`\\|=12\\relax',
  '\\newwrite\\acs@out\\immediate\\openout\\acs@out=\\jobname.marks\\relax',
  '\\newcount\\acs@p\\global\\acs@p=-1\\relax\\newbox\\acs@b\\newskip\\acs@s',
  '\\ifdefined\\pdfsavepos\\let\\acs@save\\pdfsavepos\\let\\acs@x\\pdflastxpos\\let\\acs@y\\pdflastypos',
  '\\else\\let\\acs@save\\savepos\\let\\acs@x\\lastxpos\\let\\acs@y\\lastypos\\fi',
  // What is hidden goes into a layer that is off. Unlike a clip, it leaves the state of the graphics alone.
  '\\def\\acs@layer{<</Type/OCG/Name(Acadus)>>}',
  '\\def\\acs@catalog#1{/OCProperties<</OCGs[#1]/D<</OFF[#1]/Order[]>>>>}\\def\\acs@resource#1{/Properties<</AcadusOff #1>>}',
  '\\ifdefined\\XeTeXversion\\def\\acs@literal#1{\\special{pdf:literal direct #1}}',
  '\\def\\acs@off{\\acs@literal{/OC /AcadusOff BDC}\\special{pdf:put @resources <<\\acs@resource{@acadusoff}>>}}',
  '\\def\\acs@setup{\\special{pdf:obj @acadusoff \\acs@layer}\\special{pdf:put @catalog <<\\acs@catalog{@acadusoff}>>}}',
  '\\else\\ifdefined\\directlua\\def\\acs@literal#1{\\pdfextension literal page{#1}}',
  '\\def\\acs@off{\\acs@literal{/OC /AcadusOff BDC}}',
  '\\def\\acs@prepare{\\immediate\\pdfextension obj{\\acs@layer}\\edef\\acs@o{\\the\\numexpr\\pdffeedback lastobj\\relax\\space 0 R}',
  '\\pdfextension catalog{\\acs@catalog{\\acs@o}}',
  '\\edef\\acs@t{\\pdfvariable pageresources{\\the\\pdfvariable pageresources \\acs@resource{\\acs@o}}}\\global\\acs@t}',
  '\\else\\def\\acs@literal#1{\\pdfliteral page{#1}}\\def\\acs@off{\\acs@literal{/OC /AcadusOff BDC}}',
  '\\def\\acs@prepare{\\immediate\\pdfobj{\\acs@layer}\\edef\\acs@o{\\the\\pdflastobj\\space 0 R}\\pdfcatalog{\\acs@catalog{\\acs@o}}',
  '\\edef\\acs@t{\\pdfpageresources{\\the\\pdfpageresources\\acs@resource{\\acs@o}}}\\global\\acs@t}\\fi\\fi',
  '\\def\\acs@on{\\acs@literal{EMC}}',
  // The page and the position expand when the page is shipped, the rest at once.
  '\\def\\acs@w#1#2{\\acs@save\\begingroup\\edef\\acs@t{\\endgroup\\write\\acs@out{#1|\\noexpand\\the\\noexpand\\acs@p|',
  '\\noexpand\\the\\noexpand\\acs@x|\\noexpand\\the\\noexpand\\acs@y|#2}}\\acs@t}',
  '\\def\\acs@zero{0.0pt}',
  '\\def\\acs@dance#1{\\ifmmode#1\\else\\edef\\acs@t{\\the\\lastskip}\\ifx\\acs@t\\acs@zero#1\\else\\acs@s\\lastskip',
  '\\ifhmode\\unskip#1\\hskip\\acs@s\\else\\ifinner\\unskip\\else\\vskip-\\acs@s\\fi#1\\vskip\\acs@s\\fi\\fi\\fi}',
  '\\def\\acs@style{\\f@size|\\detokenize\\expandafter{\\f@family}|\\f@series|\\f@shape|\\detokenize\\expandafter{\\current@color}}',
  '\\def\\acs@h#1{\\if1#1\\acs@hide\\fi}\\def\\acs@i#1{\\if1#1\\acs@show\\fi}',
  // Frame, start and end of an element that TeX arranges, start of a column.
  // The auxiliary file keeps how far the number of a frame is from the count of frames, since some themes do not
  // number their title page.
  '\\protected\\def\\AcadusF#1#2{\\acs@dance{\\acs@w{F}{#1|\\number\\beamer@slideinframe|\\number\\linewidth}}',
  '\\if@filesw\\immediate\\write\\@auxout{\\global\\string\\@namedef{acs@n#1}{\\number\\numexpr\\c@framenumber-#2\\relax}}\\fi}',
  '\\protected\\def\\AcadusU#1#2{\\setcounter{framenumber}{\\numexpr#2+\\ifcsname acs@n#1\\endcsname\\csname acs@n#1\\endcsname\\else0\\fi\\relax}}',
  '\\def\\acs@mode{\\ifvmode v\\else h\\fi}',
  '\\protected\\def\\AcadusA#1#2{\\acs@dance{\\acs@w{A}{#1|\\acs@mode|\\number\\linewidth|\\number\\baselineskip}\\acs@h#2}}',
  '\\protected\\def\\AcadusZ#1#2{\\acs@dance{\\acs@w{Z}{#1|\\acs@mode|\\number\\baselineskip}\\acs@i#2}}',
  '\\protected\\def\\AcadusO#1{\\acs@dance{\\acs@w{O}{#1|\\number\\linewidth|\\acs@mode}}\\ignorespaces}',
  '\\protected\\def\\AcadusC#1#2#3{\\AcadusA{#1}{#2}\\AddToHookNext{env/#3/after}{\\AcadusZ{#1}{#2}}}',
  // Text.
  '\\protected\\def\\AcadusT#1#2{\\leavevmode\\acs@w{T}{#1|#2|\\number\\linewidth|\\number\\baselineskip|\\acs@style}',
  '\\ifinner\\else\\vadjust{\\acs@w{L}{#1|#2}}\\fi}',
  '\\protected\\def\\AcadusE#1#2{\\ifvmode\\acs@dance{\\acs@w{E}{#1|#2|v}}\\else\\acs@w{E}{#1|#2|h}\\fi}',
  '\\protected\\def\\AcadusH{\\acs@hide}\\protected\\def\\AcadusI{\\acs@show}',
  '\\protected\\def\\AcadusJ{\\acs@titlehide}\\protected\\def\\AcadusK{\\acs@titleshow}',
  // Pictures and tables.
  '\\protected\\def\\AcadusB{\\leavevmode\\setbox\\acs@b\\hbox\\bgroup\\color@setgroup}',
  '\\protected\\def\\AcadusD#1#2{\\color@endgroup\\egroup\\acs@w{B}{#1|\\number\\wd\\acs@b|\\number\\ht\\acs@b|\\number\\dp\\acs@b}',
  '\\acs@h#2\\box\\acs@b\\acs@i#2}',
  // Display math: the start and the end of a row, and the size.
  '\\protected\\def\\AcadusM#1#2{\\acs@w{M}{#1}\\acs@h#2}\\protected\\def\\AcadusN#1#2{\\acs@i#2\\acs@w{N}{#1}}',
  '\\protected\\long\\def\\AcadusQ#1#2{{\\setbox\\acs@b\\hbox{$\\displaystyle#2$}',
  '\\immediate\\write\\acs@out{D|#1|\\number\\wd\\acs@b|\\number\\ht\\acs@b|\\number\\dp\\acs@b}}}',
  // What the space above a formula depends on. The formula itself may have changed these for its rows.
  '\\protected\\def\\AcadusV#1#2{{\\immediate\\write\\acs@out{S|#1|#2|\\number\\baselineskip|\\number\\lineskip|\\number\\lineskiplimit|',
  '\\number\\abovedisplayskip|\\number\\abovedisplayshortskip|\\number\\jot|\\number\\linewidth|\\number\\fontdimen6\\font|',
  '\\expandafter\\ifx\\csname if@fleqn\\endcsname\\iftrue1\\else0\\fi}}}',
  // The title page prints texts that are stored elsewhere.
  '\\def\\acs@part#1#2#3{\\expandafter\\ifx\\csname#1\\endcsname\\@empty\\else',
  '\\expandafter\\let\\csname acs@old#1\\expandafter\\endcsname\\csname#1\\endcsname',
  '\\expandafter\\def\\csname#1\\endcsname{\\AcadusT{#2}{#3}\\AcadusH\\csname acs@old#1\\endcsname\\AcadusI\\AcadusE{#2}{#3}}\\fi}',
  '\\protected\\def\\AcadusP#1{\\acs@part{inserttitle}{#1}{0}\\acs@part{insertsubtitle}{#1}{1}',
  '\\acs@part{insertauthor}{#1}{2}\\acs@part{insertinstitute}{#1}{3}\\acs@part{insertdate}{#1}{4}}',
  '\\protected\\def\\AcadusR#1#2#3{\\let\\acs@titlepage\\titlepage\\def\\titlepage{\\AcadusF{#1}{#3}\\AcadusP{#2}\\AcadusA{#2}0',
  '\\acs@titlepage\\AcadusZ{#2}0}}\\protected\\def\\AcadusS{\\let\\titlepage\\acs@titlepage}',
  '\\def\\acs@color#1#2{\\ifcsname\\string\\color@#2\\endcsname\\extractcolorspecs{#2}\\acs@m\\acs@c',
  '\\expandafter\\acs@convert\\expandafter{\\acs@m}{#1}\\fi}',
  '\\def\\acs@convert#1#2{\\expandafter\\convertcolorspec\\expandafter{\\expandafter\\acs@first#1/\\relax}\\acs@c{HTML}\\acs@c',
  '\\immediate\\write\\acs@out{C|#2|\\acs@c}}\\def\\acs@first#1/#2\\relax{#1}',
  '\\def\\acs@mix#1#2{\\extractcolorspecs{#1}\\acs@m\\acs@c\\expandafter\\acs@convert\\expandafter{\\acs@m}{#2}}',
  '\\def\\acs@beamer#1{{\\usebeamercolor{#1}\\acs@color{#1.fg}{#1.fg}\\acs@color{#1.bg}{#1.bg}}}',
  '\\def\\acs@page{\\global\\advance\\acs@p by1\\relax',
  '\\immediate\\write\\acs@out{P|\\the\\acs@p|\\number\\paperwidth|\\number\\paperheight}}',
  '\\ifdefined\\AddToHook\\AddToHook{shipout/before}{\\acs@page}\\else\\RequirePackage{atbegshi}\\AtBeginShipout{\\acs@page}\\fi',
].join('');

/**
 * The texts at the foot of the page. The boxes of a footline set their text from commands such as `\insertshorttitle`,
 * so the text that comes out is worked out here, with the space between two texts as a mark. That happens only when
 * the box holds nothing but commands known to be harmless; any other box stays as it is, and so does its picture.
 */
const FOOT = [
  '\\ifdefined\\NewDocumentEnvironment\\newif\\ifacs@ok\\newcount\\acs@g\\newcount\\acs@k\\ExplSyntaxOn',
  // Whether a macro holds only text and commands that are known to be harmless. TeX looks at each content once.
  '\\cs_new_protected:Npn\\acs@check#1#2{\\tl_set:Nx\\l_tmpa_str{acs@at@\\tl_to_str:N#2}\\cs_if_exist:cF{\\l_tmpa_str}{\\acs@look#2}',
  '\\cs_gset_eq:cc{acs@fine@#1}{\\l_tmpa_str}\\cs_gset_eq:cc{acs@norm@#1}{\\l_tmpa_str @text}}',
  '\\cs_new_protected:Npn\\acs@look#1{\\tl_set_eq:NN\\l_tmpa_tl#1',
  // Beamer sets the number of the page in a box as wide as the highest one, which the text can do without.
  '\\tl_if_in:NnT\\l_tmpa_tl{\\setbox\\beamer@tempbox=\\hbox}{\\tl_if_in:NnT\\l_tmpa_tl{\\beamer@tempdim=\\wd\\beamer@tempbox\\makebox[\\beamer@tempdim][r]}',
  '{\\tl_set:Nx\\l_tmpa_tl{\\exp_after:wN\\acs@unbox\\l_tmpa_tl\\acs@stop}}}\\tl_gset_eq:cN{\\l_tmpa_str @text}\\l_tmpa_tl',
  '\\bool_set_true:N\\l_tmpa_bool\\exp_args:NV\\tl_analysis_map_inline:nn\\l_tmpa_tl{\\int_case:nnF{"##3}{{0}{\\exp_args:Nx\\acs@known{\\exp_after:wN\\cs_to_str:N##1}}',
  '{3}{\\bool_set_false:N\\l_tmpa_bool}{6}{\\bool_set_false:N\\l_tmpa_bool}}{}}',
  '\\bool_if:NTF\\l_tmpa_bool{\\cs_gset_eq:cN{\\l_tmpa_str}\\use_i:nn}{\\cs_gset_eq:cN{\\l_tmpa_str}\\use_ii:nn}}',
  '\\cs_new_protected:Npn\\acs@known#1{\\cs_if_exist:cF{acs@may@#1}{\\bool_set_false:N\\l_tmpa_bool}}',
  '\\cs_new:Npn\\acs@unbox#1\\setbox\\beamer@tempbox=\\hbox#2\\beamer@tempdim=\\wd\\beamer@tempbox\\makebox[\\beamer@tempdim][r]#3\\acs@stop{\\exp_not:n{#1#3}}',
  '\\clist_map_inline:nn{usebeamerfont,usebeamercolor,usebeamertemplate,color,bfseries,itshape,tiny,scriptsize,footnotesize,small,normalsize,',
  'vspace,leavevmode,ifbeamertemplateempty,hfill,hspace,quad,qquad,enspace,expandafter,ifblank,today,and,inst,strut,nobreak,unskip,ignorespaces,',
  'nobreakspace,&,\\c_percent_str,\\c_hash_str,_,insertshorttitle,insertshortsubtitle,insertshortauthor,insertshortinstitute,insertshortdate,',
  'beamer@shorttitle,beamer@shortsubtitle,beamer@shortauthor,beamer@shortinstitute,beamer@shortdate,insertframenumber,inserttotalframenumber,',
  'insertmainframenumber,insertpagenumber,insertpresentationendpage,{,}}{\\cs_gset_eq:cN{acs@may@#1}\\prg_do_nothing:}',
  '\\ExplSyntaxOff',
  '\\def\\acs@checkall{\\@for\\acs@n:=beamer@shorttitle,beamer@shortsubtitle,beamer@shortauthor,beamer@shortinstitute,beamer@shortdate,',
  'beamer@@tmpl@page number in head/foot,beamer@@tmpl@frame footer,beamer@@tmpl@frame numbering\\do{',
  '\\expandafter\\ifx\\csname\\acs@n\\endcsname\\relax\\else\\edef\\acs@t{\\noexpand\\acs@check{\\acs@n}\\expandafter\\noexpand\\csname\\acs@n\\endcsname}\\acs@t\\fi}}',
  // The text, or a backslash that says that it is more than text.
  '\\def\\acs@get#1{\\ifcsname acs@fine@#1\\endcsname\\csname acs@fine@#1\\endcsname{\\csname acs@norm@#1\\endcsname}{\\@backslashchar}\\else\\expandafter\\ifx\\csname#1\\endcsname\\relax\\else\\@backslashchar\\fi\\fi}',
  '\\def\\acs@tmpl#1{\\ifx*#1\\expandafter\\acs@tmpl\\else\\acs@get{beamer@@tmpl@#1}\\fi}',
  '\\def\\acs@empty#1{\\expandafter\\ifx\\csname beamer@@tmpl@#1\\endcsname\\beamer@@empty\\expandafter\\@firstoftwo\\else\\expandafter\\@secondoftwo\\fi}',
  '\\begingroup\\catcode`\\~=13\\gdef\\acs@plain{\\def~{ }}\\endgroup',
  '\\ifdefined\\translatelet\\edef\\acs@t{\\noexpand\\translatelet\\noexpand\\acs@month{\\ifcase\\month\\or January\\or February\\or March',
  '\\or April\\or May\\or June\\or July\\or August\\or September\\or October\\or November\\or December\\fi}}\\acs@t',
  '\\else\\def\\acs@month{\\@backslashchar}\\fi',
  '\\long\\def\\acs@read#1{\\acs@okfalse\\edef\\acs@body{\\unexpanded{#1}}\\acs@check{body}\\acs@body\\csname acs@fine@body\\endcsname{\\acs@checkall',
  '\\begingroup\\acs@plain\\def\\usebeamerfont##1##{\\@gobble}\\def\\usebeamercolor##1##{\\@gobble}\\let\\usebeamertemplate\\acs@tmpl',
  '\\def\\hfill{[[acs:f]]}\\def\\hspace##1##{[[acs:s]]\\@gobble}\\def\\quad{ }\\def\\qquad{ }\\def\\enspace{ }\\def\\,{[[acs:t]]}',
  '\\def\\and{, }\\def\\inst##1{}\\def\\color##1##{\\@gobble}\\let\\vspace\\color\\let\\bfseries\\@empty\\let\\itshape\\@empty',
  '\\let\\tiny\\@empty\\let\\scriptsize\\@empty\\let\\footnotesize\\@empty\\let\\small\\@empty\\let\\normalsize\\@empty\\let\\leavevmode\\@empty\\let\\ifbeamertemplateempty\\acs@empty\\let\\strut\\@empty\\let\\nobreak\\@empty\\let\\unskip\\@empty\\let\\ignorespaces\\@empty\\def\\nobreakspace{ }',
  '\\edef\\&{\\string&}\\edef\\%{\\@percentchar}\\edef\\#{\\string##}\\def\\_{\\string_}',
  '\\def\\insertshorttitle{\\acs@get{beamer@shorttitle}}\\def\\insertshortsubtitle{\\acs@get{beamer@shortsubtitle}}',
  '\\def\\insertshortauthor{\\acs@get{beamer@shortauthor}}\\def\\insertshortinstitute{\\acs@get{beamer@shortinstitute}}',
  '\\def\\insertshortdate{\\acs@get{beamer@shortdate}}\\def\\insertframenumber{[[acs:n\\number\\c@framenumber]]}',
  '\\def\\translate##1{\\acs@month}\\protected@edef\\acs@t{\\acs@norm@body}\\xdef\\acs@text{\\detokenize\\expandafter{\\acs@t}}\\endgroup',
  '\\edef\\acs@t{\\noexpand\\in@{\\@backslashchar}{\\acs@text}}\\acs@t\\ifin@\\else\\edef\\acs@t{\\noexpand\\in@{\\string$}{\\acs@text}}\\acs@t',
  '\\ifin@\\else\\acs@oktrue\\fi\\fi}{}}',
  // The first mark comes where the paragraph starts, so that nothing starts it earlier.
  '\\def\\acs@from{\\acs@w{G}{f\\the\\acs@g|\\the\\acs@k}}',
  '\\def\\acs@to{\\acs@w{H}{f\\the\\acs@g|\\the\\acs@k|\\ifx\\acs@now\\@empty\\acs@style\\else\\acs@now\\fi}\\global\\let\\acs@now\\@empty\\global\\advance\\acs@k by1\\relax}',
  '\\def\\acs@begin{\\let\\acs@begin\\relax\\acs@w{K}{f\\the\\acs@g|\\acs@opts|\\acs@text}\\acs@from\\acs@hide\\global\\let\\acs@close\\acs@show}',
  // The style is that of the last thing printed, since the group that sets it can end before the text does.
  '\\def\\acs@watch#1{\\expandafter\\acs@@watch\\csname acs@say#1\\expandafter\\endcsname\\csname insert#1\\endcsname}',
  '\\def\\acs@@watch#1#2{\\let#1#2\\def#2{\\xdef\\acs@now{\\acs@style}#1}}\\global\\let\\acs@now\\@empty',
  '\\def\\acs@cut{\\@for\\acs@n:=shorttitle,shortsubtitle,shortauthor,shortinstitute,shortdate,framenumber\\do{\\expandafter\\acs@watch\\expandafter{\\acs@n}}',
  '\\let\\acs@fill\\hfill\\let\\acs@space\\hspace\\def\\hfill{\\leavevmode\\acs@to\\acs@fill\\acs@from}',
  '\\def\\hspace##1##{\\leavevmode\\acs@skip{##1}}}\\def\\acs@skip#1#2{\\acs@to\\acs@space#1{#2}\\acs@from}',
  '\\long\\def\\acs@set#1#2{\\global\\advance\\acs@g by1\\relax\\global\\acs@k=0\\relax\\global\\let\\acs@close\\relax\\edef\\acs@opts{\\detokenize{#1}}\\acs@cut',
  '\\ifhmode\\acs@begin\\else\\everypar\\expandafter{\\the\\everypar\\acs@begin}\\fi\\ignorespaces#2\\ifhmode\\unskip\\fi\\acs@close\\acs@to}',
  // Space below the text ends its paragraph, so it comes after the marks.
  '\\ExplSyntaxOn\\cs_new_protected:Npn\\acs@pick#1#2{\\tl_if_in:nnTF{#2}{\\vskip}{\\acs@part@#2\\acs@stop{#1}{#2}}',
  '{\\tl_clear:N\\acs@tail\\acs@choose{#1}{#2}{#2}}}',
  '\\cs_new_protected:Npn\\acs@part@#1\\vskip#2\\acs@stop#3#4{\\tl_set:Nn\\acs@tail{\\vskip#2}\\acs@choose{#3}{#1}{#4}}\\ExplSyntaxOff',
  '\\long\\def\\acs@choose#1#2#3{\\acs@read{#2}\\ifacs@ok\\expandafter\\@firstoftwo\\else\\expandafter\\@secondoftwo\\fi',
  '{\\acs@set{#1}{#2}\\acs@tail}{\\ignorespaces#3}}',
  '\\NewDocumentEnvironment{acs@box}{O{}m+!b}{\\acs@bcb[#1]{#2}\\expandafter\\let\\csname beamer@@tmpl@page number in head/foot\\endcsname\\acs@number',
  '\\acs@pick{#1}{#3}\\acs@ecb}{}',
  // A page number that stands outside a box.
  '\\def\\acs@alone{{\\expandafter\\acs@pick\\expandafter{\\expandafter a\\expandafter l\\expandafter o\\expandafter n\\expandafter e\\expandafter}',
  '\\expandafter{\\acs@number}}}',
  '\\def\\acs@footline{\\let\\acs@bcb\\beamercolorbox\\let\\acs@ecb\\endbeamercolorbox',
  '\\expandafter\\let\\expandafter\\beamercolorbox\\csname acs@box\\endcsname\\expandafter\\let\\expandafter\\endbeamercolorbox\\csname endacs@box\\endcsname',
  '\\expandafter\\let\\expandafter\\acs@number\\csname beamer@@tmpl@page number in head/foot\\endcsname',
  '\\ifx\\acs@number\\beamer@@empty\\else\\ifx\\acs@number\\relax\\else\\expandafter\\def\\csname beamer@@tmpl@page number in head/foot\\endcsname{\\acs@alone}\\fi\\fi}',
  // A footline without boxes is one text itself, or else its boxes and its page number are looked at.
  '\\long\\def\\acs@whole#1{\\acs@read{#1}\\ifacs@ok\\expandafter\\@firstoftwo\\else\\expandafter\\@secondoftwo\\fi{\\acs@set{alone}{#1}}{\\acs@footline#1}}',
  '\\expandafter\\let\\expandafter\\acs@foottemplate\\csname beamer@@tmpl@footline\\endcsname',
  '\\expandafter\\def\\csname beamer@@tmpl@footline\\endcsname{\\expandafter\\acs@whole\\expandafter{\\acs@foottemplate}}\\fi',
].join('');

const NOTHING =
  '\\let\\acs@hide\\relax\\let\\acs@show\\relax\\let\\acs@titlehide\\relax\\let\\acs@titleshow\\relax';
const LAYER =
  '\\AtBeginDocument{\\ifdefined\\XeTeXversion\\AddToHookNext{shipout/foreground}{\\acs@setup}\\else\\acs@prepare\\fi}';
const SHOW: Readonly<Record<NonNullable<MarkOptions['show']>, string>> = {
  all: NOTHING,
  theme: [
    LAYER,
    '\\let\\acs@hide\\acs@off\\let\\acs@show\\acs@on\\let\\acs@titlehide\\acs@off\\let\\acs@titleshow\\acs@on',
    // A frame that breaks over pages is hidden page by page, since a mark on one page cannot end on another.
    // Its title is on the same page and shows.
    '\\let\\acs@break\\beamer@autobreakframebox\\def\\beamer@autobreakframebox{\\acs@break\\ifbeamer@autobreak',
    '\\setbox\\beamer@framebox=\\hbox{\\acs@off\\box\\beamer@framebox\\acs@on}\\fi}',
    '\\addtobeamertemplate{frametitle}{\\ifbeamer@autobreak\\acs@on\\fi}{\\ifbeamer@autobreak\\acs@off\\fi}',
    // The number of a formula stands outside its marks.
    // So does the word before a caption.
    '\\addtobeamertemplate{caption}{\\acs@off}{\\acs@on}',
    '\\ifdefined\\tagform@\\let\\acs@tag\\tagform@\\def\\tagform@#1{\\acs@off\\acs@tag{#1}\\acs@on}\\fi',
  ].join(''),
  // The parts of the page that the theme draws are hidden, except the text of the title.
  elements: [
    LAYER,
    '\\let\\acs@hide\\relax\\let\\acs@show\\relax\\let\\acs@titlehide\\acs@on\\let\\acs@titleshow\\acs@off',
    '\\def\\acs@frame{\\let\\acs@head\\@oddhead\\let\\acs@foot\\@oddfoot',
    '\\def\\@oddhead{\\acs@off\\acs@head\\acs@on}\\def\\@oddfoot{\\acs@off\\acs@foot\\acs@on}',
    '\\let\\@evenhead\\@oddhead\\let\\@evenfoot\\@oddfoot}',
    '\\g@addto@macro\\ps@navigation{\\acs@frame}\\g@addto@macro\\ps@empty{\\acs@frame}',
    '\\pagestyle{navigation}\\addtobeamertemplate{frametitle}{\\acs@off}{\\acs@on}',
  ].join(''),
};

/** What decides on the space above a formula: rows have more of it, and a number moves a wide formula aside. */
type FormulaLayout = 'dollars' | 'line' | 'numbered' | 'rows' | 'multline';

interface Insertion {
  at: number;
  text: string;
  /** Marks at one offset: those that close come first, and of those that open the outer one. */
  order: number;
}

/** Collects the marks of one frame. */
class Marker {
  readonly insertions: Insertion[] = [];
  private count = 0;

  constructor(
    private readonly source: string,
    /** The number each frame has when every numbered frame counts one. */
    private readonly numbers: readonly number[],
  ) {}

  open(at: number, text: string): void {
    this.insertions.push({ at, text, order: 1e6 + this.count++ });
  }

  close(at: number, text: string): void {
    this.insertions.push({ at, text, order: -this.count++ });
  }

  slide(slide: Slide): void {
    const { source } = this;
    const { index } = slide;
    if (slide.range.from === slide.bodyRange.from) {
      // `\maketitle` outside a frame makes its own.
      this.open(slide.range.from, `\\AcadusR{${index}}{${index}/0}{${this.numbers[index]}}`);
      this.close(slide.range.to, '\\AcadusS{}');
      return;
    }
    this.open(slide.bodyRange.from, `\\AcadusF{${index}}{${this.numbers[index]}}`);
    for (const [part, id] of [
      [slide.title, TITLE],
      [slide.subtitle, SUBTITLE],
    ] as const) {
      const range = part && trimRange(source, part.range.from, part.range.to);
      if (!range || range.to <= range.from) continue;
      this.open(range.from, `\\AcadusT{${index}/${id}}{0}\\AcadusJ{}`);
      this.close(range.to, `\\AcadusK{}\\AcadusE{${index}/${id}}{0}`);
    }
    // TeX hides what breaks over pages with the page. A placed element is on a layer of its own.
    const breaks = slide.options.some((option) => /^allowframebreaks/.test(option));
    for (const element of slide.elements)
      this.element(element, breaks && !element.placement ? 0 : 1);
  }

  /** `hide` is 1 for the outermost elements, which are hidden as a whole. */
  private element(element: SlideElement, hide: 0 | 1): void {
    const { source } = this;
    const { id, kind, innerRange } = element;
    switch (kind) {
      case 'image':
      case 'tikz':
        this.box(element, hide);
        return;
      case 'table': {
        const name = environmentName(source, innerRange.from + 6)?.name;
        if (name === 'longtable') this.around(element, hide);
        else if (!this.box(element, hide)) this.cells(element);
        return;
      }
      case 'math':
        this.math(element, hide);
        return;
      case 'text':
        textParts(source, element).forEach((range, part) => this.text(id, part, range, hide));
        return;
      case 'list':
        this.around(element, hide);
        element.items?.forEach((item, part) => this.item(id, part, item.textRange));
        return;
      case 'code': {
        const name = environmentName(source, innerRange.from + 6)?.name;
        if (name && source.startsWith('\\begin', innerRange.from))
          this.open(innerRange.from, `\\AcadusC{${id}}${hide}{${name}}`);
        else this.around(element, hide);
        return;
      }
      case 'block': {
        this.around(element, hide);
        const title = element.block?.titleRange;
        const range = title && trimRange(source, title.from, title.to);
        if (range && range.to > range.from) {
          this.open(range.from, `\\AcadusT{${id}}{0}`);
          this.close(range.to, `\\AcadusE{${id}}{0}`);
        }
        for (const child of element.children ?? []) this.element(child, 0);
        return;
      }
      case 'columns':
        this.around(element, hide);
        for (const child of element.children ?? []) {
          // After `\begin{column}{width}`, where Beamer itself skips spaces.
          const start = this.columnStart(child);
          if (start !== undefined) this.open(start, `\\AcadusO{${child.id}}`);
          for (const inner of child.children ?? []) this.element(inner, 0);
        }
        return;
      case 'column':
        for (const child of element.children ?? []) this.element(child, hide);
        return;
      case 'titlepage':
        // Its decoration belongs to the theme, so only its texts are hidden.
        this.open(innerRange.from, `\\AcadusP{${id}}\\AcadusA{${id}}0`);
        this.close(innerRange.to, `\\AcadusZ{${id}}0`);
        return;
      case 'toc':
      case 'raw':
        this.around(element, hide);
        return;
    }
  }

  private around({ id, innerRange }: SlideElement, hide: 0 | 1): void {
    this.open(innerRange.from, `\\AcadusA{${id}}${hide}`);
    this.close(innerRange.to, `\\AcadusZ{${id}}${hide}`);
  }

  /** Returns whether the element is inside a command that scales it. */
  private box({ id, range, innerRange }: SlideElement, hide: 0 | 1): boolean {
    const outer = boxCommand(this.source, range.from, innerRange.from);
    const { from, to } = outer ?? innerRange;
    this.open(from, '\\AcadusB{}');
    this.close(to, `\\AcadusD{${id}}${hide}`);
    return outer !== undefined;
  }

  private columnStart(column: SlideElement): number | undefined {
    const { source } = this;
    let at = controlEnd(source, column.range.from);
    if (source.startsWith('\\begin', column.range.from)) at = environmentName(source, at)?.to ?? at;
    for (;;) {
      const next = argument(source, at, '[') ?? argument(source, at, '<');
      if (!next) break;
      at = next.to;
    }
    const width = argument(source, at, '{');
    if (!width) return undefined;
    return argument(source, width.to, '<')?.to ?? width.to;
  }

  private text(id: string, part: number, range: TextRange, hide: 0 | 1): void {
    const { source } = this;
    const { from } = range;
    const name = source[from] === '\\' ? source.slice(from + 1, controlEnd(source, from)) : '';
    if (name !== '' && !isTextCommand(name)) {
      // Unknown commands may not start a line of text, so nothing here may either.
      this.open(from, `\\AcadusA{${id}}${hide}`);
      this.close(range.to, `\\AcadusZ{${id}}${hide}`);
      return;
    }
    const to = this.textEnd(range);
    if (to <= from) return;
    this.open(from, `\\AcadusT{${id}}{${part}}${hide ? '\\AcadusH{}' : ''}`);
    this.close(to, `${hide ? '\\AcadusI{}' : ''}\\AcadusE{${id}}{${part}}`);
  }

  /** Before `\\` and `\par` at the end, after which a mark would make a line of its own. */
  private textEnd({ from, to }: TextRange): number {
    const { source } = this;
    for (;;) {
      const text = source.slice(from, to);
      const end =
        /(?:\\\\\*?(?:\[[^\]]*\])?|\\(?:par|newline|smallskip|medskip|bigskip|vspace\*?\{[^{}]*\}))\s*$/.exec(
          text,
        );
      if (!end || end.index === 0 || source[from + end.index - 1] === '\\') return to;
      to = trimRange(source, from, from + end.index).to;
    }
  }

  private item(id: string, part: number, range: TextRange): void {
    const { source } = this;
    if (range.to <= range.from) return;
    const text = source.slice(range.from, range.to);
    const start =
      /^(?:\\\[|\$\$|\\begin\s*\{(?!tikzpicture|tabular)|\\(?:vspace|vskip|vfill|bigskip|medskip|smallskip|par|setlength|centering|only|onslide|pause)(?![A-Za-z]))/;
    if (start.test(text)) return;
    const first = /^\\([A-Za-z]+)/.exec(text)?.[1];
    if (first && !isTextCommand(first) && !/^(includegraphics|begin|resizebox|tikz)$/.test(first))
      return;
    this.open(range.from, `\\AcadusT{${id}}{${part}}`);
    const to = this.textEnd(range);
    // After a display or an environment a mark would start another line.
    if (
      /(?:\\\]|\$\$|\\end\s*\{(?!tikzpicture|tabular)[^{}]*\})$/.test(source.slice(range.from, to))
    )
      return;
    this.close(to, `\\AcadusE{${id}}{${part}}`);
  }

  private cells({ id, innerRange }: SlideElement): void {
    const table = parseTable(this.source, innerRange);
    if (!table || table.special) return;
    let part = 0;
    for (const row of table.rows) {
      for (const cell of row.cells) {
        const { from, to } = cell.range;
        const text = this.source.slice(from, to);
        if (text !== '' && !/^\\(?:begin|multi|omit|noalign|hline|\[)|\\end\s*\{/.test(text)) {
          this.open(from, `\\AcadusT{${id}}{${part}}`);
          this.close(this.textEnd(cell.range), `\\AcadusE{${id}}{${part}}`);
        }
        part++;
      }
    }
  }

  private math({ id, innerRange }: SlideElement, hide: 0 | 1): void {
    const { source } = this;
    let { from, to } = innerRange;
    let name = '';
    if (source.startsWith('$$', from) || source.startsWith('\\[', from)) {
      from += 2;
      if (/(?:\$\$|\\\])$/.test(source.slice(from, to))) to -= 2;
      else return;
    } else {
      const environment = environmentName(source, from + 6);
      if (!environment) return;
      name = environment.name.replace('*', '');
      from = environment.to;
      const end = environmentEnd(source, environment.name, from, to);
      if (!end) return;
      to = end.from;
      if (name === 'alignat') from = argument(source, from, '{', to)?.to ?? from;
    }
    const content = trimRange(source, from, to);
    if (content.to <= content.from) return;
    const plain = stripComments(source.slice(content.from, content.to));
    const rows = /^(align|alignat|gather|flalign)$/.test(name) ? this.rows(content) : [content];
    const marked = name === 'multline' || name === 'eqnarray' ? [content] : rows;
    marked.forEach((row, index) => {
      this.open(row.from, `\\AcadusM{${id}}${index === 0 ? hide : 0}`);
      this.close(row.to, `\\AcadusN{${id}}${index === marked.length - 1 ? hide : 0}`);
    });

    const layout: FormulaLayout =
      name === 'multline'
        ? 'multline'
        : /^(align|alignat|gather|flalign|eqnarray)$/.test(name)
          ? 'rows'
          : name === 'equation' && !environmentName(source, innerRange.from + 6)?.name.endsWith('*')
            ? 'numbered'
            : source.startsWith('$$', innerRange.from)
              ? 'dollars'
              : 'line';
    this.open(innerRange.from, `\\AcadusV{${id}}{${layout}}`);
    // The second setting is for the size only: nothing in it may count, number or name something.
    const size = plain
      .replace(/\\(?:label|tag\*?)\s*\{[^{}]*\}/g, '')
      .replace(/\\(?:nonumber|notag|displaybreak|shoveleft|shoveright)(?![A-Za-z])/g, '')
      .replace(/\s*\n\s*/g, ' ')
      .replace(/(?:\\\\\s*)+$/, '')
      .trim();
    if (
      size === '' ||
      /\\(?:intertext|shortintertext|pause|onslide|footnote|begin\s*\{(?:multline|tikzpicture)|verb|input|global|refstepcounter|stepcounter)(?![A-Za-z])|<[^>]*[+.]/.test(
        size,
      )
    )
      return;
    const inner = /^(align|alignat|flalign|eqnarray)$/.test(name)
      ? `\\begin{aligned}[t]${size}\\end{aligned}`
      : /^(gather|multline)$/.test(name)
        ? `\\begin{gathered}[t]${size}\\end{gathered}`
        : size;
    this.open(innerRange.from, `\\AcadusQ{${id}}{${inner}}`);
  }

  /** The rows of an aligned formula, split at `\\` outside groups and environments. */
  private rows(content: TextRange): TextRange[] {
    const { source } = this;
    const rows: TextRange[] = [];
    let from = content.from;
    let at = from;
    let depth = 0;
    while (at < content.to) {
      const char = source[at];
      if (char === '{') at = groupEnd(source, at, content.to) ?? content.to;
      else if (char === '%') at = skipSpace(source, at);
      else if (char === '\\') {
        const end = controlEnd(source, at);
        const name = source.slice(at + 1, end);
        if (name === 'begin') depth++;
        else if (name === 'end') depth--;
        if (name === '\\' && depth === 0) {
          rows.push(trimRange(source, from, at));
          at = source[end] === '*' ? end + 1 : end;
          at = argument(source, at, '[', content.to)?.to ?? at;
          from = at;
        } else at = end;
      } else at++;
    }
    rows.push(trimRange(source, from, content.to));
    const safe = rows.map((row) => ({ from: skipSpace(source, row.from), to: row.to }));
    // `\intertext` and rules must come first in their row.
    return safe.filter(
      (row, index) =>
        row.to > row.from &&
        (index === 0 ||
          !/^\\(intertext|shortintertext|hline|noalign)/.test(source.slice(row.from, row.to))),
    );
  }
}

/** Comment lines in place of a piece of source, so that no line number changes. */
function blankLines(text: string): string {
  const lines = text.split('\n').length - 1;
  return lines === 0 ? '' : '%\n'.repeat(lines);
}

/** Commands that write the colors the deck names, which often only the theme defines. */
function colorCommands(source: string, preamble: string): string {
  const names = new Set<string>();
  const text = stripComments(source);
  for (const match of text.matchAll(/\\(?:text|cell|row|page|f?)color(?:box)?\s*\{([^{}]+)\}/g))
    names.add((match[1] as string).trim());
  for (const name of textDefinitions(preamble).colors.keys()) names.add(name);
  let out = BEAMER_COLORS.map((name) => `\\acs@beamer{${name}}`).join('');
  for (const name of names) {
    if (!/^[A-Za-z][A-Za-z0-9 .@_-]*(![\d.]+(![A-Za-z][A-Za-z0-9 .@_-]*)?)*$/.test(name)) continue;
    // A name that nobody defined is an error of the document, and it is reported where it is used.
    const parts = name.split('!').filter((part) => !/^[\d.]*$/.test(part));
    const checks = parts.map((part) => `\\ifcsname\\string\\color@${part}\\endcsname`).join('');
    out += `${checks}\\acs@mix{${name}}{${name}}${'\\fi'.repeat(parts.length)}`;
  }
  return `{${out}}`;
}

const isNumbered = (slide: Slide): boolean => !slide.options.includes('noframenumbering');

/** The number of each frame. */
function frameNumbers(source: string, deck: Deck): number[] {
  const preamble = source.slice(0, Math.max(0, deck.documentStart));
  const restart = /appendixnumberbeamer/.test(preamble)
    ? source.search(/^[^%\n]*\\appendix(?![A-Za-z])/m)
    : -1;
  let number = 0;
  let restarted = restart < 0;
  return deck.slides.map((slide) => {
    if (!restarted && slide.range.from > restart) {
      number = 0;
      restarted = true;
    }
    return isNumbered(slide) ? ++number : number;
  });
}

/**
 * The copy of a deck that writes `\jobname.marks` when TeX runs it. For one slide, keep the `.aux`, `.nav` and `.toc`
 * files of a compile of all slides next to it: they hold the contents, the references and the number of frames, and the
 * copy reads them and leaves them as they are.
 */
export function markSource(
  source: string,
  deck: Deck,
  options: MarkOptions & { preamble?: string } = {},
): MarkedSource {
  const own = deck.documentStart >= 0;
  const preamble = own ? source.slice(0, deck.documentStart) : (options.preamble ?? '');
  const start = own ? deck.documentStart : 0;
  const only = options.slide === undefined ? undefined : deck.slides[options.slide];
  const numbers = frameNumbers(source, deck);
  const marker = new Marker(source, numbers);
  for (const slide of deck.slides) if (!only || slide === only) marker.slide(slide);

  const removed: TextRange[] = [];
  if (only) {
    for (const slide of deck.slides) {
      if (slide === only) continue;
      removed.push(slide.range);
      for (const note of slide.notes)
        if (note.range.from >= slide.range.to) removed.push(note.range);
    }
    // Sections after the slide would add a page at the end.
    for (const section of deck.sections)
      if (section.range.from > only.range.from) removed.push(section.range);
    const inside = (at: number): boolean =>
      deck.slides.some((slide) => at >= slide.range.from && at < slide.range.to);
    for (const match of source.matchAll(/\\againframe\s*(?:<[^>]*>|\[[^\]]*\]|\s)*\{[^{}]*\}/g)) {
      if (!inside(match.index))
        removed.push({ from: match.index, to: match.index + match[0].length });
    }
    marker.open(only.range.from, '');
  }

  const events = [
    ...marker.insertions,
    ...removed.map((range) => ({ at: range.from, order: 0, range })),
  ].sort((a, b) => a.at - b.at || a.order - b.order);
  let body = '';
  let at = start;
  const counter = only ? (numbers[only.index] ?? 0) - (isNumbered(only) ? 1 : 0) : 0;
  for (const event of events) {
    if (event.at < at) continue;
    body += source.slice(at, event.at);
    at = event.at;
    if ('range' in event) {
      body += blankLines(source.slice(event.range.from, event.range.to));
      at = event.range.to;
    } else body += event.text === '' ? `\\AcadusU{${only?.index}}{${counter}}` : event.text;
  }
  body += source.slice(at);

  const show = SHOW[options.show ?? 'all'];
  const numbered = deck.slides.filter(isNumbered);
  const single = only
    ? '\\AtBeginSection{}\\AtBeginSubsection{}\\AtBeginSubsubsection{}\\AtBeginPart{}' +
      `\\ifnum\\inserttotalframenumber=1 \\gdef\\inserttotalframenumber{${numbered.length}}\\fi`
    : '';
  const before = `${only ? '\\nofiles' : ''}${DEFINITIONS}${FOOT}${show}\\makeatother`;
  const after = `\\makeatletter${colorCommands(source, preamble)}\\acs@bar\\makeatother${single}`;
  const lines = '%\n'.repeat(source.slice(0, start).split('\n').length - 1);
  if (!own)
    return { preamble, body: `${before}\\begin{document}${after}${body}\n\\end{document}\n` };
  const open = /^\\begin\s*\{\s*document\s*\}/.exec(body)?.[0] ?? '';
  return { preamble, body: `${lines}${before}${open}${after}${body.slice(open.length)}` };
}

// Reading the marks

const CM_PER_SP = 2.54 / 72.27 / 65536;

/** The color that a driver keeps, such as `0.2 0.2 0.7 rg 0.2 0.2 0.7 RG` or `rgb 0.2 0.2 0.7`. */
function driverColor(text: string): string {
  const numbers = (text.match(/(?<![\w.])-?(?:\d+\.?\d*|\.\d+)(?![\w.])/g) ?? []).map(Number);
  const hex = (...parts: number[]): string =>
    `#${parts
      .map((part) =>
        Math.round(Math.max(0, Math.min(1, part)) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
  const [a = 0, b = 0, c = 0, d = 0] = numbers;
  if (/\bcmyk\b|\bk\b/.test(text)) {
    const mix = (part: number): number => 1 - Math.min(1, part + d);
    return hex(mix(a), mix(b), mix(c));
  }
  if (/\brgb\b|\brg\b/.test(text)) return hex(a, b, c);
  if (/\bgray\b|\bg\b/i.test(text)) return hex(a, a, a);
  return '#000000';
}

interface Place {
  x: number;
  y: number;
}
interface TextMark extends Place {
  lineWidth: number;
  skip: number;
  style: TextStyle;
}
interface Edge extends Place {
  vertical: boolean;
  lineWidth: number;
  skip: number;
}

/** What one page wrote. */
class PageMarks {
  slide = -1;
  step = 1;
  height = 0;
  width = 0;
  readonly texts = new Map<string, TextMark[]>();
  readonly lefts = new Map<string, number[]>();
  readonly ends = new Map<string, (Place & { vertical: boolean })[]>();
  readonly boxes = new Map<string, Box>();
  readonly starts = new Map<string, Edge>();
  readonly stops = new Map<string, Edge>();
  readonly columns = new Map<string, Place & { lineWidth: number; vertical: boolean }>();
  readonly rowStarts = new Map<string, Place[]>();
  readonly rowEnds = new Map<string, Place[]>();
  readonly footers = new Map<string, { options: string; text: string }>();
  readonly footStarts = new Map<string, Place>();
  readonly footEnds = new Map<string, Place & { style: TextStyle }>();
}

/** The runs of a text at the foot, whose marks stand for what is not a letter. */
function footerRuns(text: string): FooterText['runs'] {
  const plain = text
    .replace(/\[\[acs:t\]\]/g, '\u2009')
    .replace(/[{}]/g, '')
    .replace(/ +/g, ' ')
    .replace(/ ,/g, ',')
    .trim();
  return plain.split(/(\[\[acs:n\d+\]\])/).flatMap((piece) => {
    const number = /^\[\[acs:n(\d+)\]\]$/.exec(piece)?.[1];
    if (number !== undefined) return [{ text: number, number: Number(number) }];
    return piece === '' ? [] : [{ text: piece }];
  });
}

/** The texts at the foot of a page, one for each piece between two spaces that stretch. */
function footerTexts(page: PageMarks): FooterText[] {
  return [...page.footers].flatMap(([id, { options, text }]) => {
    const pieces = text.split(/\[\[acs:([fs])\]\]/);
    const stretches = (from: number, to: number): boolean =>
      pieces.slice(from, to).some((piece, index) => (from + index) % 2 === 1 && piece === 'f');
    return pieces.flatMap((piece, at): FooterText[] => {
      if (at % 2 === 1) return [];
      const runs = footerRuns(piece);
      const start = page.footStarts.get(`${id}|${at / 2}`);
      const end = page.footEnds.get(`${id}|${at / 2}`);
      if (runs.length === 0 || !start || !end || end.x - start.x < 0.01) return [];
      // A stretch in the text is stronger than those of the box.
      const own = stretches(0, pieces.length);
      const before = own
        ? stretches(0, at)
        : /(?:^|,)\s*(?:center|right)\b|leftskip=[^,]*fil/.test(options);
      const after = own
        ? stretches(at, pieces.length)
        : /(?:^|,)\s*center\b|rightskip=[^,]*fil/.test(options);
      const middle = (start.x + end.x) / 2 / (page.width || 1);
      const alone = options === 'alone';
      return [
        {
          runs,
          x: start.x,
          width: end.x - start.x,
          baseline: start.y,
          align:
            alone && middle > 0.6
              ? 'right'
              : (alone && middle > 0.4) || (before && after)
                ? 'center'
                : before
                  ? 'right'
                  : 'left',
          style: end.style,
        },
      ];
    });
  });
}

/** The style that `\acs@style` writes. */
function textStyle(fields: readonly string[]): TextStyle {
  const [size, family, series, shape, ...color] = fields;
  return {
    sizePt: Math.round((Number(size) || 0) * 100) / 100,
    family: family ?? '',
    bold: /^(b|sb|eb|ub)/.test(series ?? ''),
    italic: /^(it|sl|scit|scsl)$/.test(shape ?? ''),
    color: driverColor(color.join('|')),
  };
}

function add<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function union(boxes: readonly Box[]): Box | undefined {
  if (boxes.length === 0) return undefined;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
}

const ABOVE = 0.72;
const BELOW = 0.28;

/** How TeX sets a formula, with its lengths in cm. */
interface Formula {
  layout: string;
  baselineSkip: number;
  lineSkip: number;
  lineSkipLimit: number;
  above: number;
  aboveShort: number;
  jot: number;
  lineWidth: number;
  quad: number;
  flushLeft: boolean;
}

/** From the top of a block that holds only this formula to the baseline of its first row. */
function formulaDrop(formula: Formula, width: number, height: number): number {
  const { layout, baselineSkip, quad } = formula;
  // TeX sets an empty line first, and uses the short space where the formula starts right of its end.
  let left = (formula.lineWidth - width) / 2;
  const number = layout === 'numbered' ? 1.3 * quad : 0;
  if (left < 2 * number) left -= number / 2;
  const rows = layout === 'rows' || layout === 'multline';
  // The class option `fleqn` does not reach `$$`.
  const flushLeft = formula.flushLeft && layout !== 'dollars';
  const short = !rows && !flushLeft && left > 2 * quad;
  const fits = baselineSkip - height >= formula.lineSkipLimit;
  return (
    (short ? formula.aboveShort : formula.above) +
    (layout === 'multline' ? formula.jot : 0) +
    (fits ? baselineSkip : height + formula.lineSkip)
  );
}

/** Works out the boxes of one page. */
class PageReader {
  readonly boxes: Record<string, Box> = {};
  readonly texts: MeasuredText[] = [];

  constructor(
    private readonly page: PageMarks,
    private readonly sizes: ReadonlyMap<string, { width: number; height: number; depth: number }>,
    private readonly formulas: ReadonlyMap<string, Formula>,
  ) {}

  /** The lines of one piece of text. */
  text(key: string, id: string, part: number): Box | undefined {
    const mark = this.page.texts.get(`${key}|${part}`)?.[0];
    if (!mark) return undefined;
    this.texts.push({
      id,
      part,
      x: mark.x,
      baseline: mark.y,
      lineWidth: mark.lineWidth,
      style: mark.style,
    });
    // Within a box of TeX's own the edge would be that of another list.
    const left = this.page.lefts.get(`${key}|${part}`)?.[0];
    const x = left !== undefined && left <= mark.x + 0.01 ? left : mark.x;
    const top = mark.y - ABOVE * mark.skip;
    const end = this.page.ends.get(`${key}|${part}`)?.find((e) => e.y >= mark.y - 0.01);
    // In a box of one line nothing tells how wide a line could be.
    const line = left === undefined && end && !end.vertical && Math.abs(end.y - mark.y) < 0.01;
    const width = Math.max(0, Math.min(line ? end.x - x : mark.lineWidth, this.page.width - x));
    const bottom = end
      ? end.vertical
        ? end.y
        : end.y + BELOW * mark.skip
      : mark.y + BELOW * mark.skip;
    return { x, y: top, width, height: Math.max(bottom, mark.y + BELOW * mark.skip * 0.5) - top };
  }

  /** Where TeX was on the page before it set the element, with the space above it still to come. */
  top({ id, kind, children }: SlideElement): number | undefined {
    if (kind === 'column') {
      const place = this.page.columns.get(id);
      // Without `T` a column starts with a line. That line is empty before something that ends a paragraph, and
      // otherwise the mark is at its baseline.
      const empty = /^(list|block|math)$/.test(children?.[0]?.kind ?? '');
      return place?.vertical || empty ? place?.y : undefined;
    }
    const formula = this.formulas.get(id);
    const rows = this.page.rowStarts.get(id);
    if (formula && rows) {
      const size = this.sizes.get(id);
      const first = Math.min(...rows.map((place) => place.y));
      return first - formulaDrop(formula, size?.width ?? 0, size?.height ?? 0);
    }
    const start = this.page.starts.get(id);
    return start?.vertical ? start.y : undefined;
  }

  /** What lies between the two marks around an element. */
  private between(id: string): Box | undefined {
    const start = this.page.starts.get(id);
    const stop = this.page.stops.get(id);
    if (!start || !stop) return undefined;
    const bottom = stop.vertical ? stop.y : stop.y + BELOW * stop.skip;
    // An element that starts a paragraph of its own after text begins below the line of that text.
    const below = !start.vertical && stop.vertical;
    const x = below ? Math.min(stop.x, start.x) : start.x;
    const top = start.vertical
      ? start.y
      : below && start.x > x + 0.01
        ? start.y + BELOW * start.skip
        : below
          ? start.y
          : start.y - ABOVE * start.skip;
    if (bottom - top < 0.02) return undefined;
    const line = !start.vertical && !stop.vertical && Math.abs(start.y - stop.y) < 0.01;
    const width = line ? stop.x - start.x : Math.min(start.lineWidth, this.page.width - x);
    return width > 0 ? { x, y: top, width, height: bottom - top } : undefined;
  }

  private math(id: string): Box | undefined {
    const starts = this.page.rowStarts.get(id);
    const ends = this.page.rowEnds.get(id);
    if (!starts || !ends) return undefined;
    const x = Math.min(...starts.map((place) => place.x));
    const size = this.sizes.get(id);
    const right = Math.max(...ends.map((place) => place.x));
    const first = Math.min(...starts.map((place) => place.y));
    const last = Math.max(...ends.map((place) => place.y));
    const height = size?.height ?? 0.32;
    const depth = size ? Math.max(size.depth, last - first) : last - first + 0.13;
    const width = Math.max(right - x, starts.length === 1 ? (size?.width ?? 0) : 0);
    return width > 0 ? { x, y: first - height, width, height: height + depth } : undefined;
  }

  element(element: SlideElement): Box | undefined {
    const box = this.measure(element);
    if (box) this.boxes[element.id] = box;
    return box;
  }

  private children(element: SlideElement): Box[] {
    return (element.children ?? []).flatMap((child) => this.element(child) ?? []);
  }

  private parts(id: string, item = false): Box[] {
    const parts = [...this.page.texts.keys()]
      .filter((key) => key.startsWith(`${id}|`))
      .map((key) => Number(key.slice(id.length + 1)))
      .sort((a, b) => a - b);
    return parts.flatMap((part) => {
      const box = this.text(id, id, part);
      const mark = this.page.texts.get(`${id}|${part}`)?.[0];
      if (!box || !mark) return [];
      // The lines of an item start right of the edge of the list.
      return item ? { ...box, width: mark.x + mark.lineWidth - box.x } : box;
    });
  }

  private list(id: string): Box | undefined {
    const items = union(this.parts(id, true));
    const around = this.between(id);
    const stop = this.page.stops.get(id);
    if (!items || !around || !stop?.vertical) return items ?? around;
    // The last item may end with a formula or a picture, which has no mark of its own.
    return { ...items, height: Math.max(items.height, stop.y - items.y) };
  }

  private measure(element: SlideElement): Box | undefined {
    const { id } = element;
    switch (element.kind) {
      case 'image':
      case 'tikz':
        return this.page.boxes.get(id);
      case 'table':
        this.parts(id);
        return this.page.boxes.get(id) ?? this.between(id);
      case 'math':
        return this.math(id);
      case 'text': {
        const around = this.between(id);
        return union([...this.parts(id), ...(around ? [around] : [])]);
      }
      case 'list':
        return this.list(id);
      case 'block': {
        const title = this.parts(id)[0];
        const inside = this.children(element);
        const around = this.between(id);
        if (!around) return union([...(title ? [title] : []), ...inside]);
        // The space above a block is part of what TeX puts between the marks.
        const top = title ? Math.max(around.y, title.y - 0.05) : around.y;
        const start = this.page.starts.get(id);
        const left = start?.vertical ? around.x : Math.min(around.x, title?.x ?? around.x);
        return { ...around, x: left, y: top, height: around.y + around.height - top };
      }
      case 'columns': {
        const boxes: Box[] = [];
        for (const column of element.children ?? []) {
          const inside = union(this.children(column));
          const place = this.page.columns.get(column.id);
          if (!inside) continue;
          const box = place
            ? {
                ...inside,
                x: place.x,
                width: Math.max(place.lineWidth, inside.x + inside.width - place.x),
              }
            : inside;
          this.boxes[column.id] = box;
          boxes.push(box);
        }
        return union(boxes) ?? this.between(id);
      }
      case 'column':
        return union(this.children(element));
      case 'titlepage':
        this.parts(id);
        return this.between(id);
      default:
        return this.between(id);
    }
  }
}

/** What TeX wrote to `\jobname.marks`, as boxes and text styles per page. */
export function parseMarks(marks: string, deck: Deck): Measurements {
  const pages: PageMarks[] = [];
  const sizes = new Map<string, { width: number; height: number; depth: number }>();
  const formulas = new Map<string, Formula>();
  const colors: Record<string, string> = {};
  const cm = (text: string | undefined): number => (Number(text) || 0) * CM_PER_SP;
  const pageAt = (text: string | undefined): PageMarks => {
    const index = Math.max(0, Number(text) || 0);
    while (pages.length <= index) pages.push(new PageMarks());
    return pages[index] as PageMarks;
  };
  const lines = marks.split(/\r?\n/).map((line) => line.split('|'));
  for (const [type, page, width, height] of lines) {
    if (type !== 'P') continue;
    const entry = pageAt(page);
    entry.width = cm(width);
    entry.height = cm(height);
  }
  for (const fields of lines) {
    const [type] = fields;
    if (type === 'D') {
      const [, id, width, height, depth] = fields;
      if (id) sizes.set(id, { width: cm(width), height: cm(height), depth: cm(depth) });
      continue;
    }
    if (type === 'S') {
      const [, id, layout = '', ...rest] = fields;
      const [baselineSkip = 0, lineSkip = 0, lineSkipLimit = 0, above = 0, aboveShort = 0] =
        rest.map(cm);
      const [jot = 0, lineWidth = 0, quad = 0] = rest.slice(5).map(cm);
      const flushLeft = rest[8] === '1';
      if (id)
        formulas.set(id, {
          ...{ layout, baselineSkip, lineSkip, lineSkipLimit, above, aboveShort },
          ...{ jot, lineWidth, quad, flushLeft },
        });
      continue;
    }
    if (type === 'C') {
      const [, name, value] = fields;
      if (name && /^[0-9A-F]{6}$/i.test(value ?? '')) colors[name] = `#${value?.toLowerCase()}`;
      continue;
    }
    if (type === 'P' || type === undefined || fields.length < 5) continue;
    const page = pageAt(fields[1]);
    const place: Place = { x: cm(fields[2]), y: page.height - cm(fields[3]) };
    const id = fields[4] as string;
    const rest = fields.slice(5);
    const key = `${id}|${rest[0]}`;
    if (type === 'F') {
      page.slide = Number(id);
      page.step = Number(rest[0]) || 1;
    } else if (type === 'T') {
      const [, lineWidth, skip, ...style] = rest;
      add(page.texts, key, {
        ...place,
        lineWidth: cm(lineWidth),
        skip: cm(skip),
        style: textStyle(style),
      });
    } else if (type === 'K')
      page.footers.set(id, { options: rest[0] ?? '', text: rest.slice(1).join('|') });
    else if (type === 'G') page.footStarts.set(key, place);
    else if (type === 'H') page.footEnds.set(key, { ...place, style: textStyle(rest.slice(1)) });
    else if (type === 'L') add(page.lefts, key, place.x);
    else if (type === 'E') add(page.ends, key, { ...place, vertical: rest[1] === 'v' });
    else if (type === 'B') {
      const [width, height, depth] = rest.map(cm);
      if (page.boxes.has(id) || !width || (height ?? 0) + (depth ?? 0) <= 0) continue;
      page.boxes.set(id, {
        x: place.x,
        y: place.y - (height ?? 0),
        width,
        height: (height ?? 0) + (depth ?? 0),
      });
    } else if (type === 'A') {
      if (!page.starts.has(id))
        page.starts.set(id, {
          ...place,
          vertical: rest[0] === 'v',
          lineWidth: cm(rest[1]),
          skip: cm(rest[2]),
        });
    } else if (type === 'Z') {
      page.stops.set(id, { ...place, vertical: rest[0] === 'v', lineWidth: 0, skip: cm(rest[1]) });
    } else if (type === 'O')
      page.columns.set(id, { ...place, lineWidth: cm(rest[0]), vertical: rest[1] === 'v' });
    else if (type === 'M') add(page.rowStarts, id, place);
    else if (type === 'N') add(page.rowEnds, id, place);
    if (page.slide < 0 && type !== 'F') {
      // The later pages of a frame that breaks have no mark of their own.
      const slide = Number(id.split('/')[0]);
      if (Number.isInteger(slide)) page.slide = slide;
    }
  }
  if (colors['alerted text.fg']) colors.alert = colors['alerted text.fg'];
  if (colors['structure.fg']) colors.structure = colors['structure.fg'];

  return {
    widthCm: pages[0]?.width || deck.widthCm,
    heightCm: pages[0]?.height || deck.heightCm,
    pages: pages.map((page, index): MeasuredPage => {
      const reader = new PageReader(page, sizes, formulas);
      const slide = deck.slides[page.slide];
      const footer = footerTexts(page);
      const tops: Record<string, number> = {};
      if (slide) {
        for (const [key, name] of [
          [TITLE, 'title'],
          [SUBTITLE, 'subtitle'],
        ] as const) {
          const id = `${slide.index}/${name}`;
          const box = reader.text(`${slide.index}/${key}`, id, 0);
          if (box) reader.boxes[id] = box;
        }
        for (const element of slide.elements) {
          reader.element(element);
        }
        for (const element of flattenElements(slide.elements)) {
          const top = reader.top(element);
          if (top !== undefined) tops[element.id] = top;
        }
      }
      return {
        page: index,
        slide: slide ? page.slide : -1,
        step: page.step,
        boxes: reader.boxes,
        tops,
        texts: reader.texts,
        ...(footer.length > 0 ? { footer } : {}),
      };
    }),
    ...(Object.keys(colors).length > 0 ? { colors } : {}),
  };
}
