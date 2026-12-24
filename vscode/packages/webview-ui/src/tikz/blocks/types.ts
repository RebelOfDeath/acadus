export type BlockCategory =
  | 'Groups'
  | 'Connectors and marks'
  | 'Boxes and data'
  | 'Data and results'
  | 'Machine learning'
  | 'Software and examples'
  | 'Icons and images'
  | 'Starters';

/** A building block of a figure: TikZ statements with the named styles and libraries they need. */
export interface Block {
  id: string;
  name: string;
  category: BlockCategory;
  /** Words to search by, besides the name. */
  keywords: readonly string[];
  libraries: readonly string[];
  /** `name/.style={...}` entries, by name. */
  styles: Readonly<Record<string, string>>;
  statements: string;
  /** Starters only: the column or text width the figure is drawn for. */
  widthCm?: number;
}
