import type { SessionSnapshot } from '@acadus/tikz-engine';
import { useEffect, useState } from 'preact/hooks';
import type { Editor, EditorState } from '../editor';
import { type EngineModule, loadEngine } from '../engine';

/** The engine of the editor, or one loaded here for an editor that does not hand it out. */
export function useEngine(editor: Editor): EngineModule | undefined {
  const given = (editor as Editor & { engine?: EngineModule }).engine;
  const [loaded, setLoaded] = useState<EngineModule>();
  useEffect(() => {
    if (given) return;
    let current = true;
    void loadEngine().then((engine) => current && setLoaded(engine));
    return () => {
      current = false;
    };
  }, [given]);
  return given ?? loaded;
}

/** The editor's state, rendering again on each change. */
export function useEditorState(editor: Editor): EditorState {
  const [, setTick] = useState(0);
  useEffect(() => {
    const unsubscribe = editor.subscribe(() => setTick((tick) => tick + 1));
    // A change between the first render and this effect would be lost.
    setTick((tick) => tick + 1);
    return unsubscribe;
  }, [editor]);
  return editor.state;
}

const parseOptionsCache = new WeakMap<SessionSnapshot, object>();

/** The options that make the engine's read functions look at the picture of `snapshot`. */
export function parseOptionsOf(engine: EngineModule, snapshot: SessionSnapshot) {
  let options = parseOptionsCache.get(snapshot) as
    ReturnType<InstanceType<EngineModule['TikzSession']>['parseOptions']> | undefined;
  if (!options) {
    options = new engine.TikzSession().parseOptions(snapshot);
    parseOptionsCache.set(snapshot, options);
  }
  return options;
}
