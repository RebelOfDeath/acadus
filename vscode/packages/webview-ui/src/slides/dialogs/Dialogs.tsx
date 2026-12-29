import type { CanvasController } from '../canvas/controller';
import type { Store } from '../store';
import { ExportDialog, PresentDialog } from './JobDialogs';
import { ComponentsDialog } from './ComponentsDialog';
import { IconsDialog } from './IconsDialog';
import { FormulaDialog } from './FormulaDialog';
import {
  CodeDialog,
  LatexDialog,
  LayoutDialog,
  LinkDialog,
  SectionDialog,
  TableDialog,
  ValueDialog,
} from './InsertDialogs';
import { TemplatesDialog } from './TemplatesDialog';

export function Dialogs(props: { store: Store; canvas: CanvasController }) {
  const { store, canvas } = props;
  const { dialog } = store.state;
  if (!dialog) return null;
  const close = () => {
    store.setDialog(undefined);
    // The dialog gives the focus back where it was; a text field also wants its selection.
    setTimeout(() => canvas.field?.focus());
  };
  const common = { store, onClose: close };
  switch (dialog.kind) {
    case 'layout':
      return <LayoutDialog {...common} />;
    case 'components':
      return <ComponentsDialog {...common} />;
    case 'icons':
      return (
        <IconsDialog
          {...common}
          {...(dialog.replace === undefined ? {} : { replace: dialog.replace })}
        />
      );
    case 'formula':
      return <FormulaDialog {...common} dialog={dialog} />;
    case 'table':
      return <TableDialog {...common} />;
    case 'code':
      return <CodeDialog {...common} {...(dialog.id ? { id: dialog.id } : {})} />;
    case 'latex':
      return <LatexDialog {...common} source={dialog.source} save={dialog.save} />;
    case 'link':
      return <LinkDialog {...common} url={dialog.url} save={dialog.save} />;
    case 'section':
      return <SectionDialog {...common} dialog={dialog} />;
    case 'value':
      return <ValueDialog {...common} choose={dialog.choose} />;
    case 'export':
      return <ExportDialog {...common} />;
    case 'present':
      return <PresentDialog {...common} />;
    case 'templates':
      return <TemplatesDialog {...common} />;
  }
}
