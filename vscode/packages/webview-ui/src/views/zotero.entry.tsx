import '../kit/kit.css';
import './zotero/zotero.css';
import { bootstrapView } from '../kit/bootstrap';
import type { ZoteroProtocol } from './zotero/protocol';
import { ZoteroApp } from './zotero/ZoteroApp';

bootstrapView<ZoteroProtocol>(ZoteroApp);
