// @ts-check
// Chat logs in SurrealDB with embedded indexes (storage-layout phase B). The Pi SDK's SessionManager keeps a session as a
// JSONL file; this adapter keeps the same entries as rows and every image once, by content hash.
// The session's "file" path stays its identity (chats/<id>/sessions/<name>.jsonl) but no file is
// written. The SDK is pinned (0.84.3); the members used here that are not public API are listed in
// SDK_INTERNALS and checked by tests/session-store.test.mjs.
import { createReadStream } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { SessionManager, migrateSessionEntries } from '@earendil-works/pi-coding-agent';

/** Non-public SessionManager members this adapter relies on (it overrides the first three). */
export const SDK_INTERNALS = ['_setSessionFile', '_rewriteFile', '_persist', 'fileEntries', 'flushed', '_buildIndex', 'newSession'];

// Replace inline images with references, collecting the bytes; and the reverse.
function extractImages(value, found) {
  if (Array.isArray(value)) return value.map(item => extractImages(item, found));
  if (!value || typeof value !== 'object') return value;
  if (value.type === 'image' && typeof value.data === 'string') {
    const bytes = Buffer.from(value.data, 'base64'), sha256 = createHash('sha256').update(bytes).digest('hex');
    found.set(sha256, { mime: value.mimeType ?? 'application/octet-stream', bytes });
    const { data, ...rest } = value;
    return { ...rest, ref: sha256 };
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, extractImages(item, found)]));
}
function restoreImages(value, image) {
  if (Array.isArray(value)) return value.map(item => restoreImages(item, image));
  if (!value || typeof value !== 'object') return value;
  if (value.type === 'image' && typeof value.ref === 'string' && value.data === undefined) {
    const { ref, ...rest } = value;
    return { ...rest, data: image(ref) };
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restoreImages(item, image)]));
}

export class SessionStore {
  constructor(db, chatsDirectory, history) { this.history = history; this.db = db; this.chatsDirectory = resolve(chatsDirectory); }
  /** chats/<chat>/<key> -> {chat, key}; null for a path outside the chat folders. */
  locate(path) {
    const part = relative(this.chatsDirectory, resolve(path)).split(sep);
    if (part.length < 2 || part[0] === '..') return null;
    return { chat: part[0], key: part.slice(1).join('/') };
  }
  has({chat,key}) {return !!this.db.get('sessions',chat,key);}
  count({chat,key}) {return this.db.entries(chat,key).length;}
  keys(chat,folder='') {
    return this.db.rows('sessions',{chat_id:chat}).map(r=>r.key).filter(k=>k.startsWith(folder)).sort();
  }
  ensure({chat,key}) {
    if(!this.db.get('sessions',chat,key))this.db.put('sessions',{chat_id:chat,key,created_at:new Date().toISOString()});
  }
  write(where,seq,entry) {
    const found=new Map(),stored=extractImages(entry,found);
    this.ensure(where);
    for(const [sha256,image] of found)this.db.addImage({sha256,...image});
    const {chat:chat_id,key}=where;
    this.db.put('session_entries',{chat_id,key,seq,entry:this.history.put([chat_id,key,seq],JSON.stringify(stored))});
    this.db.drop('entry_images',{chat_id,key,seq});
    for(const sha256 of found.keys())this.db.put('entry_images',{chat_id,key,seq,sha256});
  }
  append(where, seq, entry) { this.db.transaction(() => this.write(where, seq, entry)); }
  replace(where, entries) {
    this.db.transaction(() => {
      for(const table of ['entry_images','session_entries'])this.db.drop(table,{chat_id:where.chat,key:where.key});
      entries.forEach((entry, seq) => this.write(where, seq, entry));
      if (!entries.length) this.ensure(where);
    });
  }
  load(where) {
    const cache = new Map();
    const image = sha256 => {
      if (!cache.has(sha256)) cache.set(sha256, this.db.image(sha256).toString('base64'));
      return cache.get(sha256);
    };
    return this.history.entries(this.db.entries(where.chat,where.key))
      .map(row => restoreImages(JSON.parse(row.entry), image));
  }
  /** Entries as stored (images as references), for diagnostics. */
  stored(where) { return this.history.entries(this.db.entries(where.chat,where.key)).map(row => JSON.parse(row.entry)); }
  /** Stored PNG images larger than minBytes, largest first: candidates for a JPEG copy. */
  pngImages(minBytes = 100 * 1024) {
    // Only chat-log images: references must keep their exact pixels (the reference painter samples them).
    const held=new Set([...this.db.rows('chat_images'),...this.db.rows('image_variants')].map(r=>r.sha256));
    return this.db.rows('images',{mime:'image/png'}).filter(r=>r.size>minBytes&&!held.has(r.sha256)).sort((a,b)=>b.size-a.size);
  }
  imageBytes(sha256) {return this.db.image(sha256);}
  /** Replace an image with a smaller encoding in one transaction: the new row, every entry that
   *  points to it, and the old row deleted. Returns the bytes saved. */
  replaceImage(oldSha, bytes, mime) {
    const newSha = createHash('sha256').update(bytes).digest('hex');
    if (newSha === oldSha) return 0;
    return this.db.transaction(() => {
      const before=this.db.get('images',oldSha)?.size;
      if(before===undefined)return 0;
      this.putImage(bytes,mime);
      const swap = value => {
        if (Array.isArray(value)) return value.map(swap);
        if (!value || typeof value !== 'object') return value;
        if (value.type === 'image' && value.ref === oldSha) return { ...value, ref: newSha, mimeType: mime };
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swap(item)]));
      };
      for(const {chat_id,key,seq} of this.db.rows('entry_images',{sha256:oldSha})) {
        const owner=[chat_id,key,seq],row=this.db.get('session_entries',...owner);
        const body=swap(JSON.parse(this.history.get(owner,row.entry)));
        this.db.put('session_entries',{...row,entry:this.history.put(owner,JSON.stringify(body))});
        this.db.put('entry_images',{chat_id,key,seq,sha256:newSha});
      }
      this.db.drop('entry_images',{sha256:oldSha});
      this.db.collectImages();
      return before-bytes.length;
    });
  }
  deleteChat(chat_id) {
    this.db.transaction(()=>{
      for(const t of ['sessions','session_entries','entry_images','chat_images'])this.db.drop(t,{chat_id});
      this.collectImages();
    });
  }
  collectImages() {this.db.collectImages();}
  putImage(bytes,mime) {
    const sha256=createHash('sha256').update(bytes).digest('hex');
    this.db.addImage({sha256,mime,bytes});
    return sha256;
  }
  hasImage(sha256) {return !!this.db.get('images',sha256);}
  holdImages(chat_id,role,shas) {
    this.db.transaction(()=>{
      this.db.drop('chat_images',{chat_id,role});
      for(const sha256 of new Set(shas))this.db.put('chat_images',{chat_id,role,sha256});
    });
  }
  variant(source,kind) {
    const row=this.db.get('image_variants',source,kind);
    if(!row)return undefined;
    return row.sha256 ? {bytes:this.db.image(row.sha256),mime:this.db.get('images',row.sha256).mime}:null;
  }
  putVariant(source,kind,bytes,mime) {
    this.db.transaction(()=>{
      const sha256=bytes?this.putImage(bytes,mime):null;
      this.db.put('image_variants',{source,kind,sha256});
    });
  }
  /** SessionManager factory with the SDK's create/open shape, storing in this database. */
  managers() {
    const store = this;
    // Overrides SessionManager's private storage (_setSessionFile, _persist, _rewriteFile and the
    // fields they use), which Pi's .d.ts hides, so the base is untyped here. Check these internals
    // whenever Pi is updated: a renamed one would silently send chats back to JSONL files.
    const Base = /** @type {new (...args: any[]) => any} */ (/** @type {unknown} */ (SessionManager));
    class DbSessionManager extends Base {
      _setSessionFile(sessionFile) {
        this.sessionFile = resolve(sessionFile);
        const where = store.locate(this.sessionFile);
        if (!where) throw new Error('A chat log must live in a chat folder: ' + this.sessionFile);
        if (!store.has(where)) {                              // a new session at an explicit path
          const path = this.sessionFile; this.newSession(); this.sessionFile = path; return;
        }
        this.fileEntries = store.load(where);
        const header = this.fileEntries.find(entry => entry.type === 'session');
        this.sessionId = header?.id ?? this.sessionId;
        const version = header?.version;
        migrateSessionEntries(this.fileEntries);
        if (header?.version !== version) store.replace(where, this.fileEntries);
        this._buildIndex();
        this.flushed = true;
      }
      _rewriteFile() {
        if (!this.persist || !this.sessionFile) return;
        store.replace(store.locate(this.sessionFile), this.fileEntries);
      }
      // As the SDK does: nothing is stored until the model has replied once.
      _persist(entry) {
        if (!this.persist || !this.sessionFile) return;
        const where = store.locate(this.sessionFile);
        if (!this.fileEntries.some(e => e.type === 'message' && e.message.role === 'assistant')) {
          if (this.flushed) store.append(where, this.fileEntries.length - 1, entry);
          return;
        }
        if (!this.flushed) { store.replace(where, this.fileEntries); this.flushed = true; }
        else store.append(where, this.fileEntries.length - 1, entry);
      }
      createBranchedSession() { throw new Error('Branching chats is not supported by the chat database.'); }
    }
    return {
      create: (cwd, sessionDir) => new DbSessionManager(cwd, sessionDir, undefined, true),
      open: (sessionFile, sessionDir, cwd) => new DbSessionManager(cwd ?? dirname(dirname(sessionFile)), sessionDir ?? dirname(sessionFile), sessionFile, true),
    };
  }
  /**
   * Import a chat's JSONL logs (sessions/, reviews/, preparations/) into the database and delete
   * each file once its entries read back. Streams lines, so a 500 MB log is fine. Resumable.
   */
  async importChat(chat) {
    const report = { files: 0, entries: 0, bytes: 0, errors: [] };
    for (const folder of ['sessions', 'reviews', 'preparations']) {
      const directory = join(this.chatsDirectory, chat, folder);
      for (const name of (await readdir(directory).catch(() => [])).filter(name => name.endsWith('.jsonl')).sort()) {
        const path = join(directory, name), where = { chat, key: folder + '/' + name };
        try {
          const entries = [];
          const lines = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
          for await (const line of lines) { if (!line.trim()) continue; try { entries.push(JSON.parse(line)); } catch { /* a torn last line */ } }
          if (!entries.length) this.ensure(where);
          migrateSessionEntries(entries);
          if (this.has(where) && this.count(where) !== entries.length) throw new Error('Already imported with a different number of entries; the file was kept.');
          if (!this.has(where)) this.replace(where, entries);
          if (this.count(where) !== entries.length) throw new Error('The imported entries did not read back; the file was kept.');
          report.bytes += (await stat(path)).size;
          await rm(path);
          report.files++; report.entries += entries.length;
        } catch (error) { report.errors.push({ chat, file: folder + '/' + name, error: error.message }); }
      }
    }
    return report;
  }
}
