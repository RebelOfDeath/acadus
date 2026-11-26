import { Language, Parser, type Node } from 'web-tree-sitter';
import { decodeLiteral } from './literal.js';
import { fromRawCall, type Candidate, type Detector, type RawCall } from './rules.js';

export interface TreeSitterWasm {
  /** web-tree-sitter.wasm (the runtime) or a locateFile callback that finds it. */
  runtimeWasm: string | Uint8Array;
  /** tree-sitter-python.wasm (the grammar). */
  grammarWasm: string | Uint8Array;
}

export class TreeSitterDetector implements Detector {
  readonly name = 'tree-sitter';

  private constructor(private readonly parser: Parser) {}

  static async create(wasm: TreeSitterWasm): Promise<TreeSitterDetector> {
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

  detect(source: string): Candidate[] {
    const tree = this.parser.parse(source);
    if (!tree) return [];
    try {
      const out: Candidate[] = [];
      // descendantsOfType returns nodes in document order, outer calls before inner ones,
      // the same order PsiTreeUtil.findChildrenOfType gives.
      for (const call of tree.rootNode.descendantsOfType('call')) {
        const candidate = fromRawCall(rawCall(call));
        if (candidate) out.push(candidate);
      }
      return out;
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
    line: call.startPosition.row + 1,
  };
}

/** PyReferenceExpression: a bare name, or a qualified name (`a.b.c(...)` gives "c"). */
function calleeName(fn: Node | null): string | null {
  if (!fn) return null;
  if (fn.type === 'identifier') return fn.text;
  if (fn.type === 'attribute') return fn.childForFieldName('attribute')?.text ?? null;
  return null;
}

/** First positional argument that is a string literal; keyword arguments are PyKeywordArgument and do not count. */
function firstStringArg(args: Node | null): string | null {
  if (!args || args.type !== 'argument_list') return null;
  for (const arg of args.namedChildren) {
    if (arg.type === 'string') return decodeLiteral(arg.text);
    if (arg.type === 'concatenated_string') {
      return arg.namedChildren.filter((c) => c.type === 'string').map((c) => decodeLiteral(c.text)).join('');
    }
  }
  return null;
}
