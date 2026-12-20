import type { Node, Parser } from 'web-tree-sitter';
import { decodeLiteral } from './literal';
import {
  type ArtifactCandidate,
  fromRawCall,
  type PythonArtifactDetector,
  type RawCall,
  type SourcePosition,
} from './rules';

/** Where the two WebAssembly files are: absolute paths, or their bytes. */
export interface TreeSitterWasm {
  /** `web-tree-sitter.wasm`, the runtime. */
  runtimeWasm: string | Uint8Array;
  /** `tree-sitter-python.wasm`, the grammar. */
  grammarWasm: string | Uint8Array;
}

/**
 * Artifact detection over a tree-sitter syntax tree (decision L17). The rule "the first argument of a call
 * that is a string literal" is a statement about the tree: a `call` node, its `function` field, the first
 * `string` or `concatenated_string` child of `arguments`. The syntax tree recovers from errors, so a broken
 * line elsewhere does not hide a valid call.
 *
 * `web-tree-sitter` is imported on first use, so nothing is loaded until a Python file is scanned. Create one
 * detector per window and share it; `Parser.parse` is synchronous (about 35 ms for 5,000 lines), so callers
 * debounce and skip very large files.
 */
export class TreeSitterDetector implements PythonArtifactDetector {
  readonly name = 'tree-sitter';

  private constructor(private readonly parser: Parser) {}

  static async create(wasm: TreeSitterWasm): Promise<TreeSitterDetector> {
    const { Language, Parser } = await import('web-tree-sitter');
    await Parser.init(
      typeof wasm.runtimeWasm === 'string'
        ? { locateFile: () => wasm.runtimeWasm as string }
        : { wasmBinary: wasm.runtimeWasm },
    );
    const language = await Language.load(wasm.grammarWasm);
    const parser = new Parser();
    parser.setLanguage(language);
    return new TreeSitterDetector(parser);
  }

  detect(source: string): ArtifactCandidate[] {
    const tree = this.parser.parse(source);
    if (!tree) return [];
    try {
      const out: ArtifactCandidate[] = [];
      // `descendantsOfType` returns nodes in document order, outer calls before inner ones, the order
      // `PsiTreeUtil.findChildrenOfType` gives.
      for (const call of tree.rootNode.descendantsOfType('call')) {
        const candidate = fromRawCall(rawCall(call));
        if (candidate) out.push(candidate);
      }
      return out;
    } finally {
      tree.delete();
    }
  }

  candidateAt(source: string, position: SourcePosition): ArtifactCandidate | null {
    const tree = this.parser.parse(source);
    if (!tree) return null;
    try {
      const point = { row: position.line, column: position.character };
      let node: Node | null = tree.rootNode.descendantForPosition(point);
      // `getParentOfType(element, PyCallExpression)` is strict: it starts at the parent of the element.
      node = node?.parent ?? null;
      while (node && node.type !== 'call') node = node.parent;
      return node ? fromRawCall(rawCall(node)) : null;
    } finally {
      tree.delete();
    }
  }

  dispose(): void {
    this.parser.delete();
  }
}

function rawCall(call: Node): RawCall {
  return {
    calleeName: calleeName(call.childForFieldName('function')),
    firstStringArg: firstStringArg(call.childForFieldName('arguments')),
    range: {
      start: { line: call.startPosition.row, character: call.startPosition.column },
      end: { line: call.endPosition.row, character: call.endPosition.column },
    },
  };
}

/** `PyReferenceExpression`: a bare name, or a qualified name (`a.b.c(...)` gives `c`). */
function calleeName(fn: Node | null): string | null {
  if (!fn) return null;
  if (fn.type === 'identifier') return fn.text;
  if (fn.type === 'attribute') return fn.childForFieldName('attribute')?.text ?? null;
  return null;
}

/** The first positional argument that is a string literal; keyword arguments (`PyKeywordArgument`) do not count. */
function firstStringArg(args: Node | null): string | null {
  if (!args || args.type !== 'argument_list') return null;
  for (const arg of args.namedChildren) {
    if (!arg) continue;
    if (arg.type === 'string') return decodeLiteral(arg.text);
    if (arg.type === 'concatenated_string') {
      return arg.namedChildren
        .filter((child): child is Node => child !== null && child.type === 'string')
        .map((child) => decodeLiteral(child.text))
        .join('');
    }
  }
  return null;
}
