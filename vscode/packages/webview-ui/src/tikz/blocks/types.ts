export type BlockCategory =
  'Modules' | 'Data' | 'Operators' | 'Diagrams' | 'Annotation' | 'Figures';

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
}
